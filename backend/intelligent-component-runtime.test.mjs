import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRuntimeError } from "./intelligent-component-runtime.mjs";

test("maps Chromium runtime stack frames to project source files", () => {
  const result = analyzeRuntimeError(
    "TypeError: Cannot read properties of null\n    at render (http://localhost:5173/src/components/card.js:42:17)\n    at main (http://localhost:5173/src/main.js:8:1)",
    [
      { path: "src/components/card.js", content: "renderCard();" },
      { path: "src/main.js", content: "render();" }
    ]
  );
  assert.equal(result.mapped, true);
  assert.equal(result.path, "src/components/card.js");
  assert.equal(result.line, 42);
  assert.equal(result.column, 17);
  assert.equal(result.confidence, "medium");
});

test("maps parenthesized source frames and normalizes project-relative paths", () => {
  const result = analyzeRuntimeError(
    "ReferenceError: missingValue is not defined\n    at run (http://localhost/app.js:7:3)",
    [{ path: "app.js", content: "run();" }]
  );
  assert.equal(result.path, "app.js");
  assert.equal(result.line, 7);
});

test("does not guess when stack paths are external or ambiguous", () => {
  const result = analyzeRuntimeError(
    "Error: failed\n    at run (https://cdn.example.test/vendor.js:2:4)",
    [
      { path: "src/vendor.js", content: "" },
      { path: "vendor.js", content: "" }
    ]
  );
  assert.equal(result.mapped, false);
  assert.equal(result.path, null);
  assert.equal(result.confidence, "low");
});

test("bounds stack frames and handles missing stack text", () => {
  const result = analyzeRuntimeError("Unexpected failure", []);
  assert.equal(result.message, "Unexpected failure");
  assert.equal(result.stack.length, 0);
  assert.equal(result.mapped, false);
});
