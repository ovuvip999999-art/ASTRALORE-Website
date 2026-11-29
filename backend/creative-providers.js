/**
 * ASTRA creative provider boundary.
 *
 * Providers are selected independently for image and video. There is no
 * implicit fallback: an unset or unknown provider fails closed.
 *
 * This module is infrastructure only. The Worker-level zero-cost guard must
 * remain in place until provider cost and shared-budget enforcement are proven.
 */

const IMAGE_MODELS = {
  "1:1": [1024, 1024],
  "9:16": [768, 1365],
  "16:9": [1365, 768]
};

function decodePngBase64(value) {
  if (typeof value !== "string" || value.length < 16 || value.length > 18000000 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error("Image provider returned invalid or oversized image data.");
  }
  let bytes;
  try {
    bytes = atob(value);
  } catch {
    throw new Error("Image provider returned invalid image data.");
  }
  if (bytes.length < 8 ||
      bytes.charCodeAt(0) !== 0x89 ||
      bytes.charCodeAt(1) !== 0x50 ||
      bytes.charCodeAt(2) !== 0x4e ||
      bytes.charCodeAt(3) !== 0x47 ||
      bytes.charCodeAt(4) !== 0x0d ||
      bytes.charCodeAt(5) !== 0x0a ||
      bytes.charCodeAt(6) !== 0x1a ||
      bytes.charCodeAt(7) !== 0x0a) {
    throw new Error("Image provider returned data that is not a PNG.");
  }
  return value;
}

function validateImageBase64(value, mimeType) {
  if (typeof value !== "string" || value.length < 16 || value.length > 18000000 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error("Image provider returned invalid or oversized image data.");
  }
  let bytes;
  try {
    bytes = atob(value);
  } catch {
    throw new Error("Image provider returned invalid image data.");
  }
  const byte = index => bytes.charCodeAt(index);
  let valid = false;
  if (mimeType === "image/png") {
    valid = bytes.length >= 8 &&
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => byte(i) === v);
  } else if (mimeType === "image/jpeg") {
    valid = bytes.length >= 3 && byte(0) === 0xff && byte(1) === 0xd8 && byte(2) === 0xff;
  } else if (mimeType === "image/webp") {
    valid = bytes.length >= 12 &&
      bytes.slice(0, 4) === "RIFF" && bytes.slice(8, 12) === "WEBP";
  }
  if (!valid) throw new Error("Image provider returned bytes that do not match the declared image type.");
  return value;
}

function createCloudflareWorkersAiAdapter(env) {
  return {
    id: "cloudflare-workers-ai",
    async generateImage({ prompt, aspectRatio }) {
      if (!env.AI) throw new Error("The selected image provider is not configured.");
      const dimensions = IMAGE_MODELS[aspectRatio];
      if (!dimensions) throw new Error("Unsupported image aspect ratio.");
      const [width, height] = dimensions;
      const form = new FormData();
      form.append("prompt", prompt);
      form.append("width", String(width));
      form.append("height", String(height));
      const serialized = new Response(form);
      const result = await env.AI.run("@cf/black-forest-labs/flux-2-klein-4b", {
        multipart: {
          body: serialized.body,
          contentType: serialized.headers.get("content-type")
        }
      });
      const image = decodePngBase64(result?.image);
      return {
        image,
        mimeType: "image/png",
        provider: this.id,
        model: "@cf/black-forest-labs/flux-2-klein-4b",
        costBasis: "provider-metered-neurons"
      };
    },
    async generateVideo({ prompt, aspectRatio }) {
      if (!env.AI) throw new Error("The selected video provider is not configured.");
      const result = await env.AI.run("xai/grok-imagine-video", {
        prompt,
        aspect_ratio: aspectRatio,
        duration: 5,
        resolution: "480p"
      });
      const videoUrl = typeof result?.result?.video === "string"
        ? result.result.video
        : typeof result?.video === "string" ? result.video : "";
      if (!videoUrl || new URL(videoUrl).protocol !== "https:") {
        throw new Error("Video provider returned no valid HTTPS video URL.");
      }
      return {
        videoUrl,
        durationSeconds: 5,
        resolution: "480p",
        provider: this.id,
        model: "xai/grok-imagine-video",
        estimatedCostUsd: 0.25,
        costBasis: "per-second"
      };
    }
  };
}


