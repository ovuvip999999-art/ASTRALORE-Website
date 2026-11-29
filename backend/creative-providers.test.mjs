import test from "node:test";
import assert from "node:assert/strict";
import { createCreativeProviderRegistry } from "./creative-providers.js";
import worker from "./worker.js";

test("provider registry fails closed when no provider is explicitly selected", () => {
  const registry = createCreativeProviderRegistry({ AI: { run() { throw new Error("must not run"); } } });
  assert.equal(registry.get("image"), null);
  assert.equal(registry.get("video"), null);
});

test("provider registry does not silently fall back for unknown providers", () => {
  const registry = createCreativeProviderRegistry({
    ASTRA_IMAGE_PROVIDER: "unknown-provider",
    ASTRA_VIDEO_PROVIDER: "unknown-provider",
    AI: { run() { throw new Error("must not run"); } }
  });
  assert.equal(registry.get("image"), null);
  assert.equal(registry.get("video"), null);
});

test("Cloudflare image adapter sends the exact multipart prompt and dimensions", async () => {
  const cases = [
    ["1:1", "1024", "1024"],
    ["9:16", "768", "1365"],
    ["16:9", "1365", "768"]
  ];

  for (const [aspectRatio, expectedWidth, expectedHeight] of cases) {
    let calledModel = "";
    let runOptions;
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "cloudflare-workers-ai",
      AI: {
        async run(model, options) {
          calledModel = model;
          runOptions = options;
          return { image: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=" };
        }
      }
    });

    const provider = registry.get("image");
    assert.ok(provider);
    const result = await provider.generateImage({
      prompt: "A calm starry sky",
      aspectRatio
    });

    assert.equal(calledModel, "@cf/black-forest-labs/flux-2-klein-4b");
    assert.ok(runOptions?.multipart?.body);
    assert.ok(runOptions.multipart.contentType.startsWith("multipart/form-data; boundary="));
    const multipartResponse = new Response(runOptions.multipart.body, {
      headers: { "Content-Type": runOptions.multipart.contentType }
    });
    const form = await multipartResponse.formData();
    assert.equal(form.get("prompt"), "A calm starry sky");
    assert.equal(form.get("width"), expectedWidth);
    assert.equal(form.get("height"), expectedHeight);
    assert.equal(result.image, "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=");
    assert.equal(result.provider, "cloudflare-workers-ai");
    assert.equal(result.costBasis, "provider-metered-neurons");
  }
});

test("Cloudflare image adapter rejects malformed, non-PNG, and oversized outputs", async () => {
  for (const image of ["not-base64", "ZmFrZS1pbWFnZQ==", "A".repeat(18000004)]) {
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "cloudflare-workers-ai",
      AI: { async run() { return { image }; } }
    });
    await assert.rejects(
      registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
      /invalid|oversized|not a PNG/i
    );
  }
});

test("Cloudflare image adapter rejects unsupported dimensions and missing bindings", async () => {
  const registry = createCreativeProviderRegistry({
    ASTRA_IMAGE_PROVIDER: "cloudflare-workers-ai",
    AI: { async run() { throw new Error("must not run for invalid dimensions"); } }
  });
  await assert.rejects(
    registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "4:3" }),
    /Unsupported image aspect ratio/
  );

  const unbound = createCreativeProviderRegistry({
    ASTRA_IMAGE_PROVIDER: "cloudflare-workers-ai"
  });
  await assert.rejects(
    unbound.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
    /provider is not configured/
  );
});

test("Cloudflare video adapter reports its metered cost and validates HTTPS output", async () => {
  let calledModel = "";
  const registry = createCreativeProviderRegistry({
    ASTRA_VIDEO_PROVIDER: "cloudflare-workers-ai",
    AI: {
      async run(model) {
        calledModel = model;
        return { result: { video: "https://media.example/video.mp4" } };
      }
    }
  });
  const provider = registry.get("video");
  assert.ok(provider);
  const result = await provider.generateVideo({ prompt: "A comet crossing space", aspectRatio: "16:9" });
  assert.equal(calledModel, "xai/grok-imagine-video");
  assert.equal(result.videoUrl, "https://media.example/video.mp4");
  assert.equal(result.estimatedCostUsd, 0.25);
  assert.equal(result.costBasis, "per-second");
});

test("video adapter rejects non-HTTPS output", async () => {
  const registry = createCreativeProviderRegistry({
    ASTRA_VIDEO_PROVIDER: "cloudflare-workers-ai",
    AI: { async run() { return { video: "http://unsafe.example/video.mp4" }; } }
  });
  await assert.rejects(
    registry.get("video").generateVideo({ prompt: "A comet crossing space", aspectRatio: "16:9" }),
    /valid HTTPS/
  );
});


