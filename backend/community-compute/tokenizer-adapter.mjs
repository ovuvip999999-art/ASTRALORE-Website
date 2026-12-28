const MODEL_REVISION_PATTERN = /^sha256:[a-f0-9]{64}$/;

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Create a fail-closed tokenizer adapter from a backend-owned registry.
 *
 * Each registry entry is keyed by exact model ID and immutable model revision.
 * Its tokenizer must be loaded from a trusted, pinned artifact and expose
 * encode(text). No heuristic fallback is permitted.
 */
export function createExactRevisionTokenizerAdapter(registry) {
  if (!isRecord(registry) || Object.keys(registry).length === 0) {
    throw new TypeError("A trusted exact-revision tokenizer registry is required.");
  }

  const entries = new Map();
  for (const [key, entry] of Object.entries(registry)) {
    if (!isRecord(entry) || typeof entry.modelId !== "string" ||
        !entry.modelId.trim() || entry.modelId.length > 160 ||
        typeof entry.modelRevision !== "string" ||
        !MODEL_REVISION_PATTERN.test(entry.modelRevision) ||
        typeof entry.tokenizerRevision !== "string" ||
        !/^sha256:[a-f0-9]{64}$/.test(entry.tokenizerRevision) ||
        !entry.tokenizer || typeof entry.tokenizer.encode !== "function") {
      throw new TypeError("Tokenizer registry entry is invalid: " + key);
    }
    const expectedKey = entry.modelId + "@" + entry.modelRevision;
    if (key !== expectedKey || entries.has(expectedKey)) {
      throw new TypeError("Tokenizer registry key must exactly match model ID and revision.");
    }
    entries.set(expectedKey, Object.freeze({
      modelId: entry.modelId,
      modelRevision: entry.modelRevision,
      tokenizerRevision: entry.tokenizerRevision,
      tokenizer: entry.tokenizer
    }));
  }

  return async function countTokens(text, modelId, modelRevision) {
    if (typeof text !== "string" || text.length === 0 || text.length > 4096 ||
        typeof modelId !== "string" || typeof modelRevision !== "string") {
      throw new TypeError("Tokenizer input is invalid.");
    }
    const entry = entries.get(modelId + "@" + modelRevision);
    if (!entry) throw new Error("NADI_EXACT_MODEL_TOKENIZER_NOT_REGISTERED");
    const encoded = await entry.tokenizer.encode(text);
    if ((!Array.isArray(encoded) && !ArrayBuffer.isView(encoded)) ||
        !Number.isSafeInteger(encoded.length) || encoded.length < 1 ||
        encoded.length > 256) {
      throw new Error("NADI_TOKENIZER_OUTPUT_INVALID");
    }
    return encoded.length;
  };
}
