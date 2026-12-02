# ASTRA Creative Studio — Provider Architecture & Safety

## Current status — 2 December 2026

**Image and video generation remain paused.** Image Studio and natural-language chat now submit image jobs through ASTRA's authenticated private GPU queue. The Worker checks owner access, prompt moderation, model-catalog capability, quota and all queue-readiness gates before accepting a job. The preview generation flag remains false.

The Cloudflare FLUX image-generation adapter has been removed. There is no Cloudflare image-generation fallback. Cloudflare Workers AI remains part of ASTRA's assistant/classification infrastructure; it is not ASTRA's image model.

The actual inference worker is not online: no GPU is currently registered and owner-enabled, no worker has enrolled or sent a heartbeat, the Docker/GPU sandbox compatibility is unverified, and no live moderation classifier is configured. The queue must remain fail-closed until those conditions are resolved.

## Current image architecture

1. The browser submits a prompt only to the authenticated ASTRA Worker.
2. The Worker verifies the signed-in owner, checks the prompt, validates the exact enabled model and supported dimensions, and reserves the account's image allowance.
3. The Worker creates an idempotent job through the private queue proxy. The browser cannot create jobs directly.
4. A separately supervised, registered GPU worker claims one job under a lease and GPU reservation.
5. The worker runs the pinned self-hosted model inside ASTRA's isolated Docker runtime, validates the media bytes, moderates the generated output, and uploads it to private owner-scoped storage.
6. ASTRA polls the job and retrieves a short-lived signed asset URL after successful completion.

There is no synchronous external image-provider path or automatic provider fallback. Video remains disabled.

## Provider research snapshot — 28 November 2026

The provider boundary is intentionally not tied to one vendor, but current free API options are limited:

