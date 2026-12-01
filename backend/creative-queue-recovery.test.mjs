import test from "node:test";
import assert from "node:assert/strict";
import { createQueueClient } from "../astra-queue-client.mjs";

const JOB_ID = "22222222-2222-4222-8222-222222222222";
const TOKEN = "authenticated-user-session-token";

test("a restored job ID is enough to fetch current status and a fresh private image URL", async () => {
  const calls = [];
  const client = createQueueClient({
    apiUrl: "https://astra.example/chat",
    getAccessToken: async () => TOKEN,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      calls.push({ url, options, body });
      if (body.queueAction.operation === "status") {
        return new Response(JSON.stringify({
          job: { id: JOB_ID, status: "succeeded" },
          status: "succeeded"
        }), { status: 200 });
      }
      if (body.queueAction.operation === "asset-url") {
        return new Response(JSON.stringify({
          signed_url: "https://private-storage.example/image.png?token=fresh",
          mime_type: "image/png"
        }), { status: 200 });
      }
      throw new Error("Unexpected queue operation");
    }
  });

  const completion = await client.waitForCompletion(JOB_ID, {
    pollIntervalMs: 1000,
    timeoutMs: 5000
  });

  assert.equal(completion.status, "succeeded");
  assert.equal(completion.asset.url, "https://private-storage.example/image.png?token=fresh");
  assert.equal(completion.asset.mimeType, "image/png");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.body.queueAction), [
    { operation: "status", jobId: JOB_ID },
    { operation: "asset-url", jobId: JOB_ID }
  ]);
  for (const call of calls) {
    assert.equal(call.options.headers.Authorization, "Bearer " + TOKEN);
    assert.equal(call.options.method, "POST");
  }
});

test("a restored job that is still running resumes polling until it succeeds", async () => {
  const calls = [];
  const statuses = ["running", "succeeded"];
  const client = createQueueClient({
    apiUrl: "https://astra.example/chat",
    getAccessToken: async () => TOKEN,
    fetchImpl: async (_url, options) => {
      const operation = JSON.parse(options.body).queueAction.operation;
      calls.push(operation);
      if (operation === "status") {
        return new Response(JSON.stringify({ status: statuses.shift() }), { status: 200 });
      }
      return new Response(JSON.stringify({
        asset_url: "https://private-storage.example/recovered.webp",
        mime_type: "image/webp"
      }), { status: 200 });
    }
  });

  const completion = await client.waitForCompletion(JOB_ID, {
    pollIntervalMs: 1000,
    timeoutMs: 5000
  });

  assert.equal(completion.status, "succeeded");
  assert.equal(completion.asset.mimeType, "image/webp");
  assert.deepEqual(calls, ["status", "status", "asset-url"]);
});

test("recovery rejects malformed job IDs before making a network request", async () => {
  let calls = 0;
  const client = createQueueClient({
    apiUrl: "https://astra.example/chat",
    getAccessToken: async () => TOKEN,
    fetchImpl: async () => {
      calls += 1;
      return new Response("{}");
    }
  });

  await assert.rejects(
    client.waitForCompletion("../another-users-job", {
      pollIntervalMs: 1000,
      timeoutMs: 5000
    }),
    /Invalid ASTRA job ID/
  );
  assert.equal(calls, 0);
});

test("recovery refuses an unsafe or unsupported private asset URL", async () => {
  const client = createQueueClient({
    apiUrl: "https://astra.example/chat",
    getAccessToken: async () => TOKEN,
    fetchImpl: async (_url, options) => {
      const operation = JSON.parse(options.body).queueAction.operation;
      return operation === "status"
        ? new Response(JSON.stringify({ status: "succeeded" }), { status: 200 })
        : new Response(JSON.stringify({
            asset_url: "http://not-private.example/image.png",
            mime_type: "image/png"
          }), { status: 200 });
    }
  });

  await assert.rejects(
    client.waitForCompletion(JOB_ID, {
      pollIntervalMs: 1000,
      timeoutMs: 5000
    }),
    /valid private asset URL/
  );
});
