import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const AUTH = "Bearer astra-test-user-session";
const SERVER_TOKEN = "private-astra-model-server-token-at-least-32-characters";
const PROMPT = "Create an educational illustration of Saturn with its rings";

function setup({ promptVerdict = "safe", imageFailure = false, requestBody = null } = {}) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, options });

    if (target === "https://supabase.example/auth/v1/user") {
      return new Response(JSON.stringify({ id: USER_ID }), { status: 200 });
    }
    if (target === "https://supabase.example/rest/v1/rpc/astra_reserve_creative_usage") {
      return new Response(JSON.stringify([{
        allowed: true,
        remaining: 1,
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
    ASTRA_WORKER_API_ENABLED: "true",
    ASTRA_WORKER_PROCESS_READY: "true",
    ASTRA_CREATIVE_GENERATION_APPROVED: "true",
    ASTRA_COST_POLICY_APPROVED: "true",
    ASTRA_MODEL_SERVER_URL: "https://private-model.example",
    ASTRA_MODEL_SERVER_TOKEN: SERVER_TOKEN,
    ASTRA_IMAGE_PROVIDER: "cloudflare-workers-ai",
    AI: {
      run: async (model, options) => {
        if (model === "@cf/google/gemma-4-26b-a4b-it" &&
            options.messages[0].role === "system") {
          return { response: JSON.stringify({ intent: "generate_image", aspectRatio: "1:1" }) };
        }
        if (model === "@cf/meta/llama-guard-3-8b") return { response: promptVerdict };
        if (model === "@cf/black-forest-labs/flux-1-schnell") {
          if (imageFailure) throw new Error("simulated Cloudflare image failure");
          return { image: "/9j/2QAAAAAAAAAAAAAAAA==" };
        }
        if (model === "@cf/google/gemma-4-26b-a4b-it") {
          return { response: '{"safe":true,"confidence":0.99,"flags":[]}' };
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

test("natural-language image request uses the direct Cloudflare provider after auth and moderation", async () => {
  const testCase = setup();
  try {
    const response = await testCase.run();
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.match(data.reply, /image you requested/i);
    assert.equal(data.generatedImage.mimeType, "image/jpeg");
    assert.equal(data.generatedImage.image, "/9j/2QAAAAAAAAAAAAAAAA==");
    assert.equal(data.queueJob, undefined);
    assert.equal(data.queueRequest, undefined);
    const reserve = testCase.calls.find(call => call.url.endsWith("/rpc/astra_reserve_creative_usage"));
    assert.ok(reserve, "quota must be reserved before image generation");
    assert.equal(testCase.calls.some(call => call.url === "https://private-model.example/v1/public/jobs"), false);
    assert.equal(testCase.calls.some(call => call.url.endsWith("/rpc/astra_release_creative_usage")), false);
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

test("Cloudflare image failure releases the reserved allowance and does not claim success", async () => {
  const testCase = setup({ imageFailure: true });
  try {
    const response = await testCase.run();
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.match(data.reply, /could not safely complete/i);
    assert.equal(data.generatedImage, undefined);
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