- Cloudflare Workers AI documents 10,000 Neurons/day at no charge. Its pricing documentation says usage beyond that allowance requires the Workers Paid plan; the account plan and account-wide consumption still need verification before ASTRA can rely on it as a no-charge route. [Official pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/).
- Hugging Face's current pricing documentation lists no monthly Inference Provider credits for Free accounts. [Official pricing](https://huggingface.co/docs/inference-providers/main/pricing).
- Google's current Gemini image-generation model pricing lists no free API tier for those image models. [Official pricing](https://ai.google.dev/gemini-api/docs/pricing).
- Wan is an open model, but self-hosting is not equivalent to free hosted inference. The Wan2.1 project reports about 8.19 GB VRAM for its 1.3B text-to-video model. [Official model repository](https://github.com/Wan-Video/Wan2.1).

**Historical decision (28 November 2026; superseded on 2 December):** Cloudflare was considered as an optional image adapter. That adapter has since been removed. ASTRA image generation now targets the self-hosted private queue only.

### Account-usage API finding — 29 November 2026

- Cloudflare's Billable Usage API can report account-wide usage and cost across usage-based products, including Workers AI. However, Cloudflare states that these usage/cost rows are updated daily while it works toward more real-time data: [Billable Usage API announcement](https://blog.cloudflare.com/billable-usage-api).
- Daily-lagged billing data is useful for retrospective monitoring and reconciliation, not for a safe pre-inference reservation or a real-time hard stop. It cannot guarantee that a request will remain within the shared daily free allocation.
- Cloudflare's Workers AI pricing page confirms the 10,000-Neuron daily shared free allocation and that Workers Paid usage above it is billed. The Workers Free plan instead stops further inference after the allowance is exceeded: [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/).
- Decision: do not wire the Billable Usage API into the request path or treat it as an atomic budget. Keep the creative-generation guard active. Any later account monitoring must be read-only, least-privilege, and kept separate from the generation authorization decision.

## Why generation is still blocked

A provider adapter is not a spending-control system. We do not yet have a reliable shared budget that measures and reserves the real cost across all ASTRA image and video requests. Cloudflare's free Workers AI allowance is shared with other account AI traffic, and the current video model has a per-second price.

A per-user generation counter is not proof that provider usage is free. Do not enable any provider until its current free tier, rate limits, billing behavior, and usage measurement are verified.

## Required work before activation

1. Verify the pinned self-hosted image model snapshot and immutable revision with the read-only artifact/runtime preflight; do not redownload weights.
2. Obtain appropriate adult owner review of the model licence and data-handling terms before any real inference.
3. Verify the approved GPU inventory/profile, Docker/NVIDIA sandbox compatibility, worker enrollment, heartbeat and measured resource limits.
4. Configure and independently evaluate a real prompt-and-image moderation service; mocks and transport checks are not sufficient.
5. Verify private owner-scoped asset storage, media-byte validation, short-lived signed retrieval and the full queue/worker completion path.
6. Run live end-to-end and failure-injection tests while generation remains paused; only consider preview activation after every gate is proven.
7. Keep video disabled until a separate model, runtime, moderation path and resource budget are approved.

## Safeguards

- `ASTRA_CREATIVE_ENABLED` and `ASTRA_VIDEO_ENABLED` remain `false`.
- The Worker-level creative guard remains active even if feature flags are changed accidentally.
- No owner or premium unlimited bypass is approved.
- Do not apply migrations `0008_astra_creative_owner_budget.sql` or `0009_astra_free_and_premium_plans.sql`; they belong to the superseded paid/quota design.
- No billing changes, provider credentials, migrations, or production deployment are part of this work.

## Deployment

Repository changes only. Keep PR #20 open, draft, and unmerged. Production remains untouched.

## Self-hosted provider transport hardening — 29 November 2026

- The self-hosted provider HTTP client now rejects redirects (`redirect: "error"`) and applies a 15-second request timeout via `AbortSignal.timeout(15000)`.
- This prevents a configured model endpoint from silently redirecting the credential-bearing request and bounds how long a future provider call can remain pending.
- Regression tests assert redirect rejection and bounded-signal use for the self-hosted adapter.
- This is defense-in-depth only. It does not approve a provider, establish that self-hosted compute is free, supply a moderation service, or authorize generation. The Worker-level creative hard stop remains mandatory.

## Self-hosted model-server response hardening — 29 November 2026

- Self-hosted model-server responses must declare JSON content type and are read through a bounded stream capped at 20 MiB before JSON parsing.
- Invalid/oversized content lengths, oversized streamed bodies, empty bodies, non-JSON content, malformed JSON, and non-object JSON responses fail closed.
- Regression coverage also verifies configured HTTPS endpoints reject embedded credentials, unsupported schemes, and malformed URLs; video output URLs reject embedded credentials; and provider error responses do not expose response bodies or configured bearer tokens.
- This protects the Worker boundary from unbounded or malformed upstream responses. It does not establish provider trust, model safety, or a no-cost compute guarantee. The creative generation hard stop remains in place.


### Streaming response-cap regression coverage

- Regression tests now cover both malformed Content-Length headers and streamed responses that exceed the 20 MiB cap even when Content-Length is absent.
- The adapter cancels an oversized response stream and fails closed before JSON parsing or media validation.
- These tests exercise the transport boundary only; they do not enable or approve a model provider.


## Paid video path removed — 29 November 2026

- Removed the Cloudflare Workers AI adapter's call to `xai/grok-imagine-video`, which is metered and was estimated at USD $0.25 per second. The adapter now fails closed without invoking `env.AI.run`.
- Added a regression test proving the paid video model is never called through that adapter.
- This is defense in depth only. The Worker-level hard stop remains authoritative; no zero-cost video model, shared budget guarantee, moderation classifier, or live inference has been approved.


## Zero-cost boundary review — 29 November 2026

- Cloudflare documents 10,000 Workers AI neurons/day at no charge on Workers Free; requests beyond that fail with account-limit error 3036. Workers Paid charges USD $0.011 per 1,000 neurons above the same free allocation. Therefore a repository-level per-user quota cannot prove no cost without confirming the actual account plan.
- Cloudflare's newer Workers spending limit excludes Workers AI charges. AI Gateway spend limits can block requests, but are eventually consistent and use positive dollar budgets; they are not a strict zero-dollar guarantee. They cannot be treated as a verified no-cost guard.
- No account plan, billing setting, or gateway spend policy can be inspected from this repository. Do not infer that the project account is on Workers Free. Keep the Worker-level generation hard stop until the account's no-paid-overage state and all shared AI usage are independently verified.
- Official references reviewed: [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [Workers AI errors](https://developers.cloudflare.com/workers-ai/platform/errors/), [Workers spending limits](https://developers.cloudflare.com/workers/platform/limits/), and [AI Gateway spend limits](https://developers.cloudflare.com/ai-gateway/features/spend-limits/).
