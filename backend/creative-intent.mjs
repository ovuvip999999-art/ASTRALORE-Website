const IMAGE_TARGET = /\\b(image|picture|illustration|artwork|drawing|wallpaper|poster|visual|painting|thumbnail)\\b/i;
const IMAGE_ACTION = /\\b(create|generate|draw|make|paint|render|design|illustrate|produce|turn|convert)\\b/i;
const CODE_PROJECT_INTENT = /\\b(?:build|develop|code|program|implement|create|make|generate)\\b[\\s\\S]{0,140}\\b(?:game|platformer|website|web\\s*app|application|app|software|project|calculator|dashboard|tool|html|css|javascript|svg|canvas)\\b/i;
const VALID_RATIOS = new Set(["1:1", "9:16", "16:9"]);

export function isImageIntentCandidate(message) {
  if (typeof message !== "string") return false;
  const value = message.trim();
  if (value.length < 5 || value.length > 800) return false;

  // Code-first creation requests may mention artwork, images, or visuals as
  // features of the requested project. They must reach the project pipeline,
  // never the self-hosted image-generation availability gate.
  if (CODE_PROJECT_INTENT.test(value)) return false;

  const directPrompt = /^\\s*(?:(?:a|an|the)\\s+)?(?:cinematic|realistic|detailed|beautiful|stylized|digital)\\s+(?:image|picture|illustration|artwork|drawing|wallpaper|poster|painting)\\b/i.test(value) ||
    /\\b(?:image|picture|illustration|artwork|wallpaper)\\s+of\\b/i.test(value);
  return IMAGE_TARGET.test(value) && (IMAGE_ACTION.test(value) || directPrompt);
}

export function parseCreativeIntent(raw) {
  if (typeof raw !== "string" || raw.length > 4000) return null;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let value;
  try {
    value = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.join(",") !== "aspectRatio,intent") return null;
  if (!["chat", "generate_image"].includes(value.intent)) return null;
  if (!VALID_RATIOS.has(value.aspectRatio)) return null;
  return { intent: value.intent, aspectRatio: value.aspectRatio };
}

const DIMENSIONS = Object.freeze({
  "1:1": [512, 512],
  "9:16": [576, 1024],
  "16:9": [1024, 576]
});

export function buildImageQueueAction({ env, prompt, aspectRatio, idempotencyKey, source = "astra-chat" }) {
  if (typeof prompt !== "string" || prompt.trim().length < 5 || prompt.trim().length > 1000) {
    return null;
  }
  if (!VALID_RATIOS.has(aspectRatio)) return null;
  if (!["astra-chat", "astra-image-studio"].includes(source)) return null;
  if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
    return null;
  }
  if (typeof env?.ASTRA_IMAGE_MODEL_ID !== "string" || !env.ASTRA_IMAGE_MODEL_ID.trim()) return null;
  if (typeof env?.ASTRA_MODEL_CATALOG_JSON !== "string" || env.ASTRA_MODEL_CATALOG_JSON.length > 64000) return null;

  let catalog;
  try {
    catalog = JSON.parse(env.ASTRA_MODEL_CATALOG_JSON);
  } catch {
    return null;
  }
  if (!Array.isArray(catalog)) return null;
  const model = catalog.find(item => item && item.model_id === env.ASTRA_IMAGE_MODEL_ID.trim());
  if (!model || model.enabled !== true ||
      !Array.isArray(model.modalities) || !model.modalities.includes("image") ||
      !Array.isArray(model.aspect_ratios) || !model.aspect_ratios.includes(aspectRatio)) {
    return null;
  }

  const [width, height] = DIMENSIONS[aspectRatio];
  if (!Number.isInteger(model.max_width) || !Number.isInteger(model.max_height) ||
      !Number.isInteger(model.max_pixels) ||
      width > model.max_width || height > model.max_height || width * height > model.max_pixels) {
    return null;
  }

  return {
    operation: "create",
    modality: "image",
    modelId: model.model_id,
    aspectRatio,
    width,
    height,
    brief: {
      prompt: prompt.trim(),
      modality: "image",
      aspect_ratio: aspectRatio,
      source
    },
    idempotencyKey,
    costAcknowledged: true,
    durationSeconds: null
  };
}
