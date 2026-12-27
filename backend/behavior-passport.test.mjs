import test from "node:test";
import assert from "node:assert/strict";
import { createBehaviorPassport, verifyBehaviorPassport, compareBehaviorPassports } from "./behavior-passport.mjs";

function input(overrides = {}) {
  return {
    subject: { name: "formatLabel", version: "1.0.0", entrypoint: "src/format-label.js" },
    environment: { runtime: "node22", platform: "linux-x64", dependencyDigest: "lock-sha256:baseline" },
    sourceText: "export function formatLabel(value) { return String(value); }",
    assumptions: ["network disabled", "timezone UTC"],
    observations: [{
      id: "string-input",
      status: "passed",
      inputTypes: { value: "string" },
      outputType: "string",
      effects: [],
      stateChanges: [],
      durationMs: 2
    }],
    ...overrides
  };
}

test("creates a portable passport with a source fingerprint but never embeds source text", async () => {
  const passport = await createBehaviorPassport(input());
  assert.equal(passport.format, "behavior-passport/v1");
  assert.match(passport.subject.sourceDigest, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(passport).includes("export function formatLabel"), false);
  assert.deepEqual(passport.coverage, { scenarios: 1, passed: 1, failed: 0, skipped: 0 });
  assert.equal((await verifyBehaviorPassport(passport)).valid, true);
});

test("detects any modification to passport contents", async () => {
  const passport = await createBehaviorPassport(input());
  const tampered = { ...passport, contract: { ...passport.contract, outputs: ["object"] } };
  assert.equal((await verifyBehaviorPassport(tampered)).valid, false);
});

test("rejects duplicate scenario IDs", async () => {
  const base = input();
  base.observations.push({ ...base.observations[0] });
  await assert.rejects(createBehaviorPassport(base), /unique/);
});

test("rejects unsafe or invalid observation records", async () => {
  const base = input();
  base.observations[0] = { ...base.observations[0], status: "unknown" };
  await assert.rejects(createBehaviorPassport(base), /status/);
});

test("rejects source bundles above the bounded size", async () => {
  await assert.rejects(createBehaviorPassport(input({ sourceText: "x".repeat(1_000_001) })), /1 MB/);
});

test("identical observations compare as compatible", async () => {
  const before = await createBehaviorPassport(input({ capturedAt: "2026-12-27T00:00:00.000Z" }));
  const after = await createBehaviorPassport(input({ capturedAt: "2026-12-27T00:01:00.000Z" }));
  const result = await compareBehaviorPassports(before, after);
  assert.equal(result.status, "compatible");
  assert.deepEqual(result.findings, []);
});

test("a previously passing scenario that fails is a breaking change", async () => {
  const before = await createBehaviorPassport(input());
  const afterInput = input();
  afterInput.observations[0].status = "failed";
  const after = await createBehaviorPassport(afterInput);
  const result = await compareBehaviorPassports(before, after);
  assert.equal(result.status, "breaking");
  assert.ok(result.findings.some(item => item.code === "scenario_regression"));
});

test("changed input types are reported as breaking", async () => {
  const before = await createBehaviorPassport(input());
  const next = input();
  next.observations[0].inputTypes.value = "number";
  const after = await createBehaviorPassport(next);
  const result = await compareBehaviorPassports(before, after);
  assert.equal(result.status, "breaking");
  assert.ok(result.findings.some(item => item.code === "input_type_changed"));
});

test("newly observed side effects require review", async () => {
  const before = await createBehaviorPassport(input());
  const next = input();
  next.observations[0].effects = [{ kind: "storage", target: "local-settings" }];
  const after = await createBehaviorPassport(next);
  const result = await compareBehaviorPassports(before, after);
  assert.equal(result.status, "review_required");
  assert.ok(result.findings.some(item => item.code === "side_effect_added"));
});

test("missing previously observed scenarios make the result inconclusive", async () => {
  const beforeInput = input();
  beforeInput.observations.push({
    id: "empty-input", status: "passed", inputTypes: {}, outputType: "string",
    effects: [], stateChanges: [], durationMs: 1
  });
  const before = await createBehaviorPassport(beforeInput);
  const after = await createBehaviorPassport(input());
  const result = await compareBehaviorPassports(before, after);
  assert.equal(result.status, "inconclusive");
  assert.ok(result.findings.some(item => item.code === "scenario_missing"));
});

test("comparison refuses a tampered passport", async () => {
  const before = await createBehaviorPassport(input());
  const after = { ...before, subject: { ...before.subject, version: "2.0.0" } };
  await assert.rejects(compareBehaviorPassports(before, after), /integrity/);
});

test("aggregates input optionality, effects and state transitions from observed scenarios", async () => {
  const source = input();
  source.observations.push({
    id: "number-input", status: "passed", inputTypes: { value: "number", locale: "string" },
    outputType: "string",
    effects: [{ kind: "event", target: "formatted" }],
    stateChanges: [{ path: "cache.lastValue", fromType: "undefined", toType: "string" }]
  });
  const passport = await createBehaviorPassport(source);
  assert.equal(passport.contract.inputs.find(item => item.name === "value").required, true);
  assert.equal(passport.contract.inputs.find(item => item.name === "locale").required, false);
  assert.deepEqual(passport.contract.outputs, ["string"]);
  assert.equal(passport.contract.sideEffects.length, 1);
  assert.equal(passport.contract.stateTransitions.length, 1);
});
