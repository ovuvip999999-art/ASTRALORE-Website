const MAX_EVENTS = 100;
const MAX_MESSAGE = 360;
const SAFE_CODE = /^[A-Z0-9_:-]{1,80}$/;

function safeText(value, limit = MAX_MESSAGE) {
  return String(value ?? "").replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/(?:api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;]+/gi, "[credential redacted]")
    .replace(/[\r\n\t]+/g, " ").slice(0, limit);
}
function fingerprint(value) {
  let hash = 2166136261;
  const source = String(value ?? "");
  for (let index = 0; index < source.length; index++) { hash ^= source.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
function safeCode(value, fallback = "UNCLASSIFIED") {
  const code = String(value || "").toUpperCase().replace(/[^A-Z0-9_:-]/g, "_").slice(0, 80);
  return SAFE_CODE.test(code) ? code : fallback;
}

/** Bounded, privacy-conscious trace. Source text and model prompts are never retained. */
export function createStaticProjectDiagnosticRecorder({ diagnosticId, startedAt = Date.now() } = {}) {
  const events = [];
  const add = event => {
    if (!event || typeof event !== "object" || events.length >= MAX_EVENTS) return;
    events.push(Object.freeze({
      sequence: events.length + 1, elapsedMs: Math.max(0, Date.now() - startedAt),
      stage: safeCode(event.stage, "UNKNOWN_STAGE"), type: safeCode(event.type, "EVENT"),
      ok: typeof event.ok === "boolean" ? event.ok : null,
      attempt: Number.isInteger(event.attempt) ? event.attempt : null,
      code: event.code ? safeCode(event.code) : null,
      message: event.message && !["MODEL_REQUEST", "MODEL_RESPONSE"].includes(String(event.type || "").toUpperCase()) ? safeText(event.message) : null,
      responseShape: event.responseShape ? safeText(event.responseShape, 180) : null,
      fileCount: Number.isInteger(event.fileCount) ? event.fileCount : null,
      filePaths: Array.isArray(event.filePaths) ? event.filePaths.slice(0, 20).map(path => safeText(path, 120)) : null,
      fileMetrics: Array.isArray(event.files) ? event.files.slice(0, 20).map(file => ({ path: safeText(file?.path, 120), characters: String(file?.content ?? "").length, fingerprint: fingerprint(file?.content) })) : null,
      failedCheckIds: Array.isArray(event.failedCheckIds) ? event.failedCheckIds.slice(0, 30).map(id => safeCode(id)) : null,
      passedCheckIds: Array.isArray(event.passedCheckIds) ? event.passedCheckIds.slice(0, 30).map(id => safeCode(id)) : null
    }));
  };

  const buildReport = ({ status = "failed", finalError = "", finalCode = "" } = {}) => {
    const failures = events.filter(event => event.ok === false);
    const auditFailures = failures.filter(event => event.failedCheckIds?.length);
    const repeatedCounts = new Map();
    for (const event of auditFailures) for (const id of event.failedCheckIds) repeatedCounts.set(id, (repeatedCounts.get(id) || 0) + 1);
    const repeated = [...repeatedCounts.entries()].filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, count }));
    const latestAuditFailure = [...auditFailures].reverse()[0] || null;
    const latestFailedEvent = [...failures].reverse().find(event => event.type !== "REPAIR_ATTEMPT") || null;
    const transientManifestFailures = events.filter(event => event.code === "INVALID_MANIFEST" || event.code === "PLANNER_OUTPUT_INVALID");
    const providerFailures = events.filter(event => ["INFERENCE_FAILED", "PROVIDER_TIMEOUT", "PROVIDER_EMPTY_RESPONSE"].includes(event.code));
    const terminalCode = safeCode(finalCode || latestFailedEvent?.code || "GENERATION_FAILED");
    let primaryFailure;
    let hypotheses = [];
    let recommendations = [];

    if (status === "succeeded") {
      primaryFailure = { code: "RECOVERED", stage: "COMPLETE", summary: failures.length
        ? "The project passed final validation after one or more earlier failures or repair attempts."
        : "The project passed the available static validation stages." };
      if (failures.length) hypotheses.push({ cause: "An earlier generation or quality issue was corrected by a later attempt; inspect the timeline for the change that resolved it.", confidence: "medium", evidence: failures.map(event => event.sequence) });
      recommendations.push("Retain this report as a regression fixture if the same failure pattern appears again.");
    } else {
      const terminalMap = {
        STATIC_PROJECT_INTEGRITY_FAILED: ["PROJECT_INTEGRITY_GATE_FAILURE", "RECOVERY"],
        STATIC_PROJECT_FUNCTIONALITY_QUALITY_FAILED: ["FUNCTIONALITY_QUALITY_GATE_FAILURE", "FUNCTIONALITY_RECOVERY"],
        STATIC_PROJECT_DESIGN_QUALITY_FAILED: ["DESIGN_QUALITY_GATE_FAILURE", "DESIGN_RECOVERY"],
        STATIC_PROJECT_FUNCTIONALITY_RECOVERY_FAILED: ["FUNCTIONALITY_RECOVERY_FAILURE", "FUNCTIONALITY_RECOVERY"],
        STATIC_PROJECT_DESIGN_RECOVERY_FAILED: ["DESIGN_RECOVERY_FAILURE", "DESIGN_RECOVERY"],
        STATIC_PROJECT_PLANNING_FAILED: ["PLANNER_OUTPUT_CONTRACT_MISMATCH", "PLANNING"]
      };
      const mapped = terminalMap[terminalCode];
      if (mapped) {
        primaryFailure = { code: mapped[0], stage: mapped[1], summary: safeText(finalError || "The generation pipeline stopped at its terminal failure.") };
      } else if (terminalCode === "GENERATION_FAILED" && transientManifestFailures.length &&
        !events.some(event => ["STAGING", "FUNCTIONALITY_AUDIT", "DESIGN_AUDIT", "RECOVERY"].includes(event.stage))) {
        primaryFailure = { code: "PLANNER_OUTPUT_CONTRACT_MISMATCH", stage: "PLANNING", summary: "The planner never produced a valid source-file manifest." };
      } else if (providerFailures.length && !latestAuditFailure && !transientManifestFailures.length) {
        primaryFailure = { code: "INFERENCE_PROVIDER_FAILURE", stage: "MODEL_CALL", summary: safeText(finalError || "The inference provider failed before source validation.") };
      } else {
        primaryFailure = { code: terminalCode, stage: latestFailedEvent?.stage || "UNKNOWN_STAGE", summary: safeText(finalError || latestFailedEvent?.message || "Generation failed; the trace does not isolate a more specific cause.") };
      }

      if (transientManifestFailures.length) {
        hypotheses.push({ cause: "At least one planner response violated the manifest contract. Because later planning continued, this is historical evidence and not automatically the terminal cause.", confidence: "high", evidence: transientManifestFailures.map(event => event.sequence) });
        recommendations.push("Inspect planner response-envelope metadata and parser compatibility separately from the final source-validation failure.");
      }
      if (latestAuditFailure) {
        hypotheses.push({ cause: "The latest recorded source audit still rejected required checks; compare this event with earlier audits to identify what recovery changed.", confidence: repeated.length ? "medium" : "high", evidence: [latestAuditFailure.sequence] });
        recommendations.push("Use the latest failed check IDs as the repair target; keep earlier failed checks in history rather than repeating them as current failures.");
      }
      if (providerFailures.length) hypotheses.push({ cause: "One or more model calls also failed or returned no usable text during the run.", confidence: latestAuditFailure || transientManifestFailures.length ? "medium" : "high", evidence: providerFailures.map(event => event.sequence) });
      if (repeated.length) {
        hypotheses.push({ cause: "Some checks failed on multiple attempts, which may indicate ineffective recovery or a source-audit heuristic that does not recognize an equivalent implementation.", confidence: "medium", evidence: auditFailures.map(event => event.sequence) });
        recommendations.push("Compare source fingerprints and failed-check deltas between each repair attempt before changing the validator.");
      }
      if (!hypotheses.length) hypotheses.push({ cause: "The available trace does not isolate a more specific cause.", confidence: "low", evidence: failures.map(event => event.sequence) });
      recommendations.push("For functionality failures, exercise each requested operation in a runtime test after static checks; static source review alone cannot prove behavior.");
      recommendations.push("Keep static validation as a delivery gate; add a deterministic fixture for the terminal failure before changing acceptance rules.");
    }

    return Object.freeze({
      schemaVersion: 2, diagnosticId: safeText(diagnosticId || "unassigned", 80),
      status: status === "succeeded" ? "succeeded" : "failed",
      createdAt: new Date(startedAt).toISOString(), durationMs: Math.max(0, Date.now() - startedAt),
      primaryFailure,
      latestFailedChecks: latestAuditFailure ? { event: latestAuditFailure.sequence, stage: latestAuditFailure.stage, ids: latestAuditFailure.failedCheckIds } : null,
      hypotheses: hypotheses.slice(0, 5),
      historicalPlannerFailures: transientManifestFailures.map(event => ({ event: event.sequence, attempt: event.attempt, code: event.code })),
      repeatedFailedChecks: repeated.slice(0, 20),
      recommendations: [...new Set(recommendations)].slice(0, 8),
      timeline: events.slice(),
      privacy: "Contains stage metadata and check identifiers only; prompts, credentials, and generated source contents are not included."
    });
  };
  return Object.freeze({ record: add, buildReport });
}
