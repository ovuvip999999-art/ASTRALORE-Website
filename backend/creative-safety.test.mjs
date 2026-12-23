import test from "node:test";
import assert from "node:assert/strict";
import { moderateCreativePrompt, moderateGeneratedImage } from "./creative-safety.js";

function envWithVerdict(verdict) {
  return {
    ASTRA_NOVA_API_URL: "https://nova.example/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "test-key",
    ASTRA_NOVA_MODEL: "test-model"
  };
}
function fetchVerdict(verdict) {
  return async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, "test-model");
    assert.equal(body.temperature, 0);
    return new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: verdict } }]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

test("prompt moderation uses Nova and accepts only an exact safe verdict", async () => {
  assert.equal(await moderateCreativePrompt(envWithVerdict("safe"), "A quiet blue planet above an observatory", { fetchImpl: fetchVerdict("safe") }), true);
});

test("prompt moderation rejects unsafe, ambiguous, and malformed verdicts", async () => {
  for (const verdict of ["unsafe", "safe because I think so", "", "null"]) {
    assert.equal(await moderateCreativePrompt(envWithVerdict(verdict), "A prompt", { fetchImpl: fetchVerdict(verdict) }), false);
  }
});

test("prompt moderation fails closed if Nova is not configured", async () => {
  await assert.rejects(moderateCreativePrompt({}, "A quiet planet"), /Nova creative prompt safety service is not configured/);
});

test("generated-image review stays disabled until a verified Nova vision safety adapter exists", async () => {
  assert.equal(await moderateGeneratedImage({}, { image: "/9j/2QAAAAAAAAAAAAAAAA==", mimeType: "image/jpeg" }), false);
});

test("generated-image review rejects unsupported formats", async () => {
  assert.equal(await moderateGeneratedImage({}, { image: "ZmFrZQ==", mimeType: "image/gif" }), false);
});
