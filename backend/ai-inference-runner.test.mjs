import test from "node:test";
import assert from "node:assert/strict";
import { runAstraModelWithoutSharedQueue } from "./ai-inference-runner.mjs";

test("executes model work directly without a shared inference reservation", async () => {
  let calls = 0;
  const result = await runAstraModelWithoutSharedQueue({
    run: async () => { calls += 1; return { response: "model-result" }; }
  });
  assert.deepEqual(result, { response: "model-result" });
  assert.equal(calls, 1);
});

test("propagates model errors without queue or lease side effects", async () => {
  const failure = new Error("model unavailable");
  await assert.rejects(
    runAstraModelWithoutSharedQueue({ run: async () => { throw failure; } }),
    error => error === failure
  );
});

test("rejects a missing model callback", async () => {
  await assert.rejects(
    runAstraModelWithoutSharedQueue({}),
    /model callback is required/
  );
});
