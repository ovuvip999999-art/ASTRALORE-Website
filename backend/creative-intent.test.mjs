import test from "node:test";
import assert from "node:assert/strict";
import {
  buildImageQueueAction,
  isImageIntentCandidate,
  parseCreativeIntent
} from "./creative-intent.mjs";

const catalog = [{
  model_id: "astra-sd35-medium",
  enabled: true,
  modalities: ["image"],
  aspect_ratios: ["1:1", "9:16", "16:9"],
  max_width: 1024,
  max_height: 1024,
  max_pixels: 1048576
}];

test("candidate filter catches common natural-language image requests", () => {
  assert.equal(isImageIntentCandidate("Create an image of Saturn"), true);
  assert.equal(isImageIntentCandidate("Draw a blue planet wallpaper"), true);
  assert.equal(isImageIntentCandidate("A cinematic image of Saturn with its rings"), true);
  assert.equal(isImageIntentCandidate("Explain how image generation works"), false);
  assert.equal(isImageIntentCandidate("I like this picture"), false);
  assert.equal(isImageIntentCandidate("I just looked at a picture of Saturn, and those rings are beautiful."), false);
  assert.equal(isImageIntentCandidate("Saturn's rings are absolutely beautiful."), false);
  assert.equal(isImageIntentCandidate("Create an image of Saturn"), true);
  assert.equal(isImageIntentCandidate("Can you draw Saturn?"), true);
  assert.equal(isImageIntentCandidate("I want a picture of Saturn"), true);
});

test("intent parser accepts only the exact structured schema", () => {
  assert.deepEqual(
    parseCreativeIntent('{"intent":"visual_request","aspectRatio":"9:16"}'),
    { intent: "visual_request", aspectRatio: "9:16" }
  );
  assert.deepEqual(
    parseCreativeIntent('{"intent":"normal_conversation","aspectRatio":"1:1"}'),
    { intent: "normal_conversation", aspectRatio: "1:1" }
  );
  assert.equal(parseCreativeIntent('{"intent":"visual_request","aspectRatio":"4:3"}'), null);
  assert.equal(parseCreativeIntent('{"intent":"visual_request","aspectRatio":"1:1","prompt":"override"}'), null);
  assert.deepEqual(
    parseCreativeIntent('{"intent":"ambiguous","aspectRatio":"1:1"}'),
    { intent: "ambiguous", aspectRatio: "1:1" }
  );
  assert.equal(parseCreativeIntent("not json"), null);
});

test("builds a bounded image queue action from trusted server model configuration", () => {
  const action = buildImageQueueAction({
    env: { ASTRA_IMAGE_MODEL_ID: "astra-sd35-medium", ASTRA_MODEL_CATALOG_JSON: JSON.stringify(catalog) },
    prompt: "Create an educational illustration of Saturn",
    aspectRatio: "1:1",
    idempotencyKey: "astra-request-0001"
  });
  assert.equal(action.modelId, "astra-sd35-medium");
  assert.equal(action.width, 512);
  assert.equal(action.height, 512);
  assert.equal(action.costAcknowledged, true);
  assert.equal(action.brief.prompt, "Create an educational illustration of Saturn");
});

test("does not guess a model or silently fall back when catalog capability is missing", () => {
  const env = { ASTRA_IMAGE_MODEL_ID: "missing-model", ASTRA_MODEL_CATALOG_JSON: JSON.stringify(catalog) };
  assert.equal(buildImageQueueAction({
    env, prompt: "Create a planet illustration", aspectRatio: "1:1", idempotencyKey: "astra-request-0001"
  }), null);
  const disabled = [{ ...catalog[0], enabled: false }];
  assert.equal(buildImageQueueAction({
    env: { ASTRA_IMAGE_MODEL_ID: catalog[0].model_id, ASTRA_MODEL_CATALOG_JSON: JSON.stringify(disabled) },
    prompt: "Create a planet illustration", aspectRatio: "1:1", idempotencyKey: "astra-request-0001"
  }), null);
});

test("rejects invalid prompts, idempotency keys, ratios, and oversized dimensions", () => {
  const env = { ASTRA_IMAGE_MODEL_ID: catalog[0].model_id, ASTRA_MODEL_CATALOG_JSON: JSON.stringify(catalog) };
  const base = { env, prompt: "Create a planet illustration", aspectRatio: "1:1", idempotencyKey: "astra-request-0001" };
  assert.equal(buildImageQueueAction({ ...base, prompt: "no" }), null);
  assert.equal(buildImageQueueAction({ ...base, idempotencyKey: "short" }), null);
  assert.equal(buildImageQueueAction({ ...base, aspectRatio: "4:3" }), null);
  const tiny = [{ ...catalog[0], max_width: 256, max_height: 256 }];
  assert.equal(buildImageQueueAction({
    ...base, env: { ASTRA_IMAGE_MODEL_ID: catalog[0].model_id, ASTRA_MODEL_CATALOG_JSON: JSON.stringify(tiny) }
  }), null);
});
