import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const origin = "https://ovuvip999999-art.github.io";

function makeAI() {
  return {
    async run(model, input, options) {
      assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
      assert.equal(options.stream, true);
      const encoder = new TextEncoder();
      const chunks = [
        'data: {"response":"A careful "}' + "\n\n",
        'data: {"response":"answer."}' + "\n\n",
        "data: [DONE]\n\n"
      ];
      return new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        }
      });
    }
  };
}

test("streams real activity stages and generated answer tokens", async () => {
  const request = new Request("https://astra.test/", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Explain Newton's second law", history: [] })
  });
  const response = await worker.fetch(request, { AI: makeAI() });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const body = await response.text();
  assert.match(body, /"stage":"thinking"/);
  assert.match(body, /"type":"delta"/);
  assert.match(body, /"reply":"A careful answer\."/);
});

test("rejects unapproved origins before calling the model", async () => {
  const request = new Request("https://astra.test/", {
    method: "POST",
    headers: { Origin: "https://not-astralore.example", "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Hello" })
  });
  const response = await worker.fetch(request, { AI: { run() { throw new Error("must not run"); } } });
  assert.equal(response.status, 403);
});

test("keeps the normal JSON error response for an invalid request", async () => {
  const request = new Request("https://astra.test/", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{invalid"
  });
  const response = await worker.fetch(request, { AI: makeAI() });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "Invalid request.");
});

test("labels code-generation activity accurately before streaming code", async () => {
  const request = new Request("https://astra.test/", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Write a Python function to add two numbers", history: [] })
  });
  const response = await worker.fetch(request, { AI: makeAI() });
  const body = await response.text();
  assert.match(body, /"stage":"preparing_code"/);
  assert.match(body, /Preparing your code response/);
});
