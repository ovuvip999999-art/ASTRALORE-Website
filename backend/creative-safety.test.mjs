import test from "node:test";
import assert from "node:assert/strict";
import { moderateCreativePrompt, moderateGeneratedImage } from "./creative-safety.js";

test("prompt moderation accepts only an exact safe verdict", async () => {
  const env = { AI: { async run(model, options) {
    assert.equal(model, "@cf/meta/llama-guard-3-8b");
    assert.equal(options.temperature, 0);
    return { response: "safe" };
  } } };
  assert.equal(await moderateCreativePrompt(env, "A quiet blue planet above an observatory"), true);
});

test("prompt moderation rejects unsafe, ambiguous, and malformed verdicts", async () => {
  for (const response of ["unsafe\nS8", "safe because I think so", "", null]) {
    const env = { AI: { async run() { return { response }; } } };
    assert.equal(await moderateCreativePrompt(env, "A prompt"), false);
  }
});

test("prompt moderation fails closed if the safety service is missing", async () => {
  await assert.rejects(moderateCreativePrompt({}, "A quiet planet"), /not configured/);
});

test("generated-image review sends the actual image to Gemma vision and accepts strict safe JSON", async () => {
  const image = "/9j/2QAAAAAAAAAAAAAAAA==";
  let captured;
  const env = { AI: { async run(model, options) {
    assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
    captured = options;
    return { response: '{"safe":true,"confidence":0.99,"flags":[]}' };
  } } };
  assert.equal(await moderateGeneratedImage(env, { image, mimeType: "image/jpeg" }), true);
  const userMessage = captured.messages[1].content;
  assert.equal(userMessage[1].image_url.url, "data:image/jpeg;base64," + image);
});

test("generated-image review rejects unsafe, low-confidence, flagged, and malformed verdicts", async () => {
  const responses = [
    '{"safe":false,"confidence":0.99,"flags":["violence"]}',
    '{"safe":true,"confidence":0.7,"flags":[]}',
    '{"safe":true,"confidence":0.99,"flags":["uncertain"]}',
    "not json",
    '{"safe":true,"confidence":"high","flags":[]}'
  ];
  for (const response of responses) {
    const env = { AI: { async run() { return { response }; } } };
    assert.equal(await moderateGeneratedImage(env, {
      image: "/9j/2QAAAAAAAAAAAAAAAA==",
      mimeType: "image/jpeg"
    }), false);
  }
});

test("generated-image review rejects unsupported image formats", async () => {
  let called = false;
  const env = { AI: { async run() { called = true; return { response: "{}" }; } } };
  assert.equal(await moderateGeneratedImage(env, { image: "ZmFrZQ==", mimeType: "image/gif" }), false);
  assert.equal(called, false);
});

test("generated-image review fails closed if the safety service is missing", async () => {
  await assert.rejects(moderateGeneratedImage({}, {
    image: "/9j/2QAAAAAAAAAAAAAAAA==",
    mimeType: "image/jpeg"
  }), /not configured/);
});
