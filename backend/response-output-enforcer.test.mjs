import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFallbackComparisonChart,
  ensureNativeComparisonChart,
  normalizeAstraChartBlocks
} from "./response-output-enforcer.mjs";

test("normalizes a chart specification hidden in a JSON code block", () => {
  const fence = String.fromCharCode(96).repeat(3);
  const reply = 'Analysis follows.\n\n' + fence + 'json\n{"chartType":"bar","title":"Student averages","xKey":"student","series":[{"dataKey":"average","label":"Average"}],"data":[{"student":"Aarav","average":85},{"student":"Riya","average":92}]}\n' + fence;
  const normalized = normalizeAstraChartBlocks(reply);
  assert.ok(normalized.includes(fence + "astra-chart"));
  assert.ok(!normalized.includes(fence + "json"));
  assert.match(normalized, /Student averages/);
});

test("leaves ordinary JSON examples as code", () => {
  const fence = String.fromCharCode(96).repeat(3);
  const reply = fence + 'json\n{"name":"example","enabled":true}\n' + fence;
  assert.equal(normalizeAstraChartBlocks(reply), reply);
});

test("normalizes a chart with an inferable category key", () => {
  const fence = String.fromCharCode(96).repeat(3);
  const reply = fence + 'json\n{"chartType":"column","series":[{"key":"sales","label":"Sales"}],"data":[{"month":"Jan","sales":12},{"month":"Feb","sales":18}]}\n' + fence;
  const normalized = normalizeAstraChartBlocks(reply);
  assert.ok(normalized.includes(fence + "astra-chart"));
  assert.match(normalized, /"chartType":"bar"/);
  assert.match(normalized, /"xKey":"month"/);
});

test("fallback chart retains every supplied monthly value and avoids duplicates", () => {
  const prompt = "Compare sales: January 120, February 180, March 150.";
  const chart = buildFallbackComparisonChart(prompt, "");
  assert.deepEqual(chart.data.map(item => item.sales), [120, 180, 150]);
  const fence = String.fromCharCode(96).repeat(3);
  const reply = ensureNativeComparisonChart(fence + 'json\n{"chartType":"bar","title":"Existing","xKey":"month","series":[{"dataKey":"sales"}],"data":[{"month":"Jan","sales":1},{"month":"Feb","sales":2}]}\n' + fence, prompt);
  assert.equal((reply.match(new RegExp(fence + "astra-chart", "g")) || []).length, 1);
});
