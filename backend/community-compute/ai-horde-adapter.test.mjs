import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_HORDE_COMMUNITY_LIMITS,
  getAiHordeModelCatalogue,
  createAiHordeChatCompletion
} from "./ai-horde-adapter.mjs";

const MODEL = "Qwen/Qwen3.8-27B";
const CONSENT = {
  verified: true,
  granted: true,
  scope: "community-inference",
  receiptId: "receipt-12345678"
};

function modelCards(model = MODEL, workers = 2) {
  return {
    data: [{
      id: model,
      x_horde: { workers },
      supported_parameters: ["max_tokens", "temperature"]
    }]
  };
}

function input(overrides = {}) {
  return {
    consent: CONSENT,
    modelIds: [MODEL],
    messages: [{ role: "user", content: "Explain photosynthesis." }],
    maxTokens: 128,
    temperature: 0.2,
    stream: true,
    ...overrides
  };
}

test("returns only online models with bounded, normalized capacity metadata", async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://oai.aihorde.net/v1/models");
    assert.equal(init.headers.Authorization, "Bearer 0000000000");
    return new Response(JSON.stringify({
      data: [
        {
          id: "Qwen/Qwen3.8-Flash-Next",
          context_length: 65536,
          architecture: { input_modalities: ["text", "image", "audio"] },
          top_provider: { max_completion_tokens: 3584 },
          supported_parameters: ["max_tokens", "temperature", 123],
          x_horde: { workers: 1, queued: 3584 }
        },
        {
          id: "Qwen/Qwen3.8-27B",
          x_horde: { workers: 0, queued: 0 }
        },
        {
          id: "GPT-OSS-20B",
          context_length: 8192,
          top_provider: { max_completion_tokens: 1024 },
          x_horde: { workers: 3, queued: 12 }
        },
        { id: null, x_horde: { workers: 5, queued: 0 } }
      ]
    }), { status: 200 });
  };

  const catalogue = await getAiHordeModelCatalogue({ fetchImpl });
  assert.deepEqual(catalogue.map(model => model.id), [
    "GPT-OSS-20B",
    "Qwen/Qwen3.8-Flash-Next"
  ]);
  assert.equal(catalogue[0].onlineWorkers, 3);
  assert.equal(catalogue[0].queuedTokens, 12);
  assert.equal(catalogue[1].contextLength, 65536);
  assert.deepEqual(catalogue[1].inputModalities, ["text", "image"]);
  assert.deepEqual(catalogue[1].supportedParameters, ["max_tokens", "temperature"]);
});

test("requires verified explicit consent before any network request", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new Error("must not call");
  };
  await assert.rejects(
    () => createAiHordeChatCompletion(input({ consent: { granted: true } }), { fetchImpl }),
    /CONSENT_REQUIRED/
  );
  assert.equal(calls, 0);
});

test("sends only plain user and assistant messages to available models", async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    if (url.endsWith("/models")) {
      return new Response(JSON.stringify(modelCards()), { status: 200 });
    }
    return new Response("data: [DONE]\n\n", {
      status: 200,
      headers: { "Content-Type": "text/event-stream" }
    });
  };

  const response = await createAiHordeChatCompletion(input({
    messages: [
      { role: "user", content: "Explain photosynthesis.", secret: "do-not-forward" },
      { role: "assistant", content: "Plants use light.", privateData: "do-not-forward" }
    ],
    userId: "private-user-id",
    memory: { private: true },
    connectedApps: { mail: "private" },
    apiKey: "must-be-ignored"
  }), { fetchImpl });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-ASTRA-Community-Provider"), "ai-horde");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://oai.aihorde.net/v1/models");
  assert.equal(requests[1].url, "https://oai.aihorde.net/v1/chat/completions");

  const auth = requests[1].init.headers.Authorization;
  assert.equal(auth, "Bearer 0000000000");
  const body = JSON.parse(requests[1].init.body);
  assert.deepEqual(body.models, [MODEL]);
  assert.deepEqual(body.messages, [
    { role: "user", content: "Explain photosynthesis." },
    { role: "assistant", content: "Plants use light." }
  ]);
  assert.equal(body.stream, true);
  assert.equal(body.max_tokens, 128);
  assert.deepEqual(body.horde, {
    trusted_workers: true,
    validated_backends: true,
    conformance: "strict",
    availability_mode: "fail_fast",
    max_kudos: 1,
    include_reasoning: false,
    context_fit: "truncate_oldest"
  });
  assert.equal(JSON.stringify(body).includes("do-not-forward"), false);
  assert.equal(JSON.stringify(body).includes("private-user-id"), false);
  assert.equal(JSON.stringify(body).includes("must-be-ignored"), false);
  assert.equal(requests[1].init.headers["X-Title"], "ASTRA");
});