test("ASTRA self-hosted image adapter sends the provider-independent request contract", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = "";
  let requestBody;
  globalThis.fetch = async (url, init) => {
    requestUrl = String(url);
    requestBody = JSON.parse(init.body);
    assert.equal(init.headers.Authorization, "Bearer test-secret");
    return new Response(JSON.stringify({
      imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=",
      mimeType: "image/png",
      model: "astra-image-dev"
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
      ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    const result = await registry.get("image").generateImage({
      prompt: "A quiet nebula",
      aspectRatio: "16:9"
    });
    assert.equal(requestUrl, "https://models.example/v1/image");
    assert.deepEqual(requestBody, {
      task: "image",
      prompt: "A quiet nebula",
      aspectRatio: "16:9",
      output: "base64"
    });
    assert.equal(result.provider, "astra-self-hosted");
    assert.equal(result.model, "astra-image-dev");
    assert.equal(result.image, "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=");
    assert.equal(result.costBasis, "self-hosted-infrastructure");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted video adapter accepts only HTTPS output", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.headers.Authorization, "Bearer test-secret");
    return new Response(JSON.stringify({
      videoUrl: "https://media.example/clip.mp4",
      model: "astra-video-dev"
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_VIDEO_PROVIDER: "astra-self-hosted",
      ASTRA_VIDEO_MODEL_URL: "https://models.example/v1/video",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    const result = await registry.get("video").generateVideo({
      prompt: "A comet crossing space",
      aspectRatio: "16:9"
    });
    assert.equal(result.videoUrl, "https://media.example/clip.mp4");
    assert.equal(result.provider, "astra-self-hosted");
    assert.equal(result.model, "astra-video-dev");
    assert.equal(result.costBasis, "self-hosted-infrastructure");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted adapter rejects insecure or missing model server configuration", async () => {
  const registry = createCreativeProviderRegistry({
    ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
    ASTRA_IMAGE_MODEL_URL: "http://models.example/v1/image",
    ASTRA_MODEL_SERVER_TOKEN: "test-secret"
  });
  await assert.rejects(
    registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
    /HTTPS URL/
  );

  const missingTokenRegistry = createCreativeProviderRegistry({
    ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
    ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image"
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("fetch must not run without a token");
  };
  try {
    await assert.rejects(
      missingTokenRegistry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
      /not configured/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Worker blocks image and video generation before quota or provider calls", async () => {
  const originalFetch = globalThis.fetch;
  let authRequests = 0;
  let modelCalls = 0;
  globalThis.fetch = async (url) => {
    authRequests += 1;
    assert.equal(String(url), "https://supabase.example/auth/v1/user");
    return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };

  try {
    for (const operation of ["generate-image", "generate-video"]) {
      authRequests = 0;
      modelCalls = 0;
      const request = new Request("https://worker.example/", {
        method: "POST",
        headers: {
          "Origin": "https://astralore-aeb.pages.dev",
          "Authorization": "Bearer test-user-token",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          creativeAction: {
            operation,
            prompt: "A calm cinematic nebula above a distant planet",
            aspectRatio: "16:9"
          },
          costAcknowledged: true
        })
      });
      const response = await worker.fetch(request, {
        SUPABASE_URL: "https://supabase.example",
        SUPABASE_ANON_KEY: "test-anon-key",
        ASTRA_IMAGE_PROVIDER: "cloudflare-workers-ai",
        ASTRA_VIDEO_PROVIDER: "cloudflare-workers-ai",
        ASTRA_CREATIVE_ENABLED: "true",
        ASTRA_VIDEO_ENABLED: "true",
        AI: {
          async run() {
            modelCalls += 1;
            throw new Error("The model provider must not be called.");
          }
        }
      });

      assert.equal(response.status, 503);
      const payload = await response.json();
      assert.match(payload.error, /temporarily paused/);
      assert.match(payload.error, /No creative model request was sent/);
      assert.equal(authRequests, 1);
      assert.equal(modelCalls, 0);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("ASTRA self-hosted image adapter verifies image bytes and declared MIME type", async () => {
  const originalFetch = globalThis.fetch;
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=";
  try {
    for (const [imageBase64, mimeType] of [
      [png, "image/png"],
      ["ZmFrZS1pbWFnZQ==", "image/png"],
      [png, "image/jpeg"],
      [png, "image/gif"],
      ["A".repeat(18000004), "image/png"]
    ]) {
      globalThis.fetch = async () => new Response(JSON.stringify({
        imageBase64, mimeType
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      const registry = createCreativeProviderRegistry({
        ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
        ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
        ASTRA_MODEL_SERVER_TOKEN: "test-secret"
      });
      if (imageBase64 === png && mimeType === "image/png") {
        const result = await registry.get("image").generateImage({
          prompt: "A quiet nebula", aspectRatio: "1:1"
        });
        assert.equal(result.image, png);
      } else {
        await assert.rejects(
          registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
          /invalid|oversized|bytes|unsupported/i
        );
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted requests reject redirects and use a bounded timeout", async () => {
  const originalFetch = globalThis.fetch;
  let requestInit;
  globalThis.fetch = async (_url, init) => {
    requestInit = init;
    return new Response(JSON.stringify({
      imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=",
      mimeType: "image/png"
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
      ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    await registry.get("image").generateImage({
      prompt: "A quiet nebula",
      aspectRatio: "1:1"
    });
    assert.equal(requestInit.redirect, "error");
    assert.ok(requestInit.signal instanceof AbortSignal);
    assert.equal(requestInit.signal.aborted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted adapter fails closed when the endpoint redirects", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.redirect, "error");
    throw new TypeError("redirect mode is error");
  };
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
      ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    await assert.rejects(
      registry.get("image").generateImage({
        prompt: "A quiet nebula",
        aspectRatio: "1:1"
      }),
      /redirect mode is error/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted endpoints reject embedded credentials and malformed URLs", async () => {
  const cases = [
    ["https://user:password@models.example/v1/image", /without embedded credentials/],
    ["ftp://models.example/v1/image", /HTTPS URL/],
    ["not-a-url", /valid HTTPS URL/]
  ];
  for (const [endpoint, expected] of cases) {
    let fetchCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("fetch must not run for an invalid endpoint");
    };
    try {
      const registry = createCreativeProviderRegistry({
        ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
        ASTRA_IMAGE_MODEL_URL: endpoint,
        ASTRA_MODEL_SERVER_TOKEN: "test-secret"
      });
      await assert.rejects(
        registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
        expected
      );
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
});

test("ASTRA self-hosted video adapter rejects credential-bearing HTTPS output URLs", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    videoUrl: "https://user:password@media.example/clip.mp4",
    model: "test-video"
  }), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_VIDEO_PROVIDER: "astra-self-hosted",
      ASTRA_VIDEO_MODEL_URL: "https://models.example/v1/video",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    await assert.rejects(
      registry.get("video").generateVideo({ prompt: "A comet crossing space", aspectRatio: "16:9" }),
      /credential-free HTTPS/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted provider errors do not expose response bodies or credentials", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    "private diagnostic with test-secret and internal endpoint details",
    { status: 502, headers: { "Content-Type": "text/plain" } }
  );
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
      ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    await assert.rejects(
      registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
      error => {
        assert.equal(error.message, "ASTRA's private model server returned HTTP 502.");
        assert.doesNotMatch(error.message, /test-secret|private diagnostic|internal endpoint/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted adapter rejects oversized and non-JSON model responses", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const response of [
      new Response("{}", {
        status: 200,
        headers: { "Content-Type": "application/json", "Content-Length": String(20 * 1024 * 1024 + 1) }
      }),
      new Response("{}", {
        status: 200,
        headers: { "Content-Type": "text/plain" }
      }),
      new Response("not-json", {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    ]) {
      globalThis.fetch = async () => response;
      const registry = createCreativeProviderRegistry({
        ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
        ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
        ASTRA_MODEL_SERVER_TOKEN: "test-secret"
      });
      await assert.rejects(
        registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
        /oversized|content type|invalid JSON/i
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("ASTRA self-hosted adapter rejects malformed Content-Length before reading the body", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": "not-a-number"
    }
  });
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
      ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    await assert.rejects(
      registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
      /oversized or has an invalid length/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ASTRA self-hosted adapter enforces the response cap when Content-Length is absent", async () => {
  const originalFetch = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      // Keep the stream open so the adapter's explicit cancel() is observable.
      controller.enqueue(new Uint8Array(20 * 1024 * 1024 + 1));
    },
    cancel() {
      cancelled = true;
    }
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
  try {
    const registry = createCreativeProviderRegistry({
      ASTRA_IMAGE_PROVIDER: "astra-self-hosted",
      ASTRA_IMAGE_MODEL_URL: "https://models.example/v1/image",
      ASTRA_MODEL_SERVER_TOKEN: "test-secret"
    });
    await assert.rejects(
      registry.get("image").generateImage({ prompt: "A quiet nebula", aspectRatio: "1:1" }),
      /response is oversized/
    );
    assert.equal(cancelled, true, "oversized response stream should be cancelled immediately");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
