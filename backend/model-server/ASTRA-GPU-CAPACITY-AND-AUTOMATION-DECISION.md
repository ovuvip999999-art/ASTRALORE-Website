# ASTRA GPU Capacity and Automatic Generation Decision

Decision date: 30 November 2026
Repository: `ovuvip999999-art/ASTRALORE-Website`
Branch: `feature/astra-creative-skills`

## Decision

ASTRA will use an authenticated, durable job queue in front of independently supervised GPU workers. The browser and Cloudflare Worker must never depend on a notebook session or wait synchronously for model inference.

Google Colab free T4 sessions are **experiment environments only**. They are not ASTRA's production worker, are not guaranteed to be available, and must not be kept alive, reconnected, or exposed as a permanent inference service through notebook automation. When a Colab session ends or reaches a usage limit, ASTRA cannot assume another T4 will be allocated.

Until an approved, persistent GPU worker exists, ASTRA must report that image generation is unavailable or queued without a worker. It must not claim that generation has started, silently switch providers, or return a placeholder as a generated image.

## Target request lifecycle

1. The user writes a normal message in ASTRA chat.
2. ASTRA's intent layer determines whether the request is a normal answer or a creative-generation request. It must not infer permission to incur a cost.
3. For generation, the authenticated Worker validates the request, checks prompt safety and account quota, then submits an idempotent job to the durable queue.
4. The chat receives a job ID and a truthful status such as `queued`, `waiting_for_capacity`, or `running`.
5. A registered worker with a verified model revision, healthy GPU, valid lease, and ready moderation service claims one job.
6. The worker generates in an isolated runtime, validates the actual media bytes, moderates the output, uploads it to private owner-scoped storage, and completes the job.
7. ASTRA polls or receives status updates and renders the short-lived authorized asset URL inline in the conversation.
8. If capacity is absent, the job remains queued only within configured expiry/admission limits. On expiry or terminal failure, ASTRA explains the outcome and permits a safe retry.

## Capacity policy

### Current zero-budget mode

- Keep generation feature flags disabled until every activation gate below has been independently verified.
- Keep the successful SD3.5 T4 experiment as a reproducible, local-only experiment. A notebook restart may require reacquiring the pinned weights; the backed-up first image and metadata do not contain those weights.
- Use Colab only for manually initiated, bounded experiments. Do not use notebook auto-clicking, keep-alive tricks, hidden tunnels, or background reconnect loops.
- Do not submit a job to a worker that is not actually online and healthy.
- Do not promise immediate generation. A queued job may wait, expire, or fail if no worker becomes available.
- Do not repeatedly download the 16 GB model just to check whether a T4 is available.

### Future automatic mode

When an authorized persistent GPU host is available, register it as a worker pool behind the existing queue. The worker manager may start, stop, or scale that pool only through the host's supported management API and only within an explicit owner-approved resource budget. The manager must not create paid resources, change billing, or exceed a hard spending ceiling without explicit owner authorization.

The queue and chat contract must remain independent of the GPU vendor. A future worker may use a dedicated GPU host, an owner-operated machine with suitable hardware, or another approved provider, provided it meets the security and capacity requirements below.

## Required activation gates

All must be true before enabling creative generation:

- **Durable queue:** authenticated ownership, idempotency, atomic claims, leases, heartbeats, cancellation, bounded retries, expiry, admission limits, and concurrency caps are live and tested.
- **Persistent worker:** supervised process/container, authenticated queue client, exact model ID and immutable revision, verified artifact manifest, isolated execution, measured GPU/VRAM preflight, and hard CPU/RAM/VRAM/time/output limits.
- **Moderation:** real service (not a mock or transport stub) that independently evaluates prompts and generated image/video bytes; startup readiness must fail closed.
- **Private media:** actual file/container validation, private owner-scoped storage, hash verification, short-lived signed retrieval, retention and deletion controls.
- **Worker bridge:** private Worker-to-queue connection, secret rotation, authorization, rate limits, and safe error handling.
- **Chat UX:** inline job status, progress that reflects real worker state, cancellation, retry, and generated asset rendering. No separate image/video buttons are required.
- **End-to-end verification:** live tests from signed-in chat through queue, GPU worker, moderation, private storage, signed retrieval, and inline rendering; failure-injection tests for worker loss, lease expiry, moderation outage, invalid media, queue saturation, and storage failure.
- **Owner approval:** model terms, data handling, retention, and any infrastructure spending explicitly reviewed and approved.

A model ID in configuration, a healthy API response, a mocked test, or a successful one-off Colab image is not sufficient evidence that these gates are satisfied.

## Status in this repository at decision time

Foundations already present include the Worker generation fail-closed checks, authenticated queue proxy, durable queue migration/source and queue adapter, worker lease lifecycle, sandboxed worker runner, model registry, media-byte validation, private Supabase asset-store adapter, and HTTPS moderation transport contract.

These are code foundations, not proof of a live service. The database migration has not been applied; the queue, moderation endpoint, private storage configuration, GPU worker, and Worker secrets are not confirmed as deployed/configured. The moderation HTTP client is only a transport adapter, not a classifier. The private model-server image/video routes intentionally return HTTP 503. The current CI suite includes mocked and ephemeral-database tests, not a live GPU generation test.

## Operating rules

- Never turn on `ASTRA_CREATIVE_ENABLED`, `ASTRA_QUEUE_API_ENABLED`, `ASTRA_PUBLIC_QUEUE_API_ENABLED`, or any generation approval flag to make the interface look functional.
- Never weaken prompt/output moderation, authentication, queue ownership, media validation, private storage, or resource limits to get a demo working.
- Never put service-role keys, model-server tokens, moderation tokens, or signed asset URLs in frontend code, commits, or logs.
- Never deploy, apply migrations, provision paid infrastructure, or change billing without explicit owner authorization.
- Keep the PR unmerged and production untouched until the owner reviews the finished implementation and its test evidence.

## Next engineering order

1. Re-verify the branch head and CI.
2. Audit the existing queue, Worker proxy, frontend job-status flow, and migration against this decision; fix contract mismatches without enabling generation.
3. Add a deterministic worker-capacity/readiness contract so the queue can distinguish `no_worker`, `worker_ready`, `model_unavailable`, and `moderation_unavailable` without exposing secrets.
4. Complete and test the chat-side asynchronous job lifecycle and truthful waiting/offline states.
5. Add integration tests for worker registration/heartbeat/loss and queue behavior with no worker available.
6. Only after owner-approved persistent compute and real moderation/storage are available, perform a controlled live end-to-end test.

## User-facing promise

ASTRA should be honest before it is impressive: it can accept and safely queue a request, but it must never tell the user an image is generating unless a healthy worker has actually claimed that job. Automatic generation means automatic scheduling against real available capacity—not pretending a free notebook GPU is permanently attached.
