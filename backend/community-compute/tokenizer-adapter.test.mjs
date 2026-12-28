import test from "node:test";
import assert from "node:assert/strict";
import { createExactRevisionTokenizerAdapter } from "./tokenizer-adapter.mjs";

const MODEL = "example/instruct-model";
const REVISION = "sha256:" + "a".repeat(64);
const TOKENIZER_REVISION = "sha256:" + "b".repeat(64);

test("counts tokens only with the exact registered model revision tokenizer", async () => {
  const countTokens = createExactRevisionTokenizerAdapter({
    [MODEL + "@" + REVISION]: {
      modelId: MODEL,
      modelRevision: REVISION,
      tokenizerRevision: TOKENIZER_REVISION,
      tokenizer: { encode: text => text.split(/\s+/).filter(Boolean).map((_, index) => index) }
    }
  });
  assert.equal(await countTokens("one two three", MODEL, REVISION), 3);
  await assert.rejects(() => countTokens("one two", MODEL, "sha256:" + "c".repeat(64)),
    /TOKENIZER_NOT_REGISTERED/);
});

test("rejects missing, mismatched or malformed tokenizer registry entries", () => {
  assert.throws(() => createExactRevisionTokenizerAdapter({}), /registry is required/);
  assert.throws(() => createExactRevisionTokenizerAdapter({
    wrong: {
      modelId: MODEL,
      modelRevision: REVISION,
      tokenizerRevision: TOKENIZER_REVISION,
      tokenizer: { encode: () => [1] }
    }
  }), /registry key/);
  assert.throws(() => createExactRevisionTokenizerAdapter({
    [MODEL + "@" + REVISION]: {
      modelId: MODEL,
      modelRevision: REVISION,
      tokenizerRevision: "unpinned",
      tokenizer: { encode: () => [1] }
    }
  }), /entry is invalid/);
});

test("rejects invalid tokenizer output and never falls back to estimates", async () => {
  const countTokens = createExactRevisionTokenizerAdapter({
    [MODEL + "@" + REVISION]: {
      modelId: MODEL,
      modelRevision: REVISION,
      tokenizerRevision: TOKENIZER_REVISION,
      tokenizer: { encode: () => "approximate" }
    }
  });
  await assert.rejects(() => countTokens("some output", MODEL, REVISION), /TOKENIZER_OUTPUT_INVALID/);
});
