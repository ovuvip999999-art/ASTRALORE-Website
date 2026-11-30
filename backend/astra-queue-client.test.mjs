import test from "node:test";
import assert from "node:assert/strict";
import { createQueueClient } from "../astra-queue-client.mjs";

const JOB_ID = "22222222-2222-4222-8222-222222222222";

function response(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

test("queue client sends actions only through authenticated ASTRA API", async () => {
  let captured;
  const client = createQueueClient({
    apiUrl: "https://astralore-astra-api.astralore.workers.dev",
    getAccessToken: async () => "user-session-token",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response({ job_id: JOB_ID, status: "queued" }, 202);
    }
  });
  const result = await client.request({ operation: "status", jobId: JOB_ID });
  assert.equal(result.status, "queued");
  assert.equal(captured.url, "https://astralore-astra-api.astralore.workers.dev");
  assert.equal(captured.options.headers.Authorization, "Bearer user-session-token");
  assert.deepEqual(JSON.parse(captured.options.body), {
    queueAction: { operation: "status", jobId: JOB_ID }
  });
});

test("queue client refuses requests without an authenticated session", async () => {
  let calls = 0;
  const client = createQueueClient({
    apiUrl: "https://astra.example",
    getAccessToken: async () => null,
    fetchImpl: async () => { calls++; return response({}); }
  });
  await assert.rejects(client.getStatus(JOB_ID), /session expired/i);
  assert.equal(calls, 0);
});

test("queue status rejects malformed job IDs before network access", async () => {
  let calls = 0;
  const client = createQueueClient({
    apiUrl: "https://astra.example",
    getAccessToken: async () => "token",
    fetchImpl: async () => { calls++; return response({}); }
  });
  await assert.rejects(client.getStatus("../other"), /job ID/i);
  assert.equal(calls, 0);
});

test("polls a queued job to completion and retrieves only a safe HTTPS image URL", async () => {
  const operations = [];
  const client = createQueueClient({
    apiUrl: "https://astra.example",
    getAccessToken: async () => "token",
    fetchImpl: async (_url, options) => {
      const action = JSON.parse(options.body).queueAction;
      operations.push(action.operation);
      if (action.operation === "status") {
        return response({ job: { status: operations.length === 1 ? "queued" : "succeeded" } });
      }
      return response({ asset_url: "https://storage.example/signed/image.png", mime_type: "image/png" });
    }
  });
  const result = await client.waitForCompletion(JOB_ID, { pollIntervalMs: 1000, timeoutMs: 5000 });
  assert.equal(result.status, "succeeded");
  assert.equal(result.asset.url, "https://storage.example/signed/image.png");
  assert.deepEqual(operations, ["status", "status", "asset-url"]);
});

test("does not display an unsafe or unsupported private asset URL", async () => {
  const client = createQueueClient({
    apiUrl: "https://astra.example",
    getAccessToken: async () => "token",
    fetchImpl: async () => response({ asset_url: "http://storage.example/image.png", mime_type: "image/png" })
  });
  await assert.rejects(client.getAssetUrl(JOB_ID), /valid private asset URL/i);
});

test("terminal failures stop polling and surface a bounded error", async () => {
  const client = createQueueClient({
    apiUrl: "https://astra.example",
    getAccessToken: async () => "token",
    fetchImpl: async () => response({ status: "failed", error: "MODEL_RUNTIME_UNAVAILABLE" })
  });
  await assert.rejects(
    client.waitForCompletion(JOB_ID, { pollIntervalMs: 1000, timeoutMs: 5000 }),
    /MODEL_RUNTIME_UNAVAILABLE/
  );
});

test("keeps waiting while the GPU worker is offline instead of treating it as a failure", async () => {
  let statusCalls = 0;
  const client = createQueueClient({
    apiUrl: "https://astra.example",
    getAccessToken: async () => "token",
    fetchImpl: async (_url, options) => {
      const action = JSON.parse(options.body).queueAction;
      if (action.operation === "status") {
        statusCalls += 1;
        return response({ status: statusCalls === 1 ? "waiting_for_worker" : "failed" });
      }
      return response({});
    }
  });
  await assert.rejects(
    client.waitForCompletion(JOB_ID, { pollIntervalMs: 1000, timeoutMs: 5000 }),
    /generation job did not complete/i
  );
  assert.equal(statusCalls, 2);
});

test("cancellation uses the authenticated queue operation", async () => {
  let captured;
  const client = createQueueClient({
    apiUrl: "https://astra.example",
    getAccessToken: async () => "token",
    fetchImpl: async (_url, options) => {
      captured = JSON.parse(options.body).queueAction;
      return response({ status: "cancel_requested" });
    }
  });
  await client.cancel(JOB_ID);
  assert.deepEqual(captured, { operation: "cancel", jobId: JOB_ID });
});
