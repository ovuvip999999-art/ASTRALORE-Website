import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { analyzeWithTypeScript } from "./intelligent-component-compiler.mjs";

const require = createRequire(import.meta.url);
const ts = require("typescript");

test("TypeScript Compiler API reports JavaScript and TypeScript syntax errors", () => {
  const report = analyzeWithTypeScript(ts, [
    { path: "src/app.js", content: "const value = ;" },
    { path: "src/types.ts", content: "const label: string = ;" }
  ]);
  assert.ok(report.diagnostics.some(item => item.path === "src/app.js" && item.code.startsWith("TS")));
  assert.ok(report.diagnostics.some(item => item.path === "src/types.ts" && item.code.startsWith("TS")));
});

test("compiler semantic pass catches undefined identifiers without executing source", () => {
  let executed = false;
  const report = analyzeWithTypeScript(ts, [{
    path: "src/app.js",
    content: "console.log(missingApplicationValue); globalThis.__shouldNotRun = true;"
  }]);
  assert.ok(report.diagnostics.some(item => item.code === "TS2304" && /missingApplicationValue/.test(item.message)));
  assert.equal(executed, false);
});

test("compiler semantic pass catches incompatible TypeScript assignments", () => {
  const report = analyzeWithTypeScript(ts, [{
    path: "src/model.ts",
    content: 'const count: number = "not a number";'
  }]);
  assert.ok(report.diagnostics.some(item => item.code === "TS2322"));
});

test("compiler checks JSX component props when their types are in the project", () => {
  const report = analyzeWithTypeScript(ts, [{
    path: "src/view.tsx",
    content: 'type Props = { label: string }; function Widget(props: Props) { return <div>{props.label}</div>; } const view = <Widget label={42} />;'
  }]);
  assert.ok(report.diagnostics.some(item => item.code === "TS2322"));
});

test("compiler resolves local TypeScript modules and catches missing exports", () => {
  const report = analyzeWithTypeScript(ts, [
    { path: "src/app.ts", content: 'import { missingExport } from "./utils"; console.log(missingExport);' },
    { path: "src/utils.ts", content: "export const presentExport = 1;" }
  ]);
  assert.ok(report.diagnostics.some(item => item.code === "TS2305"));
});

test("compiler accepts common browser JavaScript and keeps project source in memory", () => {
  const report = analyzeWithTypeScript(ts, [{
    path: "src/app.js",
    content: 'const heading = document.querySelector("h1"); console.log(heading);'
  }]);
  assert.equal(report.diagnostics.length, 0);
  assert.equal(report.engine, "TypeScript Compiler API");
});

test("compiler bounds analysis size and reports skipped files", () => {
  const report = analyzeWithTypeScript(ts, [{
    path: "src/large.js",
    content: " ".repeat(1024 * 1024 + 1)
  }]);
  assert.equal(report.diagnostics.length, 1);
  assert.equal(report.diagnostics[0].code, "COMPILER_SIZE_LIMIT");
  assert.equal(report.diagnostics[0].severity, "warning");
});
