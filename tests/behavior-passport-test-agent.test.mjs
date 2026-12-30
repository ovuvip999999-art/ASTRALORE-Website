import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/behavior-passport-test-agent.yml", import.meta.url), "utf8");
const runner = await readFile(new URL("../.github/scripts/behavior-passport-test-agent.mjs", import.meta.url), "utf8");

test("automated test workflow is manually dispatchable for public repositories and runs on PR changes", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /repository:/);
  assert.match(workflow, /ref:/);
  assert.match(workflow, /commit:/);
  assert.match(workflow, /request_id:/);
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /git check-ref-format --branch/);
});

test("runner checks out target source without persisting repository credentials", () => {
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /permissions:\s+contents: read/);
  assert.match(workflow, /timeout-minutes: 35/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
});

test("runner discovers common JavaScript, Python, Go, Rust, Java, .NET and browser checks", () => {
  for (const marker of ["test", "build", "typecheck", "lint", "e2e", "go.mod", "Cargo.toml", "pytest", "pom.xml", "build.gradle", "audit", "playwright", "testCases:"]) {
    assert.ok(runner.includes(marker), "missing discovery marker " + marker);
  }
});

test("runner writes structured, readable reports and distinguishes skipped checks from passes", () => {
  assert.match(runner, /behavior-passport-test-report\/v1/);
  assert.match(runner, /report\.json/);
  assert.match(runner, /report\.md/);
  assert.match(runner, /No runnable test suite was detected/);
  assert.match(runner, /GITHUB_STEP_SUMMARY/);
  assert.match(runner, /test-logs\.txt/);
  assert.match(runner, /skipped/);
  assert.match(runner, /passing tests do not prove the absence of defects/);
});

test("runner does not pass repository secrets or use shell interpolation for project commands", () => {
  assert.match(runner, /shell: false/);
  assert.match(runner, /repositorySecretsExposed: false/);
  assert.match(runner, /repositoryCredentialsPersisted: false/);
});