test("rejects ASTRA system prompts, tool messages, images and oversized payloads", async () => {
  const fetchImpl = async () => new Response(JSON.stringify(modelCards()), { status: 200 });
  await assert.rejects(
    () => createAiHordeChatCompletion(input({
      messages: [{ role: "system", content: "Internal ASTRA system prompt" }]
    }), { fetchImpl }),
    /plain user or assistant text/
  );
  await assert.rejects(
    () => createAiHordeChatCompletion(input({
      messages: [{ role: "tool", content: "tool result" }]
    }), { fetchImpl }),
    /plain user or assistant text/
  );
  await assert.rejects(
    () => createAiHordeChatCompletion(input({
      messages: [{ role: "user", content: "x".repeat(12_001) }]
    }), { fetchImpl }),
    /invalid length/
  );
  await assert.rejects(
    () => createAiHordeChatCompletion(input({
      messages: [{ role: "user", content: "x".repeat(12_000) }, { role: "assistant", content: "y".repeat(12_000) }, { role: "user", content: "z".repeat(12_000) }]
    }), { fetchImpl }),
    /combined message content/i
  );
});

test("rejects unavailable model IDs without submitting a request", async () => {
  let submitted = false;
  const fetchImpl = async (url) => {
    if (url.endsWith("/models")) return new Response(JSON.stringify(modelCards(MODEL, 0)), { status: 200 });
    submitted = true;
    return new Response("{}", { status: 200 });
  };
  const response = await createAiHordeChatCompletion(input(), { fetchImpl });
  assert.equal(response.status, 503);
  assert.equal(submitted, false);
  const body = await response.json();
  assert.equal(body.error.code, "AI_HORDE_MODEL_UNAVAILABLE");
});

test("sanitizes upstream rate-limit and error responses", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/models")) return new Response(JSON.stringify(modelCards()), { status: 200 });
    return new Response(JSON.stringify({
      error: { message: "private provider diagnostics", code: "TooManyPrompts", secret: "hide" }
    }), { status: 429, headers: { "Retry-After": "37" } });
  };
  const response = await createAiHordeChatCompletion(input(), { fetchImpl });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "37");
  const body = await response.json();
  assert.equal(body.error.code, "AI_HORDE_RATE_LIMITED");
  assert.equal(JSON.stringify(body).includes("private provider diagnostics"), false);
  assert.equal(JSON.stringify(body).includes("hide"), false);
});

