import test from "node:test";
import assert from "node:assert/strict";
import { parseNovaCommand } from "./nova-acs011.js";

test("ordinary chat is not intercepted", () => assert.equal(parseNovaCommand("hello ASTRA"), null));
test("help and status parse", () => {
  assert.deepEqual(parseNovaCommand("NOVA: help"), { type: "help" });
  assert.deepEqual(parseNovaCommand("NOVA: status"), { type: "status" });
});
test("sum_squares parses a JSON number array", () => {
  assert.deepEqual(parseNovaCommand("NOVA: sum_squares [1,2,3]"), {
    type: "compute", algorithmId: "sum_squares", inputs: [1,2,3]
  });
});
test("prime_count parses a bounded integer", () => {
  assert.deepEqual(parseNovaCommand("NOVA: prime_count 10000"), {
    type: "compute", algorithmId: "prime_count", inputs: 10000
  });
});
test("invalid commands and inputs are rejected", () => {
  assert.throws(() => parseNovaCommand("NOVA: sum_squares nope"), /Use:/);
  assert.throws(() => parseNovaCommand("NOVA: prime_count 999999999"), /0 to 120000/);
  assert.throws(() => parseNovaCommand("NOVA: execute code"), /Unknown NOVA command/);
});
