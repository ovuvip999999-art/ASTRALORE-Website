import test from "node:test";
import assert from "node:assert/strict";
import { createWebsiteProject } from "../website-studio-generator.mjs";
import { compareLayoutSimilarity, evaluateWebsiteCandidate, selectDiverseCandidates } from "../website-studio-diversity.mjs";

const brief = "Create a premium travel discovery website for curated journeys, destinations, itineraries, guest stories and booking enquiries.";
const makeBatch = () => Array.from({ length: 8 }, (_, variant) => createWebsiteProject(brief, { seed: "diversity-evaluation-" + variant, variant }));

test("candidate evaluator scores real generated sites and exposes actionable quality checks", () => {
  const report = evaluateWebsiteCandidate(makeBatch()[0]);
  assert.ok(report.score >= 55, "A generated candidate should reach usable quality");
  assert.equal(typeof report.checks.responsive, "boolean");
  assert.equal(typeof report.checks.architectureStyles, "boolean");
  assert.ok(report.fingerprint.architecture);
});

test("four selected candidates have different architecture families and low structural similarity", () => {
  const batch = makeBatch();
  const result = selectDiverseCandidates(batch, { limit: 4, maxSimilarity: 0.80 });
  assert.equal(result.candidates.length, 4);
  assert.equal(new Set(result.candidates.map(candidate => candidate.spec.architecture)).size, 4);
  for (let i = 0; i < result.candidates.length; i++) {
    for (let j = i + 1; j < result.candidates.length; j++) {
      assert.ok(compareLayoutSimilarity(result.candidates[i], result.candidates[j]) < 0.80);
    }
  }
  assert.equal(result.report.selected, 4);
  assert.equal(result.report.evaluated, 8);
});

test("duplicate architecture candidates are not preferred over a distinct architecture", () => {
  const batch = makeBatch();
  const duplicate = { ...batch[0], spec: { ...batch[0].spec, architecture: batch[0].spec.architecture } };
  const result = selectDiverseCandidates([batch[0], duplicate, batch[1], batch[2]], { limit: 3 });
  assert.equal(new Set(result.candidates.map(candidate => candidate.spec.architecture)).size, 3);
});

test("candidate selection does not mutate source candidates", () => {
  const batch = makeBatch();
  const before = batch.map(candidate => candidate.spec.variant);
  selectDiverseCandidates(batch, { limit: 4 });
  assert.deepEqual(batch.map(candidate => candidate.spec.variant), before);
});

test("near-identical markup and styling are rejected even when their architecture labels differ", () => {
  const [base, alternative] = makeBatch();
  const nearDuplicate = { ...base, spec: { ...base.spec, architecture: "invented-distinct-label" } };
  assert.ok(compareLayoutSimilarity(base, nearDuplicate) >= 0.80);
  const result = selectDiverseCandidates([base, nearDuplicate, alternative], { limit: 2, maxSimilarity: 0.80 });
  assert.ok(!result.candidates.includes(nearDuplicate));
  assert.equal(result.candidates.length, 2);
});
