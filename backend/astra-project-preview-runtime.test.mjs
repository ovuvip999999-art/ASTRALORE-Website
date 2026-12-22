import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(new URL("../astra-page.js", import.meta.url), "utf8");

test("chat preview inlines local scripts and runs them after parsed controls", () => {
  assert.match(source, /const scripts = \[\.\.\.parsed\.querySelectorAll\("script"\)\]/);
  assert.match(source, /script\.removeAttribute\("defer"\)/);
  assert.match(source, /script\.removeAttribute\("async"\)/);
  assert.match(source, /parsed\.body\.appendChild\(script\)/);
});

test("chat preview permits in-frame form events without allowing form navigation", () => {
  assert.match(source, /preview\.setAttribute\("sandbox", "allow-scripts allow-forms"\)/);
  assert.match(source, /form-action 'none'/);
});
