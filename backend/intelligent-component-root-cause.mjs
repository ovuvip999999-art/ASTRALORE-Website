import { createSafeRepairProposal } from "./intelligent-component-repair.mjs";
import { analyzeProjectDiagnostics } from "./intelligent-component-diagnostics.mjs";

const SOURCE = /\.(?:[cm]?js|jsx|tsx?|html?|css|json)$/i;
const IMPORTS = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g
];

const normalize = value => String(value || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "");
const stableId = (path, code, offset) => path + ":" + code + ":" + Number(offset || 0);

function importGraph(files) {
  const known = new Set(files.map(file => normalize(file.path)));
  const graph = new Map(files.map(file => [normalize(file.path), new Set()]));
  for (const file of files) {
    if (!SOURCE.test(file.path) || typeof file.content !== "string") continue;
    for (const pattern of IMPORTS) {
      pattern.lastIndex = 0;
      for (const match of file.content.matchAll(pattern)) {
        const specifier = match[1];
        if (!specifier || (!specifier.startsWith(".") && !specifier.startsWith("/"))) continue;
        const base = specifier.startsWith("/")
          ? normalize(specifier)
          : normalize(normalize(file.path).split("/").slice(0, -1).concat(specifier.split("/")).join("/"));
        const parts = [];
        for (const part of base.split("/")) {
          if (!part || part === ".") continue;
          if (part === "..") parts.pop();
          else parts.push(part);
        }
        const candidate = parts.join("/");
        const resolved = [candidate, ...[".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".json", ".css", ".html"].map(ext => candidate + ext),
          ...["index.js", "index.jsx", "index.ts", "index.tsx"].map(name => candidate.replace(/\/$/, "") + "/" + name)
        ].find(path => known.has(path));
        if (resolved) graph.get(normalize(file.path)).add(resolved);
      }
    }
  }
  return graph;
}

function classify(item) {
  const code = String(item.code || "").toUpperCase();
  if (/UNRESOLVED_LOCAL_IMPORT|MISSING_LOCAL_ASSET|INVALID_PACKAGE_MANIFEST|UNDECLARED_DEPENDENCY|NODE_BUILTIN_IN_BROWSER/.test(code) || /^TS2307$/.test(code)) return "dependency";
  if (/UNTERMINATED|MISMATCHED_DELIMITER|UNCLOSED_DELIMITER|^TS(100[0-9]|11[0-9]{2}|13[0-9]{2})$/.test(code)) return "syntax";
  if (/MISSING_DOM_TARGET|DUPLICATE_HTML_ID/.test(code)) return "dom-contract";
  if (/^TS(2304|2552|2339|2345|2322|2741|2769)$/.test(code)) return "symbol-or-type";
  if (/RUNTIME_ERROR/.test(code)) return "runtime";
  if (/COMPILER_SIZE_LIMIT/.test(code)) return "analysis-limit";
  return "unclassified";
}

function confidenceFor(kind, diagnostics) {
  if (kind === "syntax" || kind === "dependency" || kind === "dom-contract") return "high";
  if ((kind === "symbol-or-type" || kind === "runtime") && diagnostics.length === 1) return "medium";
  return "low";
}

/**
 * Build a deterministic project dependency map and group likely root causes.
 * This is static analysis only: no model call, source execution, network access,
 * or automatic source mutation occurs here.
 */
export function analyzeRootCauses(files, diagnostics) {
  const safeFiles = (Array.isArray(files) ? files : []).filter(file => file && typeof file.path === "string" && typeof file.content === "string");
  const safeDiagnostics = (Array.isArray(diagnostics) ? diagnostics : []).filter(item => item && typeof item.path === "string");
  const graph = importGraph(safeFiles);
  const byPath = new Map();
  for (const item of safeDiagnostics) {
    const path = normalize(item.path);
    if (!byPath.has(path)) byPath.set(path, []);
    byPath.get(path).push(item);
  }

  const roots = [];
  const assigned = new Set();
  const ordered = safeDiagnostics.slice().sort((a, b) => normalize(a.path).localeCompare(normalize(b.path)) ||
    Number(a.offset || 0) - Number(b.offset || 0));

  for (const item of ordered) {
    const itemId = item.id || stableId(normalize(item.path), item.code, item.offset);
    if (assigned.has(itemId) || item.severity === "warning" || item.severity === "info") continue;
    const path = normalize(item.path);
    const kind = classify(item);
    const related = [item];
    assigned.add(itemId);

    // Compiler cascades often follow the first syntax diagnostic in the same file.
    if (kind === "syntax") {
      const offset = Number(item.offset || 0);
      for (const candidate of byPath.get(path) || []) {
        const candidateId = candidate.id || stableId(path, candidate.code, candidate.offset);
        if (assigned.has(candidateId) || candidate.severity !== "error") continue;
        if (Math.abs(Number(candidate.offset || 0) - offset) <= 240) {
          related.push(candidate);
          assigned.add(candidateId);
        }
      }
    }

    // If this file imports another file with an explicit root defect, surface that
    // dependency as a likely upstream cause without hiding the importing-file error.
    const upstream = [...(graph.get(path) || [])].flatMap(target =>
      (byPath.get(target) || []).filter(candidate => candidate.severity === "error" && classify(candidate) !== "unclassified")
    );
    const affected = new Set([path]);
    const frontier = [path];
    while (frontier.length) {
      const dependency = frontier.shift();
      for (const [importer, targets] of graph) {
        if (targets.has(dependency) && !affected.has(importer)) {
          affected.add(importer);
          frontier.push(importer);
        }
      }
    }

    const message = kind === "syntax"
      ? "A source syntax defect is likely the earliest cause; nearby compiler findings may be follow-on errors."
      : kind === "dependency"
        ? "A project reference or package dependency is invalid or unresolved."
        : kind === "dom-contract"
          ? "The HTML and code disagree about a DOM identifier or target."
          : kind === "symbol-or-type"
            ? "A symbol or type contract is inconsistent; inspect its declaration and the call site."
            : kind === "runtime"
              ? "The preview raised a runtime exception. Use the mapped stack frame, when available, to inspect the failing source location."
            : kind === "analysis-limit"
              ? "The analyzer skipped part of this file; findings may be incomplete."
              : "The available checks cannot confidently identify an upstream cause.";

    roots.push(Object.freeze({
      id: "root:" + stableId(path, item.code, item.offset),
      kind,
      confidence: confidenceFor(kind, related),
      path,
      line: Number(item.line || 1),
      code: item.code || "UNKNOWN",
      message,
      diagnostics: Object.freeze(related.map(entry => entry.id || stableId(normalize(entry.path), entry.code, entry.offset))),
      affectedFiles: Object.freeze([...affected].sort()),
      upstreamFindings: Object.freeze(upstream.map(entry => ({
        path: normalize(entry.path), line: Number(entry.line || 1), code: entry.code || "UNKNOWN",
        message: String(entry.message || "")
      }))),
      evidence: Object.freeze([String(item.message || ""), "Project-local dependency graph inspected; source was not executed."])
    }));
  }

  const unassigned = ordered.filter(item => item.severity === "error" && !assigned.has(item.id || stableId(normalize(item.path), item.code, item.offset)));
  for (const item of unassigned) {
    const path = normalize(item.path);
    roots.push(Object.freeze({
      id: "root:" + stableId(path, item.code, item.offset), kind: "unclassified", confidence: "low",
      path, line: Number(item.line || 1), code: item.code || "UNKNOWN",
      message: "No reliable root-cause rule matched this finding; it remains visible for manual diagnosis.",
      diagnostics: Object.freeze([item.id || stableId(path, item.code, item.offset)]),
      affectedFiles: Object.freeze([path]), upstreamFindings: Object.freeze([]),
      evidence: Object.freeze([String(item.message || "")])
    }));
  }

  return Object.freeze({
    schemaVersion: 2,
    engine: "ASTRA deterministic root-cause analysis",
    analyzedFiles: safeFiles.length,
    dependencyEdges: [...graph.values()].reduce((count, edges) => count + edges.size, 0),
    rootCauseCount: roots.length,
    rootCauses: Object.freeze(roots),
    limitations: "Static, rule-based analysis. It does not infer arbitrary runtime causality, install package types, execute builds, or call a hosted AI model."
  });
}

/**
 * Turn diagnosed roots into a reviewable repair plan. Only existing deterministic
 * safe-repair proposals are included; ambiguous edits are explicitly left manual.
 */
export function createRootCauseRepairPlan(files, diagnostics, rootCauseReport) {
  const sourceFiles = (Array.isArray(files) ? files : []).filter(file => file && typeof file.content === "string");
  const byId = new Map((Array.isArray(diagnostics) ? diagnostics : []).map(item => [item.id, item]));
  const roots = rootCauseReport?.rootCauses || [];
  const steps = [];
  const manual = [];
  for (const root of roots) {
    let planned = false;
    for (const id of root.diagnostics || []) {
      const issue = byId.get(id);
      if (!issue) continue;
      const proposal = createSafeRepairProposal(sourceFiles, id);
      if (proposal) {
        steps.push(Object.freeze({
          rootCauseId: root.id, diagnosticId: id, path: proposal.path,
          description: proposal.description, originalContent: proposal.originalContent,
          correctedContent: proposal.correctedContent, verificationRequired: true
        }));
        planned = true;
      }
    }
    if (!planned) manual.push(Object.freeze({
      rootCauseId: root.id, path: root.path, code: root.code,
      reason: "No deterministic, unambiguous repair is available. Review the diagnosis and edit manually or use a future approved repair provider."
    }));
  }
  return Object.freeze({
    schemaVersion: 2,
    steps: Object.freeze(steps),
    manualReview: Object.freeze(manual),
    automaticEdits: 0,
    requiresUserApproval: true,
    note: "This plan proposes edits only. It never applies changes; each step must be reviewed and verified against the latest project revision."
  });
}


/**
 * Prepare an atomic, multi-file repair transaction.
 *
 * Every proposal is checked against the exact source revision it was created
 * from. Conflicting proposals for one file are rejected rather than merged.
 * The staged project is re-analyzed before it can be offered for approval.
 * This function never mutates the caller's files or applies the transaction.
 */
export function createAtomicRepairTransaction(files, diagnostics, rootCauseReport) {
  const sourceFiles = (Array.isArray(files) ? files : []).filter(file =>
    file && typeof file.path === "string" && typeof file.content === "string"
  );
  const plan = createRootCauseRepairPlan(sourceFiles, diagnostics, rootCauseReport);
  const byPath = new Map();
  const rejected = [];
  for (const step of plan.steps) {
    const existing = byPath.get(step.path);
    if (!existing) {
      byPath.set(step.path, step);
      continue;
    }
    if (existing.correctedContent !== step.correctedContent) {
      rejected.push({
        path: step.path,
        reason: "Multiple proposed edits conflict in this file; no edit for this file will be staged."
      });
    }
  }

  const conflicted = new Set(rejected.map(item => item.path));
  const stagedByPath = new Map();
  const accepted = [];
  for (const [path, step] of byPath) {
    if (conflicted.has(path)) continue;
    const current = sourceFiles.find(file => normalize(file.path) === normalize(path));
    if (!current || current.content !== step.originalContent) {
      rejected.push({ path, reason: "The source changed after diagnosis. Re-run analysis before repairing." });
      continue;
    }
    stagedByPath.set(path, step.correctedContent);
    accepted.push(step);
  }

  const stagedFiles = sourceFiles.map(file => stagedByPath.has(file.path)
    ? { ...file, content: stagedByPath.get(file.path) }
    : { ...file }
  );
  const before = analyzeProjectDiagnostics(sourceFiles);
  const after = analyzeProjectDiagnostics(stagedFiles);
  const signature = issue => [issue.path, issue.code, issue.message].join("\\u0000");
  const beforeErrors = new Set(before.diagnostics.filter(issue => issue.severity === "error").map(signature));
  const introduced = after.diagnostics.filter(issue =>
    issue.severity === "error" && !beforeErrors.has(signature(issue))
  );
  const blocked = rejected.length > 0 || introduced.length > 0 || accepted.length === 0;

  return Object.freeze({
    schemaVersion: 2,
    status: blocked ? "blocked" : "staged",
    filesChanged: blocked ? 0 : accepted.length,
    steps: Object.freeze(blocked ? [] : accepted),
    rejected: Object.freeze(rejected),
    introducedDiagnostics: Object.freeze(introduced),
    manualReview: plan.manualReview,
    stagedFiles: Object.freeze(blocked ? [] : stagedFiles),
    requiresUserApproval: true,
    verification: "lightweight-static",
    compilerVerificationRequired: true,
    note: blocked
      ? "The transaction was not staged because a conflict, stale source revision, new static error, or missing safe repair was detected."
      : "All staged files passed the lightweight static regression check. The caller must also run the configured compiler/build checks, revalidate the current project revision, and obtain user approval before committing."
  });
}