function configuredHttpsUrl(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(label + " is not configured.");
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(label + " must be a valid HTTPS URL.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error(label + " must be an HTTPS URL without embedded credentials.");
  }
  return url;
}

function createAstraSelfHostedAdapter(env) {
  async function postJson(endpoint, payload) {
    const token = typeof env.ASTRA_MODEL_SERVER_TOKEN === "string"
      ? env.ASTRA_MODEL_SERVER_TOKEN.trim()
      : "";
    if (!token) throw new Error("ASTRA's private model server is not configured.");
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      throw new Error("ASTRA's private model server returned HTTP " + response.status + ".");
    }
    const contentType = response.headers.get("content-type") || "";
    if (!/^application\\/json(?:\\s*;|$)/i.test(contentType)) {
      throw new Error("ASTRA's private model server returned an unsupported content type.");
    }
    const maxResponseBytes = 20 * 1024 * 1024;
    const contentLength = response.headers.get("content-length");
    if (contentLength !== null && (!/^\\d+$/.test(contentLength) || Number(contentLength) > maxResponseBytes)) {
      throw new Error("ASTRA's private model server response is oversized or has an invalid length.");
    }
    if (!response.body) {
      throw new Error("ASTRA's private model server returned an empty response.");
    }
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxResponseBytes) {
          await reader.cancel();
          throw new Error("ASTRA's private model server response is oversized.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    let result;
    try {
      result = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error("ASTRA's private model server returned invalid JSON.");
    }
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new Error("ASTRA's private model server returned an invalid response.");
    }
    return result;
  }

  return {
    id: "astra-self-hosted",
    async generateImage({ prompt, aspectRatio }) {
      const endpoint = configuredHttpsUrl(env.ASTRA_IMAGE_MODEL_URL, "ASTRA_IMAGE_MODEL_URL");
      const result = await postJson(endpoint, {
        task: "image",
        prompt,
        aspectRatio,
        output: "base64"
      });
      const image = typeof result.imageBase64 === "string" ? result.imageBase64 : "";
      const mimeType = typeof result.mimeType === "string" ? result.mimeType : "image/png";
      if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
        throw new Error("ASTRA's private image model returned an unsupported image type.");
      }
      validateImageBase64(image, mimeType);
      return {
        image,
        mimeType,
        provider: this.id,
        model: typeof result.model === "string" ? result.model.slice(0, 120) : "ASTRA self-hosted image model",
        costBasis: "self-hosted-infrastructure"
      };
    },
    async generateVideo({ prompt, aspectRatio }) {
      const endpoint = configuredHttpsUrl(env.ASTRA_VIDEO_MODEL_URL, "ASTRA_VIDEO_MODEL_URL");
      const result = await postJson(endpoint, {
        task: "video",
        prompt,
        aspectRatio,
        durationSeconds: 5,
        resolution: "480p",
        output: "https-url"
      });
      const videoUrl = typeof result.videoUrl === "string" ? result.videoUrl : "";
      let parsedUrl;
      try {
        parsedUrl = new URL(videoUrl);
      } catch {
        throw new Error("ASTRA's private video model returned an invalid video URL.");
      }
      if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password) {
        throw new Error("ASTRA's private video model must return a credential-free HTTPS video URL.");
      }
      return {
        videoUrl: parsedUrl.toString(),
        durationSeconds: 5,
        resolution: "480p",
        provider: this.id,
        model: typeof result.model === "string" ? result.model.slice(0, 120) : "ASTRA self-hosted video model",
        costBasis: "self-hosted-infrastructure"
      };
    }
  };
}

export function createCreativeProviderRegistry(env) {
  const adapters = {
    "cloudflare-workers-ai": createCloudflareWorkersAiAdapter(env),
    "astra-self-hosted": createAstraSelfHostedAdapter(env)
  };

  return {
    get(kind) {
      if (kind !== "image" && kind !== "video") return null;
      const configuredId = kind === "image"
        ? env.ASTRA_IMAGE_PROVIDER
        : env.ASTRA_VIDEO_PROVIDER;
      if (typeof configuredId !== "string" || !configuredId.trim()) return null;
      return adapters[configuredId.trim()] || null;
    }
  };
}
