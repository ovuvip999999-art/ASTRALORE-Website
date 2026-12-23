import test from "node:test";
import assert from "node:assert/strict";
import { normalizeExecutionDiagnostics, EXECUTION_DIAGNOSTIC_LIMITS } from "./execution-diagnostics.mjs";
test("redacts credentials, bearer tokens, JWTs, and private keys", () => {
  const diagnostics = normalizeExecutionDiagnostics({ stdout: "API_KEY=super-secret-value\nGITHUB_TOKEN=ghp_example-secret-token-value\nAuthorization: Bearer abc.def.ghi\n", stderr: "eyJabcdefgh.abcdefgh.abcdefgh\n-----BEGIN PRIVATE KEY-----\nprivate-material\n-----END PRIVATE KEY-----" });
  const combined = diagnostics.stdout + diagnostics.stderr;
  for (const secret of ["super-secret-value", "ghp_example-secret-token-value", "abc.def.ghi", "eyJabcdefgh", "private-material"]) assert.equal(combined.includes(secret), false);
  assert.match(combined, /REDACTED/);
});
test("truncates each stream by UTF-8 byte count and records truncation", () => {
  const diagnostics = normalizeExecutionDiagnostics({ stdout: "😀".repeat(4000), stderr: "x".repeat(4000) });
  assert.ok(new TextEncoder().encode(diagnostics.stdout).byteLength <= EXECUTION_DIAGNOSTIC_LIMITS.maxStreamBytes);
  assert.ok(new TextEncoder().encode(diagnostics.stderr).byteLength <= EXECUTION_DIAGNOSTIC_LIMITS.maxStreamBytes);
  assert.equal(diagnostics.truncated, true);
});
test("returns null for empty diagnostics and rejects non-object input", () => {
  assert.equal(normalizeExecutionDiagnostics({ stdout: "", stderr: "" }), null);
  assert.equal(normalizeExecutionDiagnostics("untrusted"), null);
});
test("removes ANSI and unsafe control characters", () => {
  const diagnostics = normalizeExecutionDiagnostics({ stdout: "\u001b[31mFAIL\u001b[0m\u0007" });
  assert.equal(diagnostics.stdout, "FAIL");
});
