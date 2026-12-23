import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const AUTH = "Bearer astra-test-user-session";
const SERVER_TOKEN = "private-astra-model-server-token-at-least-32-characters";
const PROMPT = "Create an educational illustration of Saturn with its rings";

function setup({ promptVerdict = "safe", queueStatus = 202, requestBody = null } = {}) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, options });

    if (target === "https://nova.example/v1/chat/completions") {
      const body = JSON.parse(options.body || "{}");
      const promptText = body.messages?.map(item => String(item.content || "")).join("\n") || "";
      const answer = /intent classifier/i.test(promptText)
        ? JSON.stringify({ intent: "generate_image", aspectRatio: "1:1" })
        : promptVerdict;
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: answer } }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (target === "https://supabase.example/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID }), { status: 200 });
    }
    if (target === "https://supabase.example/rest/v1/rpc/astra_consume_ai_request_capacity") {
      return new Response(JSON.stringify({ allowed: true }), { status: 200 });
    }
    if (target === "https://supabase.example/rest/v1/rpc/astra_acquire_ai_inference_slot") {
      return new Response(JSON.stringify({ granted: true, lease_token: "22222222-2222-4222-8222-222222222222" }), { status: 200 });
    }
    if (target === "https://supabase.example/rest/v1/rpc/astra_release_ai_inference_slot") {
      return new Response("true", { status: 200 });
    }
    if (target === "https://supabase.example/rest/v1/rpc/astra_search_messages") {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target === "https://supabase.example/rest/v1/rpc/astra_reserve_creative_usage") {
      return new Response(JSON.stringify([{
        allowed: true,
        remaining: 9,
        budget_remaining_usd: 0.01,
        unlimited: false
      }]), { status: 200 });
    }
    if (target === "https://supabase.example/rest/v1/rpc/astra_release_creative_usage") {
      return new Response("true", { status: 200 });
    }
    if (target === "https://private-model.example/v1/public/jobs") {
      return new Response(
        JSON.stringify({ job_id: JOB_ID, status: "queued" }),
        { status: queueStatus, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error("Unexpected network request: " + target);
  };

  const env = {
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_ANON_KEY: "public-test-anon-key",
    ASTRA_NOVA_API_URL: "https://nova.example/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "test-nova-key",
    ASTRA_NOVA_MODEL: "test-coding-model",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key-with-at-least-32-characters",
    ASTRA_CREATIVE_ENABLED: "true",
    ASTRA_CREATIVE_OWNER_USER_ID: USER_ID,
    ASTRA_IMAGE_MODEL_ID: "astra-sd35-medium",
    ASTRA_MODEL_CATALOG_JSON: JSON.stringify([{
      model_id: "astra-sd35-medium",
      enabled: true,
      modalities: ["image"],
      aspect_ratios: ["1:1", "9:16", "16:9"],
      max_width: 1024,
      max_height: 1024,
      max_pixels: 1048576
    }]),
    ASTRA_QUEUE_API_ENABLED: "true",
    ASTRA_PUBLIC_QUEUE_API_ENABLED: "true",
    ASTRA_MODEL_RUNTIME_READY: "true",
    ASTRA_MODERATION_READY: "true",
    ASTRA_OUTPUT_MODERATION_READY: "true",
    ASTRA_WORKER_API_ENABLED: "true",
    ASTRA_WORKER_PROCESS_READY: "true",
    ASTRA_CREATIVE_GENERATION_APPROVED: "true",
    ASTRA_COST_POLICY_APPROVED: "true",
    ASTRA_MODEL_SERVER_URL: "https://private-model.example",
    ASTRA_MODEL_SERVER_TOKEN: SERVER_TOKEN,
    AI: {
      run: async model => {
        if (model === "@cf/google/gemma-4-26b-a4b-it") {
          return { response: JSON.stringify({ intent: "generate_image", aspectRatio: "1:1" }) };
        }
        if (model === "@cf/meta/llama-guard-3-8b") {
          return { response: promptVerdict };
        }
        throw new Error("Unexpected model call: " + model);
      }
    }
  };

  const request = new Request("https://worker.example/chat", {
    method: "POST",
    headers: {
      "Origin": "https://astralore-aeb.pages.dev",
      "Authorization": AUTH,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(requestBody || { message: PROMPT })
  });

  return {
    calls,
    restore: () => { globalThis.fetch = originalFetch; },
    run: () => worker.fetch(request, env)
  };
}

test("natural-language image request passes auth and moderation, reserves quota, and creates one private queue job", async () => {
  const testCase = setup();
  try {
    const response = await testCase.run();
    assert.equal(response.status, 202);
    const data = await response.json();

    assert.match(data.reply, /show the result here/i);
    assert.equal(data.queueJob.job_id, JOB_ID);
    assert.equal(data.queueJob.status, "queued");
    assert.equal(data.queueRequest, undefined);

    const reserve = testCase.calls.find(call => call.url.endsWith("/rpc/astra_reserve_creative_usage"));
    const create = testCase.calls.find(call => call.url === "https://private-model.example/v1/public/jobs");
    assert.ok(reserve, "quota must be reserved before queue submission");
    assert.ok(create, "the private queue must receive the job");
    assert.equal(create.options.method, "POST");
    assert.equal(create.options.headers.Authorization, AUTH);
    assert.equal(create.options.headers["X-ASTRA-Server-Token"], SERVER_TOKEN);

    const forwarded = JSON.parse(create.options.body);
    assert.equal(forwarded.model_id, "astra-sd35-medium");
    assert.equal(forwarded.brief.prompt, PROMPT);
    assert.equal(forwarded.user_id, undefined);
    assert.match(forwarded.idempotency_key, /^astra-/);
    assert.equal(testCase.calls.some(call => call.url.endsWith("/rpc/astra_release_creative_usage")), false);
    assert.ok(testCase.calls.some(call => call.url.endsWith("/rpc/astra_acquire_ai_inference_slot")));
    assert.ok(testCase.calls.some(call => call.url.endsWith("/rpc/astra_release_ai_inference_slot")));
  } finally {
    testCase.restore();
  }
});

test("unsafe natural-language image prompt is rejected before quota reservation or queue submission", async () => {
  const testCase = setup({ promptVerdict: "unsafe" });
  try {
    const response = await testCase.run();
    assert.equal(response.status, 200);
    const data = await response.json();

    assert.match(data.reply, /did not pass.*safety check/i);
    assert.equal(data.queueJob, undefined);
    assert.equal(testCase.calls.some(call => call.url.endsWith("/rpc/astra_reserve_creative_usage")), false);
    assert.equal(testCase.calls.some(call => call.url === "https://private-model.example/v1/public/jobs"), false);
  } finally {
    testCase.restore();
  }
});

test("queue rejection releases the reserved image allowance and does not claim a job was accepted", async () => {
  const testCase = setup({ queueStatus: 503 });
  try {
    const response = await testCase.run();
    assert.equal(response.status, 200);
    const data = await response.json();

    assert.match(data.reply, /queue is not ready|temporarily unavailable/i);
    assert.equal(data.queueJob, undefined);
    assert.ok(testCase.calls.some(call => call.url.endsWith("/rpc/astra_reserve_creative_usage")));
    assert.ok(testCase.calls.some(call => call.url.endsWith("/rpc/astra_release_creative_usage")));
  } finally {
    testCase.restore();
  }
});


test("direct queue create is rejected even for an authenticated owner when every readiness flag is true", async () => {
  const testCase = setup({
    requestBody: {
      queueAction: {
        operation: "create",
        modality: "image",
        modelId: "astra-sd35-medium",
        aspectRatio: "1:1",
        width: 1024,
        height: 1024,
        brief: { prompt: PROMPT, modality: "image", aspect_ratio: "1:1" },
        idempotencyKey: "direct-create-0001",
        costAcknowledged: true,
        durationSeconds: null
      }
    }
  });
  try {
    const response = await testCase.run();
    assert.equal(response.status, 403);
    const data = await response.json();
    assert.match(data.error, /submitted through ASTRA chat/i);
    assert.equal(testCase.calls.some(call => call.url === "https://private-model.example/v1/public/jobs"), false);
    assert.equal(testCase.calls.some(call => call.url.endsWith("/rpc/astra_reserve_creative_usage")), false);
  } finally {
    testCase.restore();
  }
});

test("Image Studio request passes owner auth and prompt moderation before private queue submission", async () => {
  const testCase = setup({
    requestBody: {
      creativeAction: { operation: "generate-image", prompt: PROMPT, aspectRatio: "1:1" },
      costAcknowledged: true
    }
  });
  try {
    const response = await testCase.run();
    assert.equal(response.status, 202);
    const data = await response.json();
    assert.equal(data.queueJob.job_id, JOB_ID);
    assert.equal(data.remainingToday, 9);
    const reserve = testCase.calls.find(call => call.url.endsWith("/rpc/astra_reserve_creative_usage"));
    const create = testCase.calls.find(call => call.url === "https://private-model.example/v1/public/jobs");
    assert.ok(reserve, "Image Studio must reserve quota before queue submission");
    assert.ok(create, "Image Studio must submit to the private model queue");
    const forwarded = JSON.parse(create.options.body);
    assert.equal(forwarded.brief.prompt, PROMPT);
    assert.equal(forwarded.brief.source, "astra-image-studio");
    assert.match(forwarded.idempotency_key, /^astra-studio-/);
  } finally {
    testCase.restore();
  }
});

test("unsafe Image Studio prompt is rejected without quota reservation or queue submission", async () => {
  const testCase = setup({
    promptVerdict: "unsafe",
    requestBody: {
      creativeAction: { operation: "generate-image", prompt: PROMPT, aspectRatio: "1:1" },
      costAcknowledged: true
    }
  });
  try {
    const response = await testCase.run();
    assert.equal(response.status, 400);
    const data = await response.json();
    assert.match(data.error, /safety check did not approve/i);
    assert.equal(testCase.calls.some(call => call.url.endsWith("/rpc/astra_reserve_creative_usage")), false);
    assert.equal(testCase.calls.some(call => call.url === "https://private-model.example/v1/public/jobs"), false);
  } finally {
    testCase.restore();
  }
});

test("Image Studio releases quota when the private queue rejects a job", async () => {
  const testCase = setup({
    queueStatus: 503,
    requestBody: {
      creativeAction: { operation: "generate-image", prompt: PROMPT, aspectRatio: "1:1" },
      costAcknowledged: true
    }
  });
  try {
    const response = await testCase.run();
    assert.equal(response.status, 503);
    const data = await response.json();
    assert.match(data.error, /private queue/i);
    assert.ok(testCase.calls.some(call => call.url.endsWith("/rpc/astra_reserve_creative_usage")));
    assert.ok(testCase.calls.some(call => call.url.endsWith("/rpc/astra_release_creative_usage")));
  } finally {
    testCase.restore();
  }
});

test("creative health endpoint identifies the private queue API and current pause state", async () => {
  const request = new Request("https://worker.example/health/creative", {
    method: "GET",
    headers: { Origin: "https://astralore-aeb.pages.dev" }
  });
  const response = await worker.fetch(request, {
    ASTRA_CREATIVE_ENABLED: "false"
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS");
  const data = await response.json();
  assert.equal(data.apiVersion, "astra-private-queue-v1");
  assert.equal(data.imageGeneration, "private-queue");
  assert.equal(data.enabled, false);
});

