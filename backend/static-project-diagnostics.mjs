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
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function safeCode(value, fallback = "UNCLASSIFIED") {
  const code = String(value || "").toUpperCase().replace(/[^A-Z0-9_:-]/g, "_").slice(0, 80);
  return SAFE_CODE.test(code) ? code : fallback;
}

/**
 * Collects bounded, privacy-conscious evidence for static project generation.
 * It intentionally stores metadata and check IDs, never prompts or source text.
 */
export function createStaticProjectDiagnosticRecorder({ diagnosticId, startedAt = Date.now() } = {}) {
  const events = [];
  const add = event => {
    if (!event || typeof event !== "object" || events.length >= MAX_EVENTS) return;
    events.push(Object.freeze({
      sequence: events.length + 1,
      elapsedMs: Math.max(0, Date.now() - startedAt),
      stage: safeCode(event.stage, "UNKNOWN_STAGE"),
      type: safeCode(event.type, "EVENT"),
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

  const report = ({ status = "failed", finalError = "", finalCode = "" } = {}) => {
    const failures = events.filter(event => event.ok === false);
    const lastFailure = [...failures].reverse().find(event => event.type !== "REPAIR_ATTEMPT");
    const auditFailures = failures.filter(event => event.failedCheckIds?.length);
    const repeatedChecks = new Map();
    for (const event of auditFailures) {
      for (const id of event.failedCheckIds) repeatedChecks.set(id, (repeatedChecks.get(id) || 0) + 1);
    }
    const repeated = [...repeatedChecks.entries()].filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, count }));

    let primaryFailure = {
      code: safeCode(finalCode || lastFailure?.code || "GENERATION_FAILED"),
      stage: lastFailure?.stage || "UNKNOWN_STAGE",
      summary: safeText(finalError || lastFailure?.message || "Generation failed; insufficient evidence to isolate a more specific cause.")
    };
    let hypotheses = [];
    let recommendations = [];

    const stages = new Set(events.map(event => event.stage));
    const invalidManifest = events.some(event => event.code === "INVALID_MANIFEST" || event.code === "PLANNER_OUTPUT_INVALID");
    const designFailure = events.some(event => event.code === "DESIGN_QUALITY_FAILED" || event.failedCheckIds?.some(id => id.startsWith("DESIGN_")));
    const functionalityFailure = auditFailures.some(event => event.stage.includes("FUNCTIONALITY") || event.failedCheckIds?.length);
    const safetyFailure = events.some(event => event.ok === false && (event.code === "STATIC_HTML_UNSAFE" || event.code === "UNSAFE_FILE" || event.stage === "STAGING"));
    const providerFailure = events.some(event => event.code === "INFERENCE_FAILED" || event.code === "PROVIDER_TIMEOUT" || event.code === "PROVIDER_EMPTY_RESPONSE");

    if (status === "succeeded") {
      primaryFailure = { code: "RECOVERED", stage: "COMPLETE", summary: failures.length ? "The project passed final validation after one or more earlier failures or repair attempts." : "The project passed the available static validation stages." };
      if (failures.length) hypotheses.push({ cause: "An earlier generation or quality issue was corrected by a later generation/recovery attempt; inspect the timeline to identify the change that resolved it", confidence: "medium", evidence: failures.map(event => event.sequence) });
      recommendations.push("Retain this report as a regression fixture if the same failure pattern appears again.");
    } else if (providerFailure) {
      primaryFailure = { code: "INFERENCE_PROVIDER_FAILURE", stage: "MODEL_CALL", summary: "The inference provider failed, timed out, or returned no usable response before source validation." };
      hypotheses.push({ cause: "Inference/provider availability or response delivery failure", confidence: "high", evidence: events.filter(event => event.code?.startsWith("PROVIDER") || event.code === "INFERENCE_FAILED").map(event => event.sequence) });
      recommendations.push("Inspect provider status, timeout, queue-slot outcome, and response metadata before changing project-generation prompts.");
    } else if (invalidManifest) {
      primaryFailure = { code: "PLANNER_OUTPUT_CONTRACT_MISMATCH", stage: "PLANNING", summary: "The planner response could not be normalized into the required source-file manifest." };
      hypotheses.push({ cause: "Model output did not satisfy the manifest contract or the response parser did not recognize its envelope", confidence: "high", evidence: events.filter(event => event.code === "INVALID_MANIFEST" || event.code === "PLANNER_OUTPUT_INVALID").map(event => event.sequence) });
      recommendations.push("Compare the raw response shape metadata with the parser's accepted envelopes; distinguish malformed model output from a parser compatibility defect.");
    } else if (safetyFailure) {
      primaryFailure = { code: "STATIC_SOURCE_SAFETY_REJECTION", stage: "STAGING", summary: "Generated source was rejected by a static safety or file-integrity rule." };
      hypotheses.push({ cause: "Generated source violated a safety constraint or the safety validator misclassified valid markup", confidence: "medium", evidence: events.filter(event => event.stage === "STAGING" || event.code === "STATIC_HTML_UNSAFE").map(event => event.sequence) });
      recommendations.push("Inspect the exact rule and source location in a redacted test fixture; do not weaken the safety rule without a regression test.");
    } else if (designFailure) {
      primaryFailure = { code: "DESIGN_QUALITY_GATE_FAILURE", stage: "DESIGN_AUDIT", summary: "The generated stylesheet did not satisfy one or more design-quality checks." };
      hypotheses.push({ cause: "Generated CSS is incomplete, or the design audit's structural heuristics do not reflect the requested design", confidence: "medium", evidence: auditFailures.map(event => event.sequence) });
      recommendations.push("Review failed design check IDs against the actual HTML/CSS and add representative positive and negative fixtures before modifying the design gate.");
    } else if (functionalityFailure) {
      primaryFailure = { code: "FUNCTIONALITY_QUALITY_GATE_FAILURE", stage: "FUNCTIONALITY_AUDIT", summary: "The source-level functionality audit rejected one or more requested behaviors." };
      hypotheses.push({ cause: "Required behavior is absent, or source-pattern heuristics failed to recognize an equivalent implementation", confidence: repeated.length ? "medium" : "low", evidence: auditFailures.map(event => event.sequence) });
      recommendations.push("For each failed check, inspect the corresponding DOM/event/data-flow path and validate it with a runtime test; do not infer missing behavior from one regex match.");
    } else {
      hypotheses.push({ cause: "The available trace does not isolate a more specific cause", confidence: "low", evidence: failures.map(event => event.sequence) });
      recommendations.push("Add stage-level instrumentation at the first failing operation and reproduce with a minimal deterministic fixture.");
    }

    if (repeated.length) {
      hypotheses.push({ cause: "The same source-level checks failed across multiple attempts, suggesting recovery is not correcting the underlying defect or the validator is systematically misclassifying it", confidence: "medium", evidence: auditFailures.map(event => event.sequence) });
      recommendations.push("Compare failed check IDs before and after every repair attempt to determine whether the repair changed source behavior or only changed formatting.");
    }
    if (stages.has("RECOVERY") && failures.some(event => event.stage === "RECOVERY")) {
      recommendations.push("Inspect each recovery attempt independently; the final recovery error should not replace the original failure evidence.");
    }

    return Object.freeze({
      schemaVersion: 1,
      diagnosticId: safeText(diagnosticId || "unassigned", 80),
      status: status === "succeeded" ? "succeeded" : "failed",
      createdAt: new Date(startedAt).toISOString(),
      durationMs: Math.max(0, Date.now() - startedAt),
      primaryFailure,
      hypotheses: hypotheses.slice(0, 5),
      repeatedFailedChecks: repeated.slice(0, 20),
      recommendations: [...new Set(recommendations)].slice(0, 8),
      timeline: events.slice(),
      privacy: "Contains stage metadata and check identifiers only; prompts, credentials, and generated source contents are not included."
    });
  };

  return Object.freeze({ record: add, buildReport: report });
}
