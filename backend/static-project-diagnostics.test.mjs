import test from "node:test";
import assert from "node:assert/strict";
import { createStaticProjectDiagnosticRecorder } from "./static-project-diagnostics.mjs";

test("builds an evidence-backed functionality diagnosis from repeated failed checks", () => {
  const recorder = createStaticProjectDiagnosticRecorder({ diagnosticId: "diag-test", startedAt: 1000 });
  recorder.record({ stage: "FUNCTIONALITY_AUDIT", type: "CHECKS", ok: false, attempt: 1, code: "FUNCTIONALITY_QUALITY_FAILED", failedCheckIds: ["add-operation", "chart-implementation"] });
  recorder.record({ stage: "RECOVERY", type: "REPAIR_ATTEMPT", ok: false, attempt: 1, message: "repair response incomplete" });
  recorder.record({ stage: "FUNCTIONALITY_AUDIT", type: "CHECKS", ok: false, attempt: 2, code: "FUNCTIONALITY_QUALITY_FAILED", failedCheckIds: ["add-operation", "chart-implementation"] });
  const report = recorder.buildReport({ finalError: "quality gate failed", finalCode: "STATIC_PROJECT_FUNCTIONALITY_QUALITY_FAILED" });
  assert.equal(report.primaryFailure.code, "FUNCTIONALITY_QUALITY_GATE_FAILURE");
  assert.equal(report.repeatedFailedChecks.length, 2);
  assert.ok(report.recommendations.some(item => item.includes("runtime test")));
  assert.equal(report.timeline.length, 3);
});

test("prioritizes inference failures over downstream generic generation failures", () => {
  const recorder = createStaticProjectDiagnosticRecorder({ startedAt: 1000 });
  recorder.record({ stage: "MODEL_CALL", type: "PROVIDER", ok: false, code: "PROVIDER_TIMEOUT", message: "provider timed out" });
  const report = recorder.buildReport({ finalError: "generation failed" });
  assert.equal(report.primaryFailure.code, "INFERENCE_PROVIDER_FAILURE");
  assert.equal(report.hypotheses[0].confidence, "high");
});

test("does not include prompt or source contents and redacts credential-like values", () => {
  const recorder = createStaticProjectDiagnosticRecorder({ diagnosticId: "diag-safe", startedAt: 1000 });
  recorder.record({ stage: "PLANNING", type: "MODEL_RESPONSE", ok: false, code: "INVALID_MANIFEST", responseShape: "textChars=1200", message: "token=secret-value private prompt text" });
  const serialized = JSON.stringify(recorder.buildReport({ finalError: "failed" }));
  assert.equal(serialized.includes("secret-value"), false);
  assert.equal(serialized.includes("private prompt text"), false);
  assert.equal(serialized.includes("Bearer [redacted]"), false);
});
