import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

test("disabled natural-language image generation returns offline status and reset time without reserving quota or queuing a job", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (String(url) === "https://nova.example/v1/chat/completions") {
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: JSON.stringify({ intent: "generate_image", aspectRatio: "1:1" }) } }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (String(url) === "https://supabase.example/auth/v1/user") {
      return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (String(url) === "https://supabase.example/rest/v1/rpc/astra_consume_ai_request_capacity") {
      return new Response(JSON.stringify({ allowed: true }), { status: 200 });
    }
    if (String(url) === "https://supabase.example/rest/v1/rpc/astra_acquire_ai_inference_slot") {
      return new Response(JSON.stringify({ granted: true, lease_token: "22222222-2222-4222-8222-222222222222" }), { status: 200 });
    }
    if (String(url) === "https://supabase.example/rest/v1/rpc/astra_release_ai_inference_slot") {
      return new Response("true", { status: 200 });
    }
    if (String(url) === "https://supabase.example/rest/v1/rpc/astra_search_messages") {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    throw new Error("Unexpected request: " + String(url));
  };

  try {
    const request = new Request("https://worker.example/chat", {
      method: "POST",
      headers: {
        "Origin": "https://astralore-aeb.pages.dev",
        "Authorization": "Bearer test-session-token",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ message: "Create an image of Saturn" })
    });
    const response = await worker.fetch(request, {
      SUPABASE_URL: "https://supabase.example",
      SUPABASE_ANON_KEY: "public-test-key-long-enough",
      ASTRA_NOVA_API_URL: "https://nova.example/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "test-nova-key",
      ASTRA_NOVA_MODEL: "test-coding-model",
      AI: {
        run: async () => ({
          response: JSON.stringify({ intent: "generate_image", aspectRatio: "1:1" })
        })
      }
    });

    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.reply, "The image-generation server is currently offline. Please try again later.");
    assert.equal(data.availability.state, "offline");
    assert.equal(data.queueJob, undefined);
    assert.equal(data.queueRequest, undefined);
    assert.ok(Number.isFinite(Date.parse(data.availability.dailyQuotaResetAt)));
    assert.ok(Date.parse(data.availability.dailyQuotaResetAt) > Date.now());
    // Auth, request budgeting, auxiliary inference admission/release and archive
    // retrieval run; no creative quota or private image-job endpoint is contacted.
    assert.ok(fetchCalls >= 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
