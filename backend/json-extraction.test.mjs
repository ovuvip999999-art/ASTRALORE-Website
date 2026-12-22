import test from "node:test";
import assert from "node:assert/strict";
import { extractFirstJsonObject } from "./json-extraction.mjs";

test("extracts a JSON object wrapped in explanatory text", () => {
  assert.deepEqual(extractFirstJsonObject('Result:\n{"name":"demo","files":[]}\nDone.'), {
    name: "demo", files: []
  });
});

test("prefers a fenced JSON object", () => {
  const fence = String.fromCharCode(96).repeat(3);
  assert.deepEqual(extractFirstJsonObject(fence + 'json\n{"ok":true}\n' + fence), { ok: true });
});

test("preserves braces and escaped quotes inside generated source strings", () => {
  const raw = String.raw`prefix {"files":[{"path":"app.js","content":"const value = \\"{\\"; // }"}]} suffix`;
  const parsed = extractFirstJsonObject(raw);
  assert.equal(parsed.files[0].content, 'const value = "{"; // }');
});

test("skips malformed candidates and finds the next complete object", () => {
  assert.deepEqual(extractFirstJsonObject('bad {not json} then {"valid":true}'), { valid: true });
});

test("rejects missing, array-only and oversized responses", () => {
  assert.equal(extractFirstJsonObject("not JSON"), null);
  assert.equal(extractFirstJsonObject("[1,2,3]"), null);
  assert.equal(extractFirstJsonObject('{"ok":true}', { maxLength: 4 }), null);
});
