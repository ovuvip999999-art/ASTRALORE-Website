# ASTRA Neural Core — private inference endpoint

## Purpose

ASTRA owns the model-routing contract. Android project planning and source generation can use a private, OpenAI-compatible chat-completions server instead of consuming Cloudflare Workers AI's daily free allocation.

This is a provider adapter, not a trained model or a deployed inference service. It does not make GPU compute free.

## Preview configuration

Only configure these on the **Preview Worker** after a private inference endpoint is actually running:

- Worker variable `ASTRA_LLM_API_URL`: full HTTPS URL ending in `/v1/chat/completions`.
- Worker variable `ASTRA_LLM_MODEL`: model identifier accepted by that server.
- Worker secret `ASTRA_LLM_API_KEY`: bearer token accepted by that server.

The endpoint must be private or protected by a strong token, enforce request limits, and return an OpenAI-compatible JSON response with `choices[0].message.content`. Do not put credentials in the URL or browser code.

When configured, the private endpoint takes precedence for Android project planning and file generation. When it is absent, the existing Workers AI binding remains a temporary fallback. The adapter uses non-streaming requests for these bounded generation stages.

## Zero-spend constraint

A private endpoint still needs compute. A local CPU laptop is not a dependable host for large coding models, and free GPU notebooks are ephemeral and unsuitable as an always-on production service. Do not deploy a paid GPU host, enable billing, or configure production as part of this work.

## Current implementation boundary

- Provider-neutral request adapter and tests are included.
- Android planning and source-generation stages use the adapter.
- The private model server is not yet deployed or configured.
- Chat streaming, memory extraction, tool planning, and other direct Workers AI call sites still need migration before ASTRA is independent of Workers AI end-to-end.
- Production is unchanged. No endpoint, model, or secret has been configured.
