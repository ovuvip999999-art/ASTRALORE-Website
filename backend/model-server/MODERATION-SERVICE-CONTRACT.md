# ASTRA moderation service integration contract

Status: interface specification only. No classifier or moderation service is installed.

## Purpose

ASTRA's worker uses `moderation_http.HTTPSModerationProvider` to call a separately operated moderation service. The transport client is not itself a classifier. The service must classify both user prompts and generated image/video output. The worker remains fail-closed until the service is reachable, reports all required capabilities, and returns valid decisions.

## Required deployment configuration

- `ASTRA_MODERATION_URL`: clean HTTPS origin, no path/query/fragment.
- `ASTRA_MODERATION_TOKEN`: bearer token with at least 32 printable ASCII characters.
- Optional `ASTRA_MODERATION_TIMEOUT_SECONDS`: 1–60 seconds; default 15.

Never commit the token, put it in browser code, or log request bodies or generated media.

## Readiness

`GET /health/ready`

Authorization: `Bearer <token>`

Expected JSON object (no extra or missing keys):

```json
{
  "status": "ready",
  "model_version": "moderation-model-version",
  "capabilities": ["prompt", "image", "video"]
}
```

The service must report ready only after all three capabilities are loaded and usable. A service that only checks process liveness must not report ready.

## Prompt moderation

`POST /v1/moderate/prompt`

```json
{
  "prompt": "the exact prompt to classify",
  "modality": "image"
}
```

Modality is `image` or `video`.

## Generated-output moderation

`POST /v1/moderate/output`

```json
{
  "modality": "image",
  "filename": "output.png",
  "size_bytes": 12345,
  "sha256": "hexadecimal-sha256-of-decoded-media",
  "content_base64": "base64-encoded-generated-media"
}
```

The same route accepts `video` modality and video media. The service must decode and inspect the actual media bytes, not trust the filename, hash, prompt, or client-supplied metadata. For video, it must inspect the video content sufficiently to detect policy violations across the clip, not merely inspect the prompt.

## Decision response

Prompt and image-output responses use exactly this JSON shape:

```json
{
  "action": "allow",
  "category": "benign",
  "confidence": 0.99
}
```

The worker only accepts `action=allow`, category `benign` or `none`, and confidence at least 0.90. All other decisions are rejected for review. The service must return a valid decision for every request; uncertain, malformed, unsupported, or failed classifications must never be converted to allow.

Video-output responses have one additional required boolean field, `truncated`, alongside the three decision fields. The service must set `truncated=false` only after it has successfully inspected the complete clip according to its documented scan policy. A missing, non-boolean, or `true` value is rejected; it is never treated as an allow. This flag is an explicit completeness assertion, not proof of classifier quality.

## Operational and safety requirements

- Use authenticated HTTPS; do not redirect requests.
- Do not retain prompts or generated media longer than required by the service's documented privacy policy.
- Do not expose the moderation endpoint or bearer token to the browser.
- Apply request size limits, rate limits, timeouts, and bounded concurrency.
- Treat provider timeouts, HTTP failures, invalid JSON, missing capabilities, and unknown decisions as unavailable/review-required.
- For video output, require an explicit boolean `truncated=false`; incomplete or uncertain scans must be rejected.
- Do not use a fake provider or unit-test mock as production moderation.
- Keep ASTRA generation disabled until the service has been independently tested on both prompt and output paths for image and video, including failure/timeout cases.
- A green CI run validates ASTRA's client contract and fail-closed behavior only; it does not validate classifier quality or real service availability.

## Current state

The HTTPS transport and fail-closed worker integration are implemented and covered by unit tests. No actual classifier, moderation endpoint, moderation credentials, or live readiness check is configured. No generation is enabled.