test("returns OpenAI-compatible non-streaming responses without modifying content", async () => {
  const completion = {
    id: "chatcmpl-test",
    object: "chat.completion",
    model: MODEL,
    choices: [{ index: 0, message: { role: "assistant", content: "Hello." }, finish_reason: "stop" }],
    usage: { prompt_tokens: 12, completion_tokens: 2, total_tokens: 14 }
  };
  const fetchImpl = async (url) => {
    if (url.endsWith("/models")) return new Response(JSON.stringify(modelCards()), { status: 200 });
    return new Response(JSON.stringify(completion), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };
  const response = await createAiHordeChatCompletion(input({ stream: false }), { fetchImpl });
  assert.equal(response.headers.get("Content-Type"), "application/json");
  assert.deepEqual(await response.json(), completion);
});

test("filters community streaming tool-call frames before returning them to ASTRA", async () => {
  const events = [
    { choices: [{ delta: { role: "assistant" }, finish_reason: null }] },
    { choices: [{ delta: { content: "Safe text" }, finish_reason: null }] },
    { choices: [{ delta: { tool_calls: [{ id: "private-call-id", function: { name: "dangerous_tool", arguments: "{}" } }] }, finish_reason: "tool_calls" }] },
    "[DONE]"
  ];
  const sse = events.map(event => "data: " + (typeof event === "string" ? event : JSON.stringify(event)) + "\n\n").join("");
  const fetchImpl = async url => {
    if (url.endsWith("/models")) return new Response(JSON.stringify(modelCards()), { status: 200 });
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const response = await createAiHordeChatCompletion(input(), { fetchImpl });
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.equal(text.includes("Safe text"), true);
  assert.equal(text.includes("AI_HORDE_UNEXPECTED_TOOL_CALL"), true);
  assert.equal(text.includes("dangerous_tool"), false);
  assert.equal(text.includes("private-call-id"), false);
});

test("sanitizes provider errors embedded after streaming headers", async () => {
  const sse = "data: " + JSON.stringify({
    error: { message: "upstream private diagnostics", code: "ChatRequestFaulted", secret: "hidden" }
  }) + "\n\ndata: [DONE]\n\n";
  const fetchImpl = async url => {
    if (url.endsWith("/models")) return new Response(JSON.stringify(modelCards()), { status: 200 });
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const response = await createAiHordeChatCompletion(input(), { fetchImpl });
  const text = await response.text();
  assert.equal(text.includes("AI_HORDE_STREAM_FAILED"), true);
  assert.equal(text.includes("upstream private diagnostics"), false);
  assert.equal(text.includes("hidden"), false);
});

test("rejects unexpected tool calls in non-streaming community responses", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/models")) return new Response(JSON.stringify(modelCards()), { status: 200 });
    return new Response(JSON.stringify({
      choices: [{
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "private-call-id", function: { name: "dangerous_tool", arguments: "{}" } }]
        }
      }]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const response = await createAiHordeChatCompletion(input({ stream: false }), { fetchImpl });
  const body = await response.json();
  assert.equal(response.status, 502);
  assert.equal(body.error.code, "AI_HORDE_UNEXPECTED_TOOL_CALL");
  assert.equal(JSON.stringify(body).includes("dangerous_tool"), false);
});

test("enforces bounded generation parameters and ignores provider URL/API-key overrides", async () => {
  const fetchImpl = async () => new Response(JSON.stringify(modelCards()), { status: 200 });
  await assert.rejects(
    () => createAiHordeChatCompletion(input({ maxTokens: 15 }), { fetchImpl }),
    /maxTokens/
  );
  await assert.rejects(
    () => createAiHordeChatCompletion(input({ temperature: 2.1 }), { fetchImpl }),
    /temperature/
  );
  await assert.rejects(
    () => createAiHordeChatCompletion(input(), {
      fetchImpl,
      baseUrl: "https://attacker.example/v1"
    }),
    /override is disabled/
  );
  assert.equal(AI_HORDE_COMMUNITY_LIMITS.anonymousKeyOnly, true);
  assert.equal(AI_HORDE_COMMUNITY_LIMITS.maximumKudosEstimate, 1);
  assert.equal(AI_HORDE_COMMUNITY_LIMITS.trustedWorkersOnly, true);
});

test("fails closed when model discovery is unavailable", async () => {
  let postCount = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith("/models")) return new Response("down", { status: 503 });
    postCount += 1;
    return new Response("{}", { status: 200 });
  };
  const response = await createAiHordeChatCompletion(input(), { fetchImpl });
  assert.equal(response.status, 503);
  assert.equal(postCount, 0);
  assert.equal((await response.json()).error.code, "AI_HORDE_MODEL_DISCOVERY_FAILED");
});
