# ASTRA V2 Build Checkpoint

Last updated: 2026-11-28
Repository: `ovuvip999999-art/ASTRALORE-Website`
Working PR: [#20 — ASTRA V2](https://github.com/ovuvip999999-art/ASTRALORE-Website/pull/20)
Branch: `feature/astra-creative-skills`
Base: `feature/astra-cloud-memory`

## Current verified repository state

- PR #20 is open, draft, and unmerged. Keep it that way unless the owner explicitly decides otherwise.
- PR #19 and production must remain untouched.
- Image/video generation remains paused by the Worker and private-queue readiness gates. Image Studio and natural-language chat now route image requests through the authenticated private GPU queue; no generation flag is enabled.
- The private FastAPI model server, durable queue, supervised sandbox worker, SD3.5/Wan adapters, media validation, and private asset-storage code exist. There is no registered/approved live GPU worker or live moderation classifier.
- The SD3.5 snapshot is documented in the Google Drive emergency backup runbook; its current files and runtime must pass a fresh read-only preflight before any experiment. No model download or inference was performed during this recovery.
- Self-hosted provider adapter and request/response contract exist.
- Blind quality evaluator, initial 12-prompt benchmark pack, and unit tests exist.
- Deterministic Creative Brief Compiler exists at `backend/model-server/creative_brief.py`.
- Authenticated endpoint exists at `POST /v1/brief/compile`.
- Compiler preserves the original prompt, validates structured fields and bounds, and creates a deterministic SHA-256 brief fingerprint.
- The compiler is not an LLM and does not interpret arbitrary natural language into scene semantics. It only normalizes and assembles fields the caller explicitly supplies.
- Model-server CI compiles and runs API, compiler, and quality-evaluator tests.

## Latest compiler commits

- `40ab7ead79d59a0f35b3beae0429442ff5472010` — compiler module
- `a9fdd350b5aec91a16176085926c9e81e7e3726c` — compiler tests
- `7e70a666ac706cebef1a07f9306e5ca13c79fba0` — authenticated API route
- `e1e10d1d63c121091c60fb686171007ef01dc4cc` — API tests
- `fdc853c6a8c2fc27dc85285a8dac23cda71b6f60` — CI coverage
- `63cff95efc6b7e77503e1432040c94b806528545` — README
- `a41f29d52bf9b16778ea1fa8cd3787360fd79e0b` — malformed enum type validation
- `24d6d911d049381244594b8ea5fb743d421e7a47` — malformed enum tests

## Safety and authorization boundaries

Do not:
- Deploy a Worker or production Pages site.
- Merge PR #20 or close PR #19.
- Apply Supabase migrations 0008/0009.
- Configure paid GPU hosting, billing, payment, or paid inference.
- Download large model weights or start expensive GPU jobs.
- Add secrets to source code or frontend.
- Remove the generation fail-closed guard.

Self-hosting removes a third-party inference API dependency; it does not remove GPU, electricity, storage, network, or maintenance costs. No zero-cost hosting assumption is permitted.

## Next development sequence — updated 2 December 2026

1. Complete CI for the restored private-queue route and Image Studio integration.
2. Verify the queue schema/model-catalog contract against the currently applied Supabase migrations and exact deployed Worker environment, without enabling generation.
3. Verify the existing SD3.5 Drive snapshot with the documented read-only runtime/artifact preflight. Do not redownload weights or start inference if any check fails.
4. Resolve adult owner licence review, real prompt/output moderation service, private asset storage configuration, approved GPU inventory/profile, and Docker/NVIDIA sandbox compatibility.
5. Only after those prerequisites are independently satisfied, perform an isolated, owner-approved model runtime test; keep the website generation flags disabled during that experiment.
6. Complete a live private queue → worker → output moderation → private storage → signed URL test before considering any preview activation.
7. Preserve the 10-image/day source migration in `0028_astra_ten_daily_image_allowance.sql`; apply it only through the reviewed Supabase migration workflow. It does not enable generation.
8. Keep video paused until a separately approved model/runtime, moderation path, and resource budget are proven.

## Wan short-clip inference path — 29 November 2026

- Wan adapter now derives frame count from a bounded 1–5 second request at 16 fps, respecting Wan's `(num_frames - 1) % 4 == 0` constraint.
- The normal 5-second request remains 81 frames; a 1-second smoke request uses 17 frames to reduce first-run compute pressure.
- This is only a bounded adapter capability and mocked unit-test coverage. It is not evidence of real model loading, GPU inference, or a valid MP4.
- The public job API accepts longer video durations, but this specific Wan adapter deliberately rejects durations above 5 seconds; route/model capability metadata must keep this mismatch from being exposed as a supported public capability.
- Model weights remain unacquired pending adult owner license review. Generation remains fail-closed and no production services were changed.

## Verified short-clip CI and first-inference runbook — 29 November 2026

- Wan adapter commit `b83266b634f16b509f3a65ee68f4c46599d062ca`: syntax and model-server CI passed in run `46179182043`.
- Wan adapter regression-test commit `84b9ce2c573e437fc86285bf7335a407ac6d1b07`: syntax and model-server CI passed in run `46179185025`.
- Added `WAN-FIRST-INFERENCE-RUNBOOK.md` (commit `47ce47173bde6a1a25ae61fb8879fab6d05ae66e`) with explicit owner/licence, Docker/NVIDIA, FP16, GPU preflight, checksum, moderation, and stop-condition gates.
- The runbook makes clear that the earlier Colab T4 CUDA smoke test does not prove Docker GPU passthrough or full Wan inference.
- No model files were downloaded, no Docker image was built, no real model load/inference occurred, and no MP4 exists.

## Handover instruction

When resuming, fetch PR #20 and this checkpoint first, inspect the latest CI status and current branch head, then continue from the first unfinished item above. Do not assume this document's listed head is still current; verify GitHub before editing.

## Additional completed milestone — explicit model registry

- Added `model_registry.py` with strict catalog validation and deterministic capability checks.
- Added authenticated `POST /v1/models/route`; caller must name an exact catalog model.
- Enforces modality, aspect ratio, dimensions, pixel ceiling, enabled state, and explicit model ID.
- Unknown/disabled/incompatible models fail closed. No silent fallback exists.
- Catalog is server-configured via `ASTRA_MODEL_CATALOG_JSON`; no model entries are enabled or weights installed by default.
- Runtime VRAM still must be measured by the eventual inference worker immediately before execution; catalog metadata alone is not a GPU availability check.
- Added unit tests for catalog validation, malformed types, dimensions, modality, ratio, disabled models, and API behavior.

- CI run #499 (`46137260906`) passed both `syntax` and `model-server` jobs on commit `912a1e5e288cdf8e9ce28cce0abbe8b254baf740`.
- After that green run, API request models were further hardened to reject unknown top-level fields (commit `7dc0e9fed21952c655c85d3f1e84eba1717b9251`); a fresh CI run for the new head must be checked before treating that final hardening as verified.

- CI run #503 (`46137314116`) passed both `syntax` and `model-server` jobs on commit `fd15e06a12e89ce9bd63ab686c08b6434914d588`, including the strict API request-schema hardening.

## Additional completed milestone — generation job lifecycle contract

- Added `job_lifecycle.py`, a storage-neutral state machine for queued/running/succeeded/failed/cancelled jobs.
- Enforces legal transitions, terminal-state immutability, idempotent duplicate transitions, timezone-aware monotonic timestamps, safe machine-readable failure codes, and modality-matched output metadata.
- Output metadata validation includes MIME allowlists, UUID asset IDs, SHA-256, positive dimensions/size, a 512 MiB ceiling, and bounded video duration.
- Added unit tests and CI coverage.
- This is not a persistent queue or worker. Durable production execution still needs transactional job storage, atomic claims, worker leases, retries, cancellation signaling, ownership checks, and concurrency/resource limits.

- CI run #518 (`46137466996`) passed both `syntax` and `model-server` jobs on commit `81f6923592ff033d90f3fc03e03950265c582ca7`; the job lifecycle tests passed.

## Additional completed milestone — real HTTP integration tests

- Added `requirements-dev.txt` with the HTTP test client, keeping test-only dependencies separate from the runtime requirements.
- Added FastAPI TestClient coverage for health output, bearer authentication, brief compilation, invalid schema rejection, explicit model routing, missing catalog behavior, and the deliberately fail-closed image/video generation endpoints.
- CI run #530 (`46137570671`) passed both `syntax` and `model-server` jobs on commit `069356fa025f0ddffdcc80b286ba9c5e1ad42cbb`.
- These tests exercise HTTP routing in CI, but no live GPU inference or deployed Worker-to-model-server end-to-end test has occurred.

## Security and health-reporting hardening

- Health now reports `imageModelConfigured` / `videoModelConfigured`, not "ready"; a configured model ID is not evidence of a working runtime.
- Private model-server bearer secrets shorter than 32 characters fail closed.
- Added tests for weak-secret rejection and updated all test credentials to meet the minimum.
- CI run #545 (`46137702289`) passed both jobs on commit `740a2e5a129c86c8eb6c65e394eb7f63fb14f7d7`.

- Output metadata safety ceiling tightened: maximum 512 MiB, 16,384 pixels per side, 100 megapixels total, and video duration up to 120 seconds. Added regression tests.

- CI run #556 (`46137819590`) passed both `syntax` and `model-server` jobs on commit `e6da0d281efe3ee6409ce685efbf245bb327342d`, including output-dimension safety tests.

## Local Windows testing

- Added `run-tests.ps1` for the user's Windows environment. It creates a local Python virtual environment, installs API/test dependencies, compiles the server modules, and runs all unit and HTTP integration tests.
- It does not download model weights, access a GPU, call paid services, or activate generation.

- CI runs #565 (`46137927013`) and #566 (`46137935611`) passed both `syntax` and `model-server` jobs on the Windows test-runner checkpoint head `f77eb3b71d5619ab4c52943862704280d6d2be28`.
- The PowerShell runner itself is documented but has not yet been executed on the user's Windows machine.

## Previous checkpoint head (verify current branch head on resume)

- Branch head recorded after the Windows test runner and handover updates: `19156beac903f78c1dae45bb7c948ea91e5dc7a8`.
- PR #20 remains open/draft/unmerged. Confirm the current head on GitHub before resuming.

## Durable queue foundation — 28 November 2026

- Added migration `backend/migrations/0010_astra_generation_jobs.sql`. It creates a private owner-scoped job table; this migration is a source file only and has NOT been applied to Supabase.
- Added bounded admission: maximum 2 active jobs per user and 100 active jobs globally, with per-user idempotency keys and request-mismatch rejection.
- Added atomic worker claims using `FOR UPDATE SKIP LOCKED`, bounded batch/lease settings, unique lease tokens, heartbeats, cooperative cancellation, bounded retries/backoff, expired-lease recovery, and terminal-state enforcement.
- Worker RPCs are executable only by `service_role`; end users receive RLS-scoped SELECT and an authenticated owner-checked cancellation RPC.
- Completion validates MIME type, asset UUID, SHA-256, dimensions, byte-size and video duration metadata. This does not inspect actual media bytes; future workers must validate actual files/containers before completion.
- Added `queue_store.py`, a server-side Supabase REST adapter. It verifies user access tokens through Supabase Auth, uses the service-role key only for private worker operations, and uses the user's own access token for RLS-protected reads and cancellation.
- Added mocked HTTP tests, SQL contract tests, and a PostgreSQL 16 integration suite that executes the migration and exercises idempotency, admission limits, leases, retries, completion, RLS, cancellation, and concurrent claims.
- Added PostgreSQL 16 as an ephemeral CI service. CI run #650 passed both jobs and all 88 Python tests, including actual execution of migration 0010 against the ephemeral database. No production database was touched.
- Added `psycopg[binary]` as a development/test dependency only.
- Queue API routes are not yet wired; there is no worker process, model runtime, or media storage. The Worker generation fail-closed guard remains unchanged.
- Migration 0010 has not been applied. Do not apply migrations 0008 or 0009. No deployment, secrets, billing, GPU host, or model weights were configured.

## Authenticated queue API milestone

- Added `queue_api.py` and mounted its router in `app.py`.
- Added `POST /v1/jobs`: requires the private server token plus a valid Supabase user access token; derives `user_id` from the Supabase Auth response, compiles the structured brief, checks the exact enabled model against the server catalog, and enqueues with an idempotency key.
- Added owner-scoped `GET /v1/jobs/{job_id}` and `POST /v1/jobs/{job_id}/cancel`. Reads/cancellation use the caller's Supabase token so RLS and `auth.uid()` enforce ownership.
- Queue API is explicitly disabled unless `ASTRA_QUEUE_API_ENABLED=true`; no browser or Worker integration is active.
- Added API tests for default-off behavior, private-secret enforcement, user session verification, derived owner identity, model/brief validation, status visibility, and cancellation.
- There are no worker claim/completion HTTP routes and no inference worker. The service-role queue operations remain in the private storage adapter only.
- Early PostgreSQL CI runs exposed and helped fix a malformed/duplicated SQL fragment and a lease-recovery test timing assumption. The migration was restored and corrected; CI run #650 is the passing verification checkpoint.

## Latest verified queue checkpoint

- Code head tested by CI run #650: `41522f38c57265afdceff769c22474d9b7b8fff1`.
- CI run #650 passed both `syntax` and `model-server`; the model-server suite ran 88 tests successfully against the ephemeral PostgreSQL 16 service.
- The migration was executed only in the disposable CI database. Supabase production/preview was not touched.
- PR #20 remains open/draft/unmerged. Migration 0010 remains unapplied. Queue API remains disabled by default.

## CI follow-up after checkpoint documentation update

- Latest branch head tested: `2a68f36f5223d888341adf77a6325c75a7216f3b`.
- CI run #653 passed both `syntax` and `model-server` jobs, including the PostgreSQL 16 migration/integration suite and all 88 Python tests.
- PR #20 remains open/draft/unmerged; production and PR #19 remain untouched.

## Actual media-byte validation foundation

- Added `media_validation.py` to inspect actual local image/video files before a future worker marks jobs successful.
- Image inspection uses Pillow to identify, verify, and fully decode PNG/JPEG/WebP bytes.
- Video inspection uses local `ffprobe` with `shell=False`, a restricted `file,pipe` protocol whitelist, timeout, and bounded JSON output; only MP4/WebM are accepted.
- Computes SHA-256 from the actual file and checks file identity, size, and modification time before/after inspection to detect mutation.
- Worker limits: 512 MiB, 16K per side, 40 megapixels, 120-second video duration. The 40 MP cap is stricter than the database's 100 MP metadata ceiling to reduce decode-memory risk.
- Added tests using real Pillow-generated image fixtures and mocked ffprobe success/failure responses. Added Pillow to runtime requirements and included tests in CI/Windows runner.
- This is not yet wired to a worker or private storage. A future worker must run inspection in a restricted process/container, upload validated bytes privately, then complete the job. Generation remains disabled.

## Private generated-media storage milestone

- Added migration `0011_astra_private_generated_assets.sql` to create a private Supabase Storage bucket with public access disabled, a 512 MiB object limit, and PNG/JPEG/WebP/MP4/WebM allowlist. Migration has NOT been applied.
- Added a restrictive Storage RLS policy for `anon` and `authenticated` so even a broader permissive policy cannot grant access to the ASTRA generated-media bucket. The future worker uses only server-side `service_role`.
- Added `asset_store.py`, which streams validated files (no full-file memory buffering) to deterministic owner/job/asset object paths. It exposes no public or signed URL.
- Upload adapter rechecks open-file identity, size and SHA-256 during transfer, disables overwrite, rejects path traversal/symlinks, and never deletes an existing object after an upload conflict.
- Updated migration 0010 completion RPC to require a storage path exactly matching job owner UUID, job UUID, asset UUID and MIME-derived extension. It cannot accept metadata pointing to another user's or another job's object.
- Added unit tests for successful private upload, streaming headers/path, digest mismatch cleanup, conflict safety, invalid IDs, and path traversal.
- Expanded PostgreSQL integration tests to execute both migrations and simulate a broad permissive Storage policy; the restrictive rule must still block the private bucket.
- Added tests to CI and the Windows PowerShell runner. CI verification for this new milestone is pending.
- No Supabase migrations have been applied; no Worker integration, worker process, signed download endpoint, model runtime, or deployment exists. The generation fail-closed guard remains active.

## Next work after private storage

1. Verify CI on the latest head, including the ephemeral PostgreSQL migration and RLS tests.
2. Build a private worker control plane with claim/heartbeat/complete/fail operations protected by a separate worker credential and lease tokens; do not expose worker operations to browsers.
3. Add an isolated worker loop that enforces hard concurrency, time, memory, disk and cancellation limits; keep inference disabled until an approved runtime exists.
4. Add owner-authorized signed asset retrieval through the authenticated API; do not make the bucket public.
5. Add private Worker-to-model-server job submission/status integration only behind the existing fail-closed generation guard and an additional explicit disabled-by-default flag.
6. Review and select model revisions/licenses, then build a small isolated inference adapter and benchmark actual outputs.


## Private worker control plane milestone

- Added `worker_api.py`, mounted in FastAPI separately from the user/Worker job API.
- Internal routes: claim bounded batch, heartbeat lease/cancellation, complete with output metadata, and fail with safe error code/retryable flag.
- Uses separate `ASTRA_WORKER_TOKEN` (minimum 32 characters, constant-time compare) and explicit `ASTRA_WORKER_API_ENABLED=true`. Default disabled.
- Worker control endpoints are not exposed through the Cloudflare Worker or browser; they are intended only for a future private server-to-server network.
- Added HTTP tests for disabled default, missing/weak/wrong credentials, bounded claims, lease expiry/cancellation, completion, failure codes, and malformed IDs.
- Added test module to CI and Windows runner. CI verification is pending.
- No polling process, inference, public worker endpoints, secrets, or deployment have been added.


## Latest resume checkpoint

- Worker control plane and private asset storage code are committed to `feature/astra-creative-skills`; verify latest head and CI before further edits.
- Migrations 0010/0011 remain unapplied. Queue API and worker API remain disabled by default. Generation remains blocked at the Cloudflare Worker.

## Owner-authorized private asset retrieval milestone

- Added `GET /v1/jobs/{job_id}/asset-url` to the authenticated queue API.
- It first verifies the internal server secret and the caller's Supabase access token, then reads the job using the caller's RLS context.
- Only succeeded jobs with a storage path exactly matching the authenticated user, job, asset UUID and MIME extension can receive a URL.
- The asset adapter requests a 60-second signed URL using the server-only service-role credential and validates that the returned URL is relative and points to the exact private bucket/object.
- Added tests for success, missing jobs, incomplete jobs, cross-owner path rejection, signing failures, invalid paths, external signed URL rejection and lifetime bounds.
- The bucket remains private; signed URLs are bearer links and must not be logged. The queue API remains disabled by default.
- CI verification for the newest signed-URL and worker API tests is pending.


## Latest code update after private asset retrieval

- Hardened signed URL validation to require a non-empty token query parameter and a relative URL for the exact private object.
- Hardened streaming upload cleanup if the file disappears or cannot be stat'ed after transfer.
- Added tests for owner-authorized asset URL creation and malformed/external signing responses.
- Latest code head at this checkpoint: `03da72783dc5c629af2b4192fa210ad7d7e9270d`.
- CI runs #738/#739 are in progress; confirm both syntax and model-server jobs before treating this head as verified.
- PR #20 remains open/draft/unmerged. Migrations 0010/0011 are unapplied. Queue API and worker API are disabled by default. Generation remains blocked.

## Fail-closed worker orchestration milestone

- Added `worker_client.py` with HTTPS-only (loopback exception for local tests), separate worker-token auth, bounded claim/lease calls, strict response validation, and distinct handling for confirmed HTTP 409 lease loss.
- Added `worker_runner.py` as an injectable orchestration library. It only claims jobs when an exact-revision adapter map is explicitly supplied; an empty map returns without touching the queue.
- Runner flow: exact model ID + immutable revision lookup, heartbeat thread, cooperative cancellation, generated-file validation, requested-dimension check, private streaming upload, and lease-scoped completion/failure.
- On confirmed lost lease after upload, removes the uncommitted object. On ambiguous completion transport failure, deliberately retains the object because the database may already have committed; a future orphan reconciler is needed.
- Added tests with mocked model adapters for fail-closed no-adapter behavior, exact revision selection, successful local image pipeline, dimensions, cancellation, safe errors, and lease-loss cleanup.
- No inference adapter exists or is registered. No model weights, GPU runtime, worker daemon, resource-limited container, or deployment exists. Generation remains blocked.
- Latest worker orchestration CI coverage is pending.


## Verified CI — worker orchestration

- CI run #766 (`46140532387`) passed both `syntax` and `model-server` jobs on head `9c30692b2a0a44e82b42f1e39cccd4235b2ebb25`.
- Model-server suite ran 132 tests successfully, including PostgreSQL 16 integration for queue and private Storage migrations.
- The worker runner was tested with mocked adapters only; no real inference runtime or model weights were used.

## Model candidate and artifact preflight milestone

- Added `MODEL-CANDIDATE-REVIEW.md` using primary model-card/repository sources. Initial image evaluation candidate: Stable Diffusion 3.5 Medium (Stability Community License; gated terms require adult account-owner review). Initial video evaluation candidate: Wan2.1 T2V 1.3B (Apache 2.0; upstream reports 8.19 GB VRAM and ~4 minutes for 5 seconds at 480p on RTX 4090).
- These are evaluation candidates, not final production selections. No gated license has been accepted and no weights have been downloaded.
- Added `runtime_manifest.py` to validate immutable model revisions, allowed runtime identifiers, modality/capability bounds, artifact paths, file sizes and SHA-256 checksums inside a local model root.
- Manifest rejects remote code execution, path traversal, symlinks, missing/mismatched files, duplicate entries, and oversized model bundles.
- Added unit tests and included manifest validation in CI and Windows runner. Verification pending.
- This module does not download/load weights or activate inference. No runtime manifest or model adapter is configured. Generation remains disabled.


## Strict model artifact and code-owned runtime registry

- Added `runtime_manifest.py`: immutable model revision identifiers, exact schema, allowed runtime labels, explicit modality/capability bounds, no remote code, safe relative paths, per-file SHA-256/size checks, and a 100 GiB total model cap.
- Added `runtime_registry.py`: only code-owned factories can create adapters from verified manifest entries. Manifest data cannot dynamically import modules or choose arbitrary entry points.
- Models without an installed trusted factory are omitted from the worker adapter registry; with no factories installed, the registry is empty and the worker refuses to claim jobs.
- Added tests for manifest schema, revision pinning, traversal/symlink/checksum/size rejection, runtime identity mismatch, missing factories and duplicate registrations.
- Added tests to CI and Windows runner. Latest CI verification pending.
- No model weights downloaded, no runtime factory installed, no GPU process or deployment. Generation remains disabled.


## Model license owner-attestation gate

- Extended the runtime manifest with mandatory `license_id` and `license_reviewed_by_owner` fields.
- The code-owned runtime registry skips every model unless the owner-review attestation is explicitly true; the manifest cannot trigger license acceptance or download weights.
- Added tests for missing/invalid license fields and for preventing an unreviewed model from entering the adapter registry.
- This is a configuration safeguard, not legal advice. For gated terms, an adult account owner must review the full current license before deciding whether to accept it.
- CI verification pending.


## Fail-closed prompt and output moderation milestone

- Added `safety_gate.py` with an injected moderation-provider contract for prompts and generated files.
- The gate accepts only a high-confidence explicit benign/none allow decision. Block/review, malformed decisions, low confidence, invalid inputs and provider failures fail closed.
- The worker runner now refuses to claim jobs unless both an exact-revision generation adapter and a moderation gate are supplied.
- Prompt moderation runs before inference; output moderation runs after media byte/container validation and before private storage.
- Added tests for benign decisions, block/review/low confidence, invalid input, provider outage, and worker-level fail-closed behavior.
- No moderation provider/model is installed. This is an enforcement interface, not proof of effective moderation. A vetted provider, adversarial tests and escalation policy remain required before enabling generation.
- CI verification pending.


## Cloudflare Worker queue bridge milestone

- Added `backend/queue-proxy.mjs` with strict create/status/cancel/asset-url validation and fixed model-server routes; no caller-controlled URL or owner UUID is accepted.
- Updated `backend/worker.js` to forward queue actions only after Supabase user authentication. It forwards the user's original access token and the private server token held only in Worker environment.
- Queue creation requires `costAcknowledged: true` and six explicit Worker flags: queue API, model runtime, moderation, worker process, generation approval, and cost-policy approval.
- The model server has its own independent queue API flag, disabled by default.
- The existing direct creativeAction generation route remains fail-closed before any provider call.
- Added `backend/queue-proxy.test.mjs` for strict payload validation, disabled defaults, readiness flags, fixed routes, credentials, response bounds and sanitized errors. Added syntax/test coverage to GitHub Actions and the Windows runner.
- No environment flags/secrets were configured and no Worker was deployed. The frontend does not yet submit queueAction requests.
- Readiness flags are explicit deployment approvals, not automatic health checks; they must stay false until actual model, moderation and worker runtime checks pass.
- CI verification for the Worker bridge is pending.


- Cost flag naming clarified to `ASTRA_COST_POLICY_APPROVED`: this is not a claim that self-hosted infrastructure is free; actual GPU/hosting/storage/bandwidth costs must be reviewed by the account owner.

## Verified CI — queue bridge and safety gates

- CI run #864 passed both `syntax` and `model-server` jobs on head `2f7aa916afa2df1006e70b7038afc6fc036f8b94`.
- Node suite passed all 33 tests, including the new queue proxy tests.
- Python model-server suite passed all 157 tests, including PostgreSQL 16 queue/storage integration.
- The Worker queue bridge is code-only and disabled by default. The direct creativeAction generation path remains fail-closed.
- No environment flags or secrets were configured, no migrations 0010/0011 applied, no frontend queue integration, and no Worker/model server deployment occurred.
- PR #20 remains open/draft/unmerged; production and PR #19 remain untouched.


## Verified CI — full mocked worker pipeline

- CI run #874 passed both `syntax` and `model-server` jobs on head `8f63b344c131baadccefae92658cf9cee8134f10`.
- Node suite passed 33 tests, including queue proxy validation and readiness gates.
- Python suite passed 159 tests, including a new end-to-end test that wires `PrivateWorkerClient` through the FastAPI worker API into `GenerationWorker`, with a mocked model adapter, moderation gate, and private asset store.
- This validates the orchestration contract, not real model inference. PostgreSQL queue/storage integration remains in the same CI suite.
- No model weights, moderation provider, model server host, worker daemon, or deployment is active. All queue/readiness flags remain unset; generation remains blocked.


## First model-specific adapter foundation — SD 3.5 Medium

- Added `sd35_adapter.py` for the initial image evaluation candidate, using the built-in Diffusers SD3 pipeline.
- Requires exact model ID, image modality, Diffusers runtime, owner-attested license review, exact enumerated model directory, per-file SHA-256/size recheck, CUDA, and manifest-declared free VRAM.
- Loads local files only, safetensors only, and requires model CPU offload. It does not download weights or execute remote model code.
- Generation limits: 256–1024 pixels per side, 1 MP total, 10–50 inference steps, one image, bounded guidance and deterministic seed. Step callbacks support cancellation.
- Exposed through a code-owned runtime factory; not automatically registered.
- Tests use mocked Diffusers and CUDA components. No actual inference or model download.
- Current Diffusers SD3 documentation describes three text encoders and notes full-pipeline use can be challenging below 24 GB VRAM; host minimum must be measured and declared in the manifest.
- No gated license accepted, no weights downloaded, no PyTorch/Diffusers GPU runtime installed. Adult account-owner review required before accepting gated terms.
- CI verification pending.


## Independent server-side generation readiness gate

- `POST /v1/jobs` now independently requires the server's queue API flag plus model runtime, moderation, worker API, worker process, generation approval, and cost-policy approval flags.
- Added tests confirming each missing/false flag blocks job creation before enqueue.
- This is a second gate behind the Cloudflare Worker proxy; flags are configuration assertions, not automatic health checks. All remain unset/false in deployment.
- The SD3.5 adapter and checksum recheck tests are included in the current CI run.


## First model-specific video adapter foundation — Wan2.1 T2V 1.3B

- Added `wan21_adapter.py` for the Diffusers-format model `Wan-AI/Wan2.1-T2V-1.3B-Diffusers`.
- Requires exact model ID, video modality, `wan-video` runtime, Apache-2.0 license ID plus owner review, verified local files/checksums, CUDA bfloat16 support, and manifest-declared free VRAM.
- Loads the VAE in float32 and pipeline in bfloat16, local-files-only/safetensors-only, uses CPU offload and 480p flow shift.
- Fixed baseline: 832×480, 81 frames at 16 fps (~5.06 seconds), one MP4. Worker validates probed dimensions and duration within 250 ms of the queued duration before private upload.
- Added bounded steps/guidance/seed, cancellation callback, code-owned factory, and mocked runtime tests. No weights or actual inference.
- Queue API now supports optional video duration (default 5 seconds for video, forbidden for images; 1–120 second generic bound). Wan adapter currently supports only its five-second baseline.
- CI verification pending.


## Verified CI — both local model adapter foundations

- CI run #955 passed both jobs on head `04ce32d6ef366cbe64310b4427eea8a3f63f8eba`.
- Node suite: 35 passed, 0 failed.
- Python model-server suite: 176 tests passed, including PostgreSQL 16 integration, queue/video-duration checks, end-to-end worker orchestration, and mocked SD3.5/Wan adapter tests.
- These adapter tests use fake pipelines and fake CUDA; no actual image/video model inference was performed.
- The Wan baseline is 832×480, 81 frames at 16 fps (~5.06 sec); the worker verifies probed duration within 250 ms of the requested five seconds.
- No weights downloaded, no licenses accepted, no GPU runtime, no moderation provider, no worker daemon, no flags/secrets, no migration application, and no deployment.
- PR #20 remains open/draft/unmerged; production and PR #19 remain untouched.


## Fail-closed worker bootstrap composition root

- Added `worker_bootstrap.py` to compose a verified local model manifest, code-owned adapter factories, moderation provider, private worker API client and private asset store into a `GenerationWorker`.
- Startup fails before queue claims if moderation, queue client, asset storage, owner-reviewed models, verified artifacts, or trusted adapters are missing.
- No dynamic module imports are allowed from model manifest or environment data.
- Added tests for successful composition and startup refusal on missing moderation/client, unreviewed license, missing adapter and artifact tampering.
- Added the tests to CI and the Windows runner. Verification pending.
- This is a composition root, not a daemon; no worker process is deployed or running.



## Container sandbox policy foundation — 28 November 2026

- Added `sandbox_policy.py` and tests for an immutable digest-pinned Docker image, explicit numeric GPU selection, no network, read-only root, non-root UID, dropped capabilities, no-new-privileges, bounded memory/swap, CPU, PID count, shared memory, and writable size-limited tmpfs output.
- Model files are mounted read-only. Container output and temporary storage are bounded tmpfs mounts, owned by the unprivileged runtime UID.
- Added an execution-plan object that exposes the wall-clock deadline for a parent supervisor to enforce.
- Included the new module/tests in GitHub Actions and the Windows test runner.
- **Not yet integrated:** this is a command/policy builder, not a launched container or hard runtime sandbox. The current worker runner still invokes adapters in-process. A supervised Docker executor must enforce the wall-clock deadline and stream bounded I/O before any worker can be considered isolated.
- No Docker command was run, no image was pulled, no model weights downloaded, no GPU or paid host used, and no deployment or migration applied. Generation remains blocked.
- CI verification for the current head is pending.

## Graceful worker process loop

- Added `worker_process.py` with bounded idle polling, capped exponential backoff for private API transport failures, and stop-event shutdown.
- Unexpected programming/runtime errors are allowed to reach the supervisor rather than being silently swallowed.
- Added tests for idle polling, network backoff, already-stopped behavior, invalid worker results, and configuration bounds.
- Added tests to CI and the Windows runner. Verification pending.
- The loop only accepts an already bootstrapped worker; no daemon has been started or deployed.



## Verified CI — container sandbox policy foundation

- CI run `46143086681` passed both `syntax` and `model-server` jobs on head `b47fb0d896fe95e2fa3c4c7cfbbb419c57034986`.
- The model-server suite ran 193 tests successfully, including 8 new sandbox policy tests and the PostgreSQL 16 queue/private-storage integration tests.
- This verifies the policy command builder and its validation tests only. It does not run Docker, enforce a real process timeout, or isolate `GenerationWorker`; the current worker still invokes its adapter in-process.
- PR #20 remains open/draft/unmerged. No migrations 0010/0011 applied, no Docker image pulled, no model weights, no GPU host, no secrets, no paid service, and no deployment.


## Verified CI — sandbox policy test correction

- After correcting the tmpfs assertion syntax, CI run `46143252288` passed both `syntax` and `model-server` jobs on head `ca44042e8f17dca222fd8368a234a5a9364c0afd`.
- The model-server suite ran 193 tests successfully; all 8 sandbox policy tests passed, alongside the PostgreSQL 16 integration suite.
- The subsequent checkpoint-only documentation commit may trigger another CI run; the code under test is the same.

## Verified CI — worker bootstrap and process loop

- CI run #1014 passed both `syntax` and `model-server` jobs on head `ca44042e8f17dca222fd8368a234a5a9364c0afd`.
- Node suite: 35 passed, 0 failed.
- Python suite: 193 tests passed, including PostgreSQL 16 integration, mocked SD3.5/Wan adapters, end-to-end mocked worker pipeline, worker bootstrap and graceful polling loop.
- The sandbox policy test syntax issue was corrected and the full suite now compiles and passes.
- These are unit/integration tests with mocked model/GPU components; no real model weights, CUDA inference, moderation provider, or deployed worker are active.
- PR #20 remains open/draft/unmerged. No deployment, production change, billing change, or Supabase migration application.



## Latest verified PR head — 28 November 2026

- PR #20 head `df49e92ce5dd5d696afbaf4c92641953756d86e6` passed CI run #1020: both `syntax` and `model-server` jobs succeeded.
- Node suite: 35 tests passed. Python model-server suite: 193 tests passed, including PostgreSQL 16 integration and the sandbox policy tests.
- This verifies the current code state on that head; it does not mean a Docker sandbox has been launched or that real GPU inference has occurred.
- PR #20 remains open/draft/unmerged. Production and PR #19 remain untouched. Migrations 0010/0011 remain unapplied, and generation remains blocked.

## Exact Diffusers API compatibility smoke test — 28 November 2026
- Strengthened `runtime_image_build.py` to import the exact SD3.5 and Wan APIs used by the model adapters: `StableDiffusion3Pipeline`, `WanPipeline`, `AutoModel`, `UniPCMultistepScheduler`, and `export_to_video`.
- Smoke test also checks the pinned PyTorch 2.5.1 and CUDA 12.4 versions and callable API entry points. It runs in a network-disabled container and never loads weights or performs inference.
- Mirrored the exact API import/callability checks in `Dockerfile.runtime` so both the image build and the standalone smoke command catch missing runtime symbols.
- Added unit assertions that the smoke command contains all required symbols and does not invoke model `from_pretrained()` loading.
- CI pending. No Docker build was run locally; no model downloads, GPU use, paid compute, deployment or migration.


## Model-specific video duration routing — 29 November 2026

- Added explicit `max_duration_seconds` capability metadata for video models in the server-owned model catalog. Video catalog entries must declare a positive cap no greater than the global 120-second safety ceiling; image entries cannot declare a video cap.
- Model routing now requires the requested video duration and rejects durations above the selected model's declared capability.
- The authenticated queue API passes its normalized duration (default 5 seconds) into model routing, so a 6-second Wan request is rejected before queue admission rather than failing later inside the adapter.
- The standalone `POST /v1/models/route` contract accepts the optional duration field and enforces the same check.
- Added registry, HTTP route, and queue API regression tests for a 1-second accepted video request, a 6-second rejected request, and missing video capability metadata.
- Code commits: `bc2b305` registry; `175bdf` queue API; `0e39b9` route contract; `7fc640`, `9a1738`, `07f1f4` tests.
- CI verification is pending. No catalog was enabled, no model weights were downloaded, and all generation/production guards remain unchanged.

- Follow-up contract alignment: the standalone video request schema now accepts 1–5 seconds (rather than only exactly 5), with a regression test for a 1-second smoke request. Commits `a4440c0` and `8055949`; CI verification pending.

- Initial CI exposed a strict-catalog allowlist omission for the new optional duration field; added it to the explicit optional-field set while retaining mandatory validation for video entries. Fix commit `0ddf2df`. The earlier CI failure is not treated as a pass; fresh CI is pending.

- Follow-up CI then exposed initialization order: the normalized catalog copy was created after video duration validation. Moved normalization before capability checks (commit `3d7fd0b`). The earlier run failed; do not treat it as green. Latest CI is pending.


## Wan Apache-2.0 licence-gate correction — 29 November 2026

- Verified the official Hugging Face Diffusers-format model card for `Wan-AI/Wan2.1-T2V-1.3B-Diffusers`: it labels the model `apache-2.0` and states that the models in the repository are licensed under Apache 2.0. The official Apache 2.0 text does not impose a parent signature or gated click-through acceptance.
- The previous generic `license_reviewed_by_owner` requirement incorrectly treated this un-gated Apache-2.0 candidate like a gated/community-licensed model. That was an ASTRA-internal policy, not a requirement of Apache 2.0.
- Added `license_policy.py` with a narrow exception for exactly this model ID, pinned revision `0fad780a534b6463e45facd96134c9f345acfa5b`, and `apache-2.0`. Other models continue to require owner attestation.
- Updated runtime registry, sandbox adapter, and worker bootstrap to use that policy. Added regression tests proving the exact Wan model can pass with the owner flag false, while a different model, revision, or licence cannot use the exception.
- Updated the candidate review and first-inference runbook. For this exact Wan model, keep `license_reviewed_by_owner=false`; do not fabricate an attestation.
- This narrow code change is not legal advice and does not waive source-platform age/account terms, third-party component licences, Apache notice obligations, safety/moderation, artifact verification, or infrastructure approval. Do not bypass platform age or account rules.
- No weights were downloaded, no licence agreement was accepted, no Docker image was built, no inference was run, and generation remains fail-closed. CI for these changes is pending.


## Moderation integration contract — 29 November 2026

- Audited the full worker path: `worker_process.py` loads the HTTPS moderation provider from environment, checks `/health/ready`, and only then constructs the worker. `worker_runner.py` checks prompts before generation and generated media before publishing. The worker refuses to claim jobs without adapters and a safety gate.
- Clarified internal error/doc wording: the moderation service must be configured and ready; this is not a parent-signature or owner-licence-review requirement.
- Added `MODERATION-SERVICE-CONTRACT.md` documenting readiness, prompt/output routes, exact response schema, image/video requirements, fail-closed behavior, privacy/operational requirements, and current missing pieces.
- The HTTPS transport and gate are implemented, but the actual classifier/service, endpoint, credentials, and live readiness check are not. Mocks are test-only and must never be treated as production moderation.
- CI for the moderation integration contract and wording commits passed both syntax and model-server jobs (run `46182752381`, commit `27a3c63a88bfa77af9f829ecd32b632ffbfd57f0`). No moderation service was installed or configured; generation remains disabled.


## Moderation fail-closed regression coverage — 29 November 2026

- Expanded `test_safety_gate.py` to verify generated video output is rejected for block/review/unknown/low-confidence decisions and provider failures.
- Added regression coverage for NaN, positive/negative infinity, and out-of-range confidence values, plus symlink and invalid output modality rejection.
- These are test-only contract checks. They do not provide or claim a real moderation classifier.
- New test commit: `4bd1210a0a86e4cf174f82589395ca5aded64774`. CI for this commit is pending.


## Zero-cost moderation candidate evaluation — 29 November 2026

- Confirmed the latest moderation safety regression suite passed both CI jobs on run `46182880040` (commit `4bd1210a0a86e4cf174f82589395ca5aded64774`).
- Added `MODERATION-CANDIDATE-REVIEW.md` (commit `9ae06bc6f1b2377ae66a0748a95e10ace3684f76`) to record an evidence-based comparison of candidate readiness and hardware/terms constraints.
- No candidate is approved as ASTRA's production moderation service. The reviewed lightweight self-hosted package may be considered only for a separate local-only experiment after its pretrained-weight provenance, licence, dependency tree, and video sampling implementation are audited.
- The reviewed image-safety candidate is image-only and has separate Gemma terms; the reviewed 12B multimodal candidate's published 24 GB VRAM requirement exceeds the previously measured T4 capacity and it is gated.
- No classifier was installed, no weights were downloaded, no licence terms were accepted, and no service was configured. The fail-closed production guard remains unchanged.
- The new candidate review commit is documentation-only. CI status is pending.


## Moderation candidate source audit — 29 November 2026

- Confirmed CI for the previous candidate-review checkpoint passed both jobs (run `46183017626`).
- Audited the upstream openmoderate source at immutable repository commit `5c2c734fe5774726237eeb19d28cacb6f08b386f`, package version `1.1.6`.
- The package declares Apache-2.0, but dependency ranges are not exactly pinned. Its default OpenCLIP model uses the LAION ViT-B-32 pretrained identifier. The LAION model card lists MIT; however, the exact file/revision fetched by the package's loader has not yet been proven against a pinned artifact and checksum.
- Found an important video integration limitation: frame sampling is not exhaustive (default 1 fps), and the result exposes a truncation flag while its convenience `is_safe` property only checks detected segments. Any ASTRA adapter would have to treat truncated/incomplete scans as indeterminate and fail closed.
- Upstream security guidance recommends isolating video decoding of untrusted files in a restricted container. ASTRA must not expose URL fetching in a local prototype.
- Updated `MODERATION-CANDIDATE-REVIEW.md` with the source pin, checkpoint provenance status, dependency lock/SBOM requirement, and video limitations (commit `0c7db7d9c6c124718311255fa4c9d7b6f76360b1`).
- This is a source audit only. No package or weights installed/downloaded, no inference run, no production classifier approved, and generation remains disabled.


## Wan licence-gate adapter consistency fix — 29 November 2026

- A source audit found the final Wan adapter still directly required `license_reviewed_by_owner=true`, despite the shared code-owned policy allowing the exact pinned Wan Apache-2.0 revision without that redundant flag.
- Updated `wan21_adapter.py` to use the shared `model_license_gate_satisfied` policy at the final load boundary. The exception remains restricted to the exact model ID, revision, and licence; other revisions and licences still fail without owner attestation.
- Added regression tests for: exact pinned revision accepted with the flag false; a different revision rejected; and the exact revision with a different licence rejected.
- Corrected runbook wording so the generated verified manifest keeps `license_reviewed_by_owner=false` for this exact model.
- Commits: adapter `4c24c5c5037e4fd0434c7efaeb5ecb7e9146c400`; tests `334e53b40263f683b3e4372c19d7b72c78056688`; runbook `53d9094e84b148e3a7fe1e11f70d112e07b18652`.
- This fixes a real code-path inconsistency; it does not waive platform age/account terms, third-party component licences, verified artifact hashes, hardware preflight, moderation, or runtime approval. No model weights downloaded and no inference run.
- CI for these latest commits is pending.


## Moderation package provenance checkpoint — 29 November 2026

- Confirmed PyPI Trusted Publishing provenance for the reviewed `openmoderate==1.1.6` release points to upstream source commit `5c2c734fe5774726237eeb19d28cacb6f08b386f`.
- Recorded published wheel and source-archive SHA-256 values in `MODERATION-CANDIDATE-REVIEW.md` (commit `a8ba1d78aae23f21ea4a03ee9f30039d873b696f`).
- Package provenance does not establish the exact model checkpoint file/revision mapping or all transitive dependency licences. Do not install or run it until those checks are complete.
- No moderation package or weights installed/downloaded; no classifier configured; no real inference; generation remains disabled.


## Moderation model artifact mapping checkpoint — 29 November 2026

- Confirmed OpenCLIP's pretrained registry maps the candidate tag `ViT-B-32 / laion2b_s34b_b79k` to the LAION Hugging Face repository. The visible repository revision and one safetensors file checksum are recorded in `MODERATION-CANDIDATE-REVIEW.md` (commit `24af016d66f1345bb11bca41eedbe5e2f00387bb`).
- The package's default tag does not establish an immutable model revision or prove which weight filename the loader selects. Exact package-to-file mapping remains unverified; do not install or download the candidate yet.
- Required before any isolated prototype: immutable revision + exact selected-file checksum, complete dependency lock/SBOM, and explicit local-path loading. No weights downloaded, no model loaded, no inference, no classifier configured, and generation remains disabled.


## Upstream video truncation semantics checkpoint — 29 November 2026

- Reviewed the candidate's public video guide: default sampling is 1 fps; unsampled intervals are not observed; optional maximum-duration scans expose `result.truncated`; oversized inputs are rejected instead of being reported as fully checked.
- Recorded ASTRA's required fail-closed interpretation in `MODERATION-CANDIDATE-REVIEW.md` (commit `6c62134c0f476b76e9942c60290a5075cffabb48`): missing or true truncation flag, invalid scan metadata, decode failure, or timeout must never map to allow.
- This is an integration requirement, not a completed adapter or a validated classifier. Candidate remains uninstalled and unapproved for production. No weights downloaded, no inference, and generation remains disabled.


## Video moderation completeness gate — 29 November 2026

- Extended the moderation decision contract with an optional `truncated` field; existing prompt and image responses remain unchanged.
- Video-output responses now require an explicit boolean `truncated` value. The worker's safety gate accepts video output only when the value is exactly `false`; missing, malformed, or `true` values fail closed.
- Added transport and gate tests for missing status, wrong type, truncated clips, and a complete clip.
- This validates the integration contract only. It does not establish that any real moderation provider scans every frame or that its classification quality is adequate.
- No model weights, classifier, endpoint, credentials, GPU service, or generation activation were added.


## Moderation candidate source-loader audit — 29 November 2026

- Inspected OpenModerate source at pinned upstream commit `5c2c734fe5774726237eeb19d28cacb6f08b386f`.
- Its OpenCLIP loader calls `create_model_and_transforms` with a pretrained registry tag, without an immutable model revision, artifact filename, or expected checksum.
- Its package dependency declarations are lower bounds and no resolved lockfile is included; exact transitive dependency versions/licences remain unresolved.
- Its video result exposes separate truncation and early-stop flags, while the convenience safety property does not enforce completeness. ASTRA would have to reject either incomplete condition.
- Candidate remains uninstalled and not production-approved. No weights downloaded. Existing ASTRA fail-closed gate remains the only active protection and generation remains disabled.


## Cloudflare Workers AI free-tier image route audit — 29 November 2026

- Official Cloudflare documentation currently states Workers AI is available on Workers Free and Paid plans, with a shared allocation of 10,000 Neurons/day. The Free plan cannot continue inference beyond that daily allocation; Paid plans meter usage above it. This is not an unlimited or dedicated ASTRA allowance.
- Official FLUX.2 Klein 4B model documentation confirms the model is Cloudflare-hosted and callable through the existing `env.AI` binding. Its published image pricing is neuron-metered by output megapixel/tile. The existing ASTRA `cloudflare-workers-ai` image adapter already targets `@cf/black-forest-labs/flux-2-klein-4b` and accepts the studio's three aspect ratios.
- The existing adapter is an integration boundary only. Its test uses a mocked `env.AI.run`; it does not prove a live model call, available free quota, or the account's current Workers plan.
- The current Worker deliberately returns HTTP 503 for every creative request before reaching the provider/quota path. Keep this guard: ASTRA's existing Supabase reservation is per ASTRA account and does not measure the Cloudflare account's shared Neuron consumption from chat or other Workers. It therefore cannot guarantee zero billing on a Paid plan or guarantee remaining free capacity.
- Video is not covered by this free image route. The existing Cloudflare provider's video method targets a separately metered third-party model and must remain disabled under the zero-budget requirement.
- Safe next step is a non-deploying plan/usage verification and an image-only quota design. Do not remove the guard, enable video, add billing, or deploy until the account's plan and shared usage ceiling can be verified without charging.
- Primary documentation: Cloudflare Workers AI pricing (10,000 shared Neurons/day; Free vs Paid behavior), FLUX.2 Klein model catalog, and Workers AI binding/model invocation docs.
- No Worker code, account configuration, plan, secrets, Supabase migration, or deployment changed by this audit. No live image generation was attempted.


## Cloudflare image adapter payload regression tests — 29 November 2026

- Expanded `backend/creative-providers.test.mjs` to parse the actual multipart request body passed to the mocked Workers AI binding.
- Verified the model ID, prompt, multipart content type, and exact width/height for square (1024×1024), portrait (768×1365), and landscape (1365×768) image requests.
- Added rejection checks for unsupported aspect ratios and a missing AI binding.
- First CI attempt exposed a malformed regex in the new test assertion. Replaced it with a direct multipart content-type prefix check.
- Corrected commit: `84b65286911fbd2252f2ea986e91b34592f0b5ee`.
- CI syntax + Node test job passed after the correction. Model-server CI job remains in progress at container initialization; it is unrelated to the Node test file. Cloudflare Pages Preview checks completed successfully.
- This is a mocked provider-contract test, not a live image-generation test. The Worker creative guard remains active. No Cloudflare account plan/usage was read, no model was called, no billing or secrets changed, and no production deployment occurred.


## Cloudflare Free-tier and moderation-provider audit — 29 November 2026

- The project owner confirmed the Cloudflare Workers plan is Free. Current official Cloudflare documentation states Workers AI has a shared 10,000-Neuron daily Free allocation; after exhaustion, further inference fails with account-limit error 3036 / HTTP 429, and the allocation resets at 00:00 UTC. This protects a Free account from Workers AI overage, but does not reserve any of the shared allowance for ASTRA.
- Rechecked FLUX.2 Klein 4B pricing: 26.05 Neurons per 512×512 output tile. A 1024×1024 image is approximately four output tiles (104.2 Neurons, output-only planning estimate); the exact usage must be checked in the Cloudflare dashboard.
- Audited Cloudflare-hosted safety candidates. Llama Guard 3's published contract covers text prompt/response classification, not image-byte moderation. General vision/caption models and generic ImageNet classification do not establish reliable ASTRA safety-category moderation. No Cloudflare-hosted model has been approved as the complete prompt + image + video moderation service.
- Updated `MODERATION-CANDIDATE-REVIEW.md` with the Cloudflare candidate assessment and Free-tier quota facts (commit `bfeeed496239f28a2b5d1ecab1e7ada0b254ba58`).
- No live model was called; no usage dashboard or account API was queried; no models or weights downloaded; no Supabase migration applied; no secrets, billing settings, or deployments changed.
- The Worker-level 503 guard remains active. This audit does not authorize image or video generation. Video remains separately disabled.



## First-image provider hardening checkpoint — 29 November 2026

- Cloudflare FLUX image output validation now checks bounded base64 input and the PNG signature before returning image data.
- The self-hosted image adapter now validates base64 structure and verifies that decoded bytes match the declared PNG, JPEG, or WebP MIME type. Unsupported MIME types, oversized data, malformed base64, and signature/type mismatches are rejected.
- Added regression tests for valid PNG fixture handling, malformed/non-image bytes, unsupported MIME types, oversized responses, and declared MIME mismatch.
- Updated the Image Studio pause notice to accurately state both outstanding launch requirements: verifiable zero-cost usage protection and production-ready prompt/output safety moderation.
- CI run for commit `d7fbb466dc2aec549a665127f634c9cd964225b1` is being checked; an earlier run exposed a stale fake-image fixture, which was corrected by replacing it with a valid PNG fixture.
- The Worker-level 503 guard remains active. No live provider call, model download, classifier installation, account configuration, secret change, migration, or deployment occurred.


## Xyran image-safety candidate review — 29 November 2026

- Added Xyran 1.3.0 to `MODERATION-CANDIDATE-REVIEW.md` as a possible local-only image-signal experiment.
- The package advertises a bundled, pinned ONNX model with a documented SHA-256, local CPU inference, and GIF/WebP frame-aware scanning. The SDK declares Apache-2.0; its bundled model is declared under MIT metadata.
- It is not a complete ASTRA moderation solution: documented outputs cover a limited image-risk score set, it does not moderate prompts, and its animation sampling may be non-exhaustive. The project itself warns of false positives/negatives and domain variation, including illustration and AI-generated imagery.
- PyPI lists version 1.3.0 as Beta and reports no release provenance attestation. No independent ASTRA evaluation has been run.
- Decision: candidate only for a separate, non-production experiment after package/source review; not a standalone production gate. No installation, model execution, or download performed.
- No change to the fail-closed Worker guard or production readiness state.



## CI verification — 29 November 2026

- Corrected the self-hosted image adapter's legacy test fixture to return a valid PNG instead of arbitrary base64 bytes.
- The corrected image validation test suite passed in GitHub Actions run `46225809609` (syntax + Node tests and model-server job both successful).
- Latest branch validation after the moderation-candidate audit and checkpoint updates passed in run `46225864391`: syntax job successful and model-server job successful.
- Pull request #20 remains open, draft, unmerged, with base branch `feature/astra-cloud-memory`.
- Passing CI validates code contracts and tests only. It does not validate a live moderation model, live inference, account quota, or deployment. The creative generation guard remains enabled.


## Docker sandbox timeout regression coverage — 29 November 2026

- Added a CPU-only unit test proving that an execution deadline produces the stable SANDBOX_TIMEOUT error, marks it retryable, and requests container kill/removal.
- This complements existing cancellation and non-zero-exit tests; it does not claim that Docker has been exercised on a real host.
- Test commit: 0c1c01eb5b84186cf728e2d19da25ce5cd3c01fc.
- CI verification pending. No Docker daemon, GPU, model weights, host credentials, or runtime image were used.


## Timeout test fixture correction — 29 November 2026

- The first timeout regression run failed because the test configured a 0.01-second container timeout, below the sandbox policy's 30-second minimum. The production policy correctly rejected the test setup before execution.
- Corrected the test to use the permitted 30-second configuration and a deterministic mocked monotonic clock to exercise the timeout branch immediately, without waiting 30 seconds.
- Corrective test commit: 94c37ccfe9b14521345a0c26bd988e4329ae81fc. CI verification pending.


## Docker sandbox timeout regression — CI verified (29 November 2026)

- Corrected the timeout test to respect the sandbox policy's 30-second minimum while using a deterministic mocked monotonic clock.
- GitHub Actions run `46227250330` completed successfully: `syntax` and `model-server` jobs both passed. The model-server job completed the full configured compile and test steps, including the sandbox timeout regression.
- This is CPU-only mocked-process coverage. It does not prove Docker daemon cleanup, real host isolation, GPU execution, or model inference.
- No Docker host, GPU, model weights, moderation classifier, production migration, secret, deployment, or generation activation was used.


## Confirmed sandbox cleanup and GPU reservation quarantine — 29 November 2026

- The Docker executor now performs one authoritative `docker rm -f` in its cleanup path and requires a successful Docker exit status before returning generated output or treating cleanup as confirmed.
- If Docker does not confirm removal, the executor raises the distinct non-retryable `SANDBOX_CLEANUP_UNCONFIRMED` condition. The sandbox adapter converts this into a reservation-hold signal rather than an ordinary inference failure.
- The worker does not call the queue failure endpoint for this condition (which could release the GPU reservation). It enters quarantine, stops claiming new jobs, and continues its lease heartbeat; a cancellation request does not end that heartbeat while cleanup remains unconfirmed.
- Added regression tests for Docker removal failure, adapter propagation of the reservation-hold signal, and worker quarantine/no-new-claim behavior.
- Code commits: executor `ce25863d0ebc8eafb3c0431b522927a9f2016ea9`; reservation-hold error contract `4d4af55d959f6e8b741bd3db39de9ce593023a18`; adapter `4ee80f1befa4d627680f8a469e2c5a1f282b0733`; worker `1f9634f71d00daca3f189358bf6baa50d68dd1aa`; executor regression test `633237f5dd67da0eb2ab113b22327c526179c6c5`; adapter regression test `5d6f66546b38aeda80b0bbecd5fd5a4beecab99f`; worker regression test `4dd0eb28addd7abed3403bb34934851f4d606d19`; single-removal correction `c6756a8e1eb8c2ddcf5b9fb5ebe38b8b76b9536d`.
- CI for the cleanup changes is running; do not mark the suite green until the model-server and syntax jobs complete.
- The scheduler's existing PostgreSQL regression coverage documents expired-lease requeue with indefinite reservation quarantine and later host reconciliation. This is the crash/heartbeat-loss backstop; real host reconciliation still requires an authorized GPU host and operator verification.
- This remains source and mocked-test work only. No Docker daemon, GPU, model weights, moderation service, production migration, secret, deployment, or generation activation was used.

## Quarantine heartbeat race correction — 29 November 2026

- The prior Docker cleanup/quarantine implementation passed both CI jobs on run `46227767929` (syntax and model-server).
- A further concurrency review found a narrow cancellation race: the heartbeat loop previously returned on `cancel_requested` before the worker could set its reservation-hold flag after receiving `SANDBOX_CLEANUP_UNCONFIRMED`.
- Corrected behavior: cancellation now sets the inference cancellation event but does not terminate lease supervision. Normal job processing stops the heartbeat in its ordinary `finally`; quarantine leaves it running. Heartbeat transport failure still stops supervision and relies on the scheduler's expired-lease quarantine backstop.
- Added a deterministic threaded regression test that delivers cancellation first, sets the quarantine flag afterward, and verifies a subsequent heartbeat still occurs.
- Code commits: heartbeat fix `909a237d1028b329e5dd73d1f3ea3a1778afac37`; regression test `73c85a3851b780342c916ca78c09b1d52da53d4b`; test import cleanup `9937eeb9dced3df4a90e098720a28fd36b4835e6`.
- CI for the race correction is pending; do not treat it as verified until the latest model-server job passes.
- This remains CPU-only mocked concurrency coverage. No real Docker daemon, GPU host, production queue, model weights, moderation service, migration, secret, or inference was used.

## Quarantine heartbeat race CI result — 29 November 2026

- The cancellation/quarantine heartbeat race fix and its threaded regression test passed both CI jobs on run `46227951995`: `syntax` and `model-server` completed successfully.
- Verified tested code head: `9937eeb9dced3df4a90e098720a28fd36b4835e6`.
- The PR head subsequently advanced with checkpoint-only documentation commits; no code changed after the tested code head at this checkpoint update.
- CI validates mocked worker concurrency and model-server tests, not real host/GPU lease behavior. Operator-controlled host reconciliation remains required before any quarantined reservation can be safely released.


## GPU host reconciliation includes stopped labelled containers — CI verified (29 November 2026)

- Updated `gpu_host_agent.py` to list reservation-labelled Docker containers with `docker ps -aq --all`. The prior command could omit stopped containers because Docker's default list is running-only.
- Existing reconciliation then inspects each returned container's state and refuses to confirm the reservation stopped while any matching container is still running. Docker inspection errors remain fail-closed.
- Code commit: `e566537c4dca87654a8999389561645479b4918c`; regression assertion commit: `000a73679fe8ae5efdb915a76fb86efa5df77612`.
- Push run `46228142644` and PR run `46228146137` both passed `syntax` and `model-server` jobs. The model-server job completed compile and authentication/readiness test steps.
- PR branch Pages preview checks completed successfully; no production deployment was performed.
- This is mocked/unit CI coverage only. No actual GPU host, Docker daemon, or reservation reconciliation was exercised. No model download, moderation provider, migration, secret, deployment, or inference. Generation remains disabled.


## Mixed-state Docker reservation reconciliation tests — CI verified (29 November 2026)

- Added a multi-container regression test: even when one labelled container is stopped, a second running container prevents GPU reservation confirmation. Added a second test proving unrecognized Docker state output fails closed before the confirmation API call.
- Initial CI exposed a fixture-only escaping mistake in the new multi-container test: mocked output contained literal backslash-n sequences. Corrected the Python test fixture in `e422e494b170fb255192b9bf181132ac22da81d7`; production code was unchanged.
- Test commits: `c838331f0bda197a638c8fbb5b730465633be92c` (tests), `e422e494b170fb255192b9bf181132ac22da81d7` (fixture correction).
- Initial runs `46228444244` and `46228448388` failed on the malformed test fixture. Corrected code/test commit passed push run `46228494662` and PR run `46228498281`; both `syntax` and `model-server` jobs succeeded.
- CI uses mocked Docker commands; it does not exercise a real Docker daemon or GPU host. No model weights, moderation service, production migration, secret, deployment, or inference. Generation remains disabled.


## Unresolved safety blocker: stale worker can potentially launch after reconciliation — 29 November 2026

- Review found a race not covered by the current container-label scan: a worker may be paused after claiming a GPU reservation but before Docker launch. If its lease expires, the host agent could see no container and confirm the reservation stopped; the old worker could then resume and create a container carrying the now-released reservation label.
- Current state: worker launches Docker directly from DockerSandboxExecutor; the runtime entrypoint receives job/reservation IDs but does not independently verify that the lease is still active before model initialization. Host reconciliation's Docker scan is therefore not sufficient as a production fencing mechanism.
- Do not enable the GPU agent API or treat quarantine reconciliation as production-safe until this is closed.
- Design requirement: a trusted host-side launch supervisor/lock must serialize launch against reconciliation, or an equivalent server-validated launch permit must be checked inside the container before any GPU/model initialization. Expired/reconciled reservations must never authorize a late launch.
- Required regression: pause a worker before launch, expire/reconcile its reservation, resume it, and prove the stale launch is rejected before GPU/model initialization; also prove a valid reservation launches normally.
- This is an identified design gap, not a completed fix. No code change, host operation, GPU inference, model download, moderation activation, migration, secret, or deployment occurred. Generation remains disabled.


## GPU launch/reconciliation fencing protocol — design recorded, not implemented (29 November 2026)

- Added `GPU-LAUNCH-FENCING-DESIGN.md` in commit `6279fce9bce14f1149229fc624116661faadff2d`.
- Proposed protocol: one administrator-provisioned, host-local Linux interprocess lock shared by worker and host agent. Worker must acquire it, revalidate the exact job lease with the control plane, start Docker, and prove the exact labelled container is visible/running before release. Host agent must acquire the same lock, revalidate the candidate, inspect all labelled containers, and confirm in the control plane before release.
- This ensures reconciliation and late launch have a defined order. If reconciliation wins, stale lease validation must reject before Docker invocation; if launch wins, reconciliation waits and sees the container. Errors, lock misconfiguration, or ambiguous Docker state fail closed.
- Required tests include independent-process races in both lock orderings, pauses before/after lock, Docker launch ambiguity, crash recovery, and active-lease success.
- Design only; no implementation, migration, host configuration, GPU host, Docker daemon, model download, moderation activation, deployment, or inference. GPU agent API and generation remain disabled.


## GPU launch fencing correction: lock alone does not fence database lease expiry — 29 November 2026

- Corrected `GPU-LAUNCH-FENCING-DESIGN.md` in commit `1a498fe36be40b1fc48a040995ed0f53fb964ffd` after inspecting the actual heartbeat and reservation-expiry flow.
- A worker can hold a host lock, heartbeat, then pause; the database lease reaper may still expire/release the reservation independently. Therefore lock-only design cannot prove a stale launch is blocked.
- Required implementation now includes a durable database `launch_pending` state/nonce/deadline created transactionally from the exact active lease and reservation; reaper changes that preserve the reservation while intent is active; worker transition to `container_running` only after Docker inspection; host-agent revocation of abandoned intent under the same lock after complete Docker inspection; and scoped runtime validation before model imports/CUDA initialization.
- General worker/GPU-agent credentials must not be passed to model code. Runtime authorization must be narrowly scoped to job, reservation, host, GPU and intent nonce.
- Design only. No implementation, migration, host configuration, GPU host, model download, moderation activation, deployment, or inference. GPU reconciliation and generation remain disabled.


## Repository-specific launch-fencing integration review — 29 November 2026

- Reviewed migrations `0016`–`0018`, `worker_api.py`, `worker_client.py`, `queue_store.py`, `worker_runner.py`, and `gpu_host_agent.py`.
- Important integration finding: both `0017`'s reservation-sync trigger and the expired-job reaper inside the GPU claim RPC redefined in `0018` can release/requeue an expired job. Both must respect active launch intent; a trigger-only fix is not sufficient.
- Existing reconciliation in `0018` only sees already-released lease-expired reservations and confirms stopped based on host/GPU/reservation identity. It must be extended to fetch, revoke, and confirm exact launch intent nonce/state; existing confirm must reject any active intent.
- Updated `GPU-LAUNCH-FENCING-DESIGN.md` with a repository-specific state machine, RPC validation rules, runtime bootstrap authorization, lock/transaction ordering, and PostgreSQL race-test requirements. Commit `edf1c752db890cc1667222f8191630cc762a4f9f`.
- No migration or code change was made. No DB operation, deployment, GPU host configuration, secret, model download, or inference. GPU agent remains disabled and generation remains blocked.

## Additional launch-intent reaper/cancellation review — 29 November 2026

- CI for prior checkpoint commit `82828c185708c2ae397a0bc8a2d2e20745676bba` passed: run `46229301635`, syntax and model-server jobs both successful. This does not validate the later documentation-only commit.
- Migration 0018 reaper must exclude jobs with active launch intents; preserving only the reservation in the 0017 trigger is insufficient because the job could be requeued and claimed again under a different reservation.
- Cancellation and administrative failure paths must not release active launch intent until sandbox termination is proven. Intent deadline cannot automatically free a reservation; it only makes it eligible for locked host reconciliation.
- Added runtime bootstrap wait for durable container_running state, worker deadline check before Docker, cancellation, API timeout/idempotency, and database row-lock-order requirements to GPU-LAUNCH-FENCING-DESIGN.md. Commit `2e5520f9cdc14f83cdb7217a80abcfe091106177`.
- Design only; no migration, code, database mutation, deployment, GPU host setup, model download or inference. GPU agent and generation remain disabled.

## PostgreSQL/runtime bootstrap integration findings — 29 November 2026

- Existing PostgreSQL integration harness: `test_queue_postgres.py` applies migrations 0010–0020 to `ASTRA_TEST_DATABASE_URL` and provisions GPU test fixtures. Future launch-intent migration must be added to this sequence and tested with real PostgreSQL transactions/concurrency; static migration contract checks belong in `test_queue_migration.py`.
- Production entrypoint imports runtime registry/adapters at module load before `main()`. A main-level auth check is insufficient. Future implementation must add a standard-library-only bootstrap that validates scoped launch authorization before importing model adapters; test with subprocess/import side-effect marker.
- Added findings to `GPU-LAUNCH-FENCING-DESIGN.md`, commit `3fcd498d300305443f5c4275b04ea9598f268323`.
- No implementation/migration/database operation/deployment/host config/model download/inference. GPU agent and generation remain disabled.


## Shared GPU launch-lock primitive checkpoint — 29 November 2026

- Added `gpu_launch_lock.py`: POSIX interprocess `flock`, bounded timeout, absolute path and trusted directory/file checks, symlink rejection, regular-file ownership/link-count validation, and mode 0600.
- Added `test_gpu_launch_lock.py`: independent spawned processes prove mutual exclusion; tests also cover timeout, symlink rejection and invalid configuration.
- Commits `06b15f1` and `67b1ce0`. CI push run `46230654152` and PR run `46230657543` both passed syntax and model-server jobs.
- This is only the lock primitive. It is not yet used by `sandbox_executor.py` or `gpu_host_agent.py`; it does not stop database reapers from expiring/releasing reservations. Durable launch-intent migration and RPCs, both reaper/trigger updates, worker/agent integration, and pre-import runtime authorization remain unimplemented.
- Keep GPU agent/worker disabled and generation hard stop active. No database migration, deployment, host configuration, secret, model download or inference.


## GPU launch-lock path hardening — 29 November 2026

- Tightened `gpu_launch_lock.py`: trusted parent directory must be owned by the effective user and not group/world writable; symlinked path components and `..` traversal are rejected; lock files must be single-link regular files and are set to mode 0600.
- Added tests for writable parent directories, symlinked directory components, hard links and path traversal, while retaining independent-process lock contention and timeout coverage.
- Commits: `e0eb071e4fd28e411437f138ed6ebbcf2a8df5ae`, `b0d63ebf91facdf03d683802844b88a7f8dbcfe0`, `12e39c06b90e7e1abd1982b11864bc12896b0d1a`, `d2faf3a1c89bf12d61cb00738e818f047994817b`, `ebf5614f767d2a7993a8477ebae10f48e9431608`.
- Latest code CI passed on push run `46231202260` and PR run `46231206559`; both syntax and model-server jobs succeeded.
- This does not complete launch fencing: worker/host-agent integration, database launch-intent state/RPCs, reaper/trigger changes and pre-import runtime authorization remain. Do not enable GPU reconciliation or generation.


## Implemented launch-fencing path — 29 November 2026

- Added migration `0021_astra_gpu_launch_intents.sql`: durable reservation launch states, exact nonce/lease/host/GPU-bound RPCs, reservation-sync trigger protection, and a replacement GPU claim function whose lease reaper skips reservations with active `launch_pending`/`container_running` intents. Intent expiry is a reconciliation threshold, never an automatic release.
- Integrated the same owner-controlled host-local `flock` path into the worker and GPU host agent. Worker begins/reuses the exact intent while holding the lock, starts the named Docker sandbox, inspects the exact container ID/running state, commits `container_running`, and only then sends the model request. It keeps the lock through confirmed container removal and the matching stopped/abort transition.
- Prelaunch abort is now an atomic database transition: after Docker removal succeeds, it revokes the exact nonce, requeues/fails/cancels the job as appropriate, and releases the reservation. The exact abort is idempotent after a lost HTTP response. Worker retries the same idempotent begin/running/stopped/abort RPC once after an uncertain response.
- Host reconciliation takes the same lock, re-fetches the exact intent, inspects every labelled container including stopped containers, and only then calls the host-scoped revocation RPC. For lease-expired jobs, that RPC consumes Docker stop proof and clears quarantine in the same database transaction, avoiding a race between expiry and a separate confirmation request.
- The sandbox entrypoint validates the exact launch nonce, job ID and reservation ID against container-scoped environment values before importing model runtime modules. Invalid authorization exits before model adapter imports/CUDA initialization.
- Added CPU-only coverage: independent-process lock contention and unsafe-path rejection; mocked Docker launch/cleanup ordering; runtime pre-import authorization; host-agent locked re-fetch and full-container inspection; PostgreSQL coverage for exact worker/host/GPU/lease binding, concurrent idempotent intent creation, active-intent lease-reaper protection, unrelated-GPU claim progress, atomic abort/requeue, stopped-container expiry and quarantine recovery.
- Code commits include `56fc0ed` (fenced Docker lifecycle tests), `48985d5` (claim-time reaper exclusion), `738c74d` (atomic abort integration test), and `a7b3573` (exact host-revocation identity guard). Latest head: `a7b3573ed133d40ecfc5d78062fc7e90cb4b467b`.
- CI for that exact head passed: push run `46234713326` and PR run `46234718133`; syntax and model-server jobs succeeded in both.
- This is implementation and test evidence only. Migration 0021 has **not** been applied to any production database; no GPU worker/host agent deployed or enabled; no host lock path/credentials provisioned; no model weights downloaded; no inference run. Keep the creative-generation hard stop active until a separately approved deployment and real-host validation.


## Additional launch-fencing recovery tests — 29 November 2026

- Made prelaunch abort atomically revoke the exact nonce, release its reservation, and requeue/fail/cancel the job only after Docker removal succeeds. Exact retries recognize the already-committed abort, preventing an HTTP response loss from leaving a reservation heartbeating indefinitely.
- Made expired host revocation consume Docker stop proof and clear lease-expiry quarantine in the same database transaction, avoiding a race between the lease-expiry snapshot and a later confirmation request.
- Added PostgreSQL integration coverage for atomic abort/requeue, idempotent abort retries, concurrent begin requests returning one nonce, unrelated GPU claims continuing while an expired intent is held, and quarantine recovery after an expired active launch. Added worker-adapter tests that retry identical begin/running/stopped/abort RPCs after simulated response loss.
- Latest code head `2f750811364531a8eb4e63ae96f5bbd97e1dcb37`: push run `46234976794` and PR run `46234980726`; syntax and model-server jobs passed in both.
- The migration remains unapplied; host services are not deployed/enabled; no credentials, model weights, or inference were used. The generation hard stop remains active.


## Creative cost-defense update — 29 November 2026

- Removed the metered `xai/grok-imagine-video` invocation from the Cloudflare video adapter. The adapter now rejects video generation without making an AI binding call; regression tests prove the model is never invoked. The self-hosted video path remains only an adapter contract and is not configured or enabled.
- Rechecked current Cloudflare pricing documentation: Workers AI includes 10,000 neurons/day on Workers Free, while Workers Paid bills above that allowance; the Workers spending limit does not include Workers AI. AI Gateway spend limits are eventually consistent and dollar-denominated, so they are not a strict zero-dollar guarantee. No account-plan/billing evidence is available from this repository.
- The Worker creative hard stop remains in place. No image/video provider is configured, no model request was sent, and no generation has been enabled.
- Code and regression test commits: `d38cac0` (remove paid video inference), `02d991e` (assert no paid model call). CI for `02d991e938975e349ece583301038cc3974c1ad9`: push run `46235221689` and PR run `46235225282`; syntax and model-server jobs passed.
- References: Cloudflare Workers AI pricing and limits, plus AI Gateway spend-limit consistency documentation, are recorded in `backend/CREATIVE-GENERATION-SAFETY.md`.


## Shared-lock deployment requirements — 29 November 2026

- Worker and GPU host agent must run on the same Linux host and same trusted service UID, using the exact same absolute `ASTRA_GPU_LAUNCH_LOCK_PATH`. If containerized, both must mount the same host directory; private container paths are not shared locks.
- The directory must pre-exist, be owned by that service UID, and not be group/world writable. The lock file is mode 0600 and symlink paths are rejected.
- No host directory, mount, service account, or lock environment setting has been provisioned. No GPU agent or worker deployed. Do not enable the GPU-agent API or apply migration 0021 until coordinated deployment and real-host Docker reconciliation tests are approved.
- Design/runbook update commit: `68e2456dbeb8a1e68bc3eaf8ee390eb8776839bb`; documentation CI push and PR runs `46235332678` and `46235337699` both passed syntax and model-server jobs.


## Launch-expiry preflight correction — 29 November 2026

- Worker now validates the database-issued launch-intent expiry while holding the shared host lock and before Docker execution. Missing, malformed, timezone-naive, or implausibly long expiry values fail closed and retain the reservation; an already-expired intent is aborted using the exact idempotent abort RPC before any container is started.
- The first CI attempt caught a self-recursive abort helper introduced during the retry refactor. Corrected the helper to call the worker client's abort RPC, and the prelaunch abort callback now reuses that helper.
- Added regression coverage for expired-intent abort-before-Docker and malformed-expiry quarantine, while updating fixed-time test fixtures to generate future timestamps.
- Corrected head: `564e8b3989c963d82327618ef6da0862a33e2233`. Both push run `46235634578` and PR run `46235639078` passed syntax and model-server jobs.
- Migration remains unapplied, no GPU host is deployed, and generation remains blocked.


## CPU-only validation coverage update — 29 November 2026

- Replaced the manually enumerated Python compile list in GitHub Actions with a full project-tree `compileall` pass. This automatically covers newly added worker, host-agent, launch-lock, and test modules instead of silently omitting files when the list is not updated.
- Updated the Windows `run-tests.ps1` script to use the same full-tree compile check while explicitly excluding `.venv`, `.git`, and `__pycache__` directories so installed third-party packages are not recursively compiled.
- Verified push run `46236241512` and PR run `46236246797` for head `4449269e4d65bdf9e1127c94a0774fa4e973170a`: syntax and model-server jobs passed. The preceding compileall run `46236238885` also passed.
- This completes this particular CPU-only compile/test-workflow cleanup. It does not constitute GPU-host, model-load, production moderation, cost-control, or live-inference validation.


## Windows and POSIX CPU-suite portability — 29 November 2026

- Added a Windows-safe import boundary for the Linux-only POSIX `flock` primitive: non-POSIX hosts can import the module and receive a clear fail-closed error if they attempt to acquire the production GPU host lock. Linux GPU-host agent tests remain explicitly POSIX-only; the interprocess lock itself is still tested on Linux.
- Added a portable model-artifact verification fallback for platforms without `dir_fd`/directory-descriptor support. It rejects symlinked path components, verifies the opened regular-file descriptor against path metadata, bounds the read, and compares descriptor/path identity before and after hashing. The stronger descriptor-relative no-follow traversal remains used on POSIX. Model roots must remain owner-controlled and read-only during validation.
- Updated sandbox adapter/executor unit tests to use an in-process lock double; true cross-process lock semantics remain covered by the dedicated POSIX lock tests. Normalized Windows canonical temp-path assertions.
- Added a Windows GitHub Actions job that executes the actual `run-tests.ps1` script. Latest head `49043da173fb3ba8b1b9954f88cf4da75781f0d2`: push run `46236815245` and PR run `46236819217` both passed all jobs (Linux syntax, PostgreSQL/model-server suite, and Windows CPU suite). Linux ran 403 tests with 1 expected opt-in Docker/GPU skip; Windows ran 403 tests with 55 expected platform/DB/host-only skips.
- These are CPU-only tests. The Windows fallback is not a claim that Windows is a supported GPU host; production launch fencing remains Linux-only. No model weights, Docker GPU, migration application, deployment, moderation service, or inference was used.
- PR #20 remains open, draft=true, merged=false; base `feature/astra-cloud-memory`, head `feature/astra-creative-skills`.


## Checkpoint synchronization CI — 29 November 2026

- The checkpoint-only commits on top of the verified Windows/POSIX CPU suite also passed: push run `46236925828` and PR run `46236928434`, both with `syntax`, `model-server`, and `windows-cpu` jobs successful.
- PR #20 remains open, draft, and unmerged; base `feature/astra-cloud-memory`, head `feature/astra-creative-skills`.

## Temporary Colab T4 CUDA validation — 29 November 2026

- User-run read-only preflight detected an NVIDIA Tesla T4 (compute capability 7.5), driver 580.82.07, 15,637,086,208 bytes total VRAM, and 15,527,116,800 bytes free at the time of the check.
- PyTorch reported `2.14.1+cu130`, CUDA build `13.0`, Python `3.13.16`; `torch.cuda.is_available()` returned true.
- A real CUDA matrix multiplication on 2048 × 2048 tensors completed successfully; output shape was `[2048, 2048]`. Reported allocated VRAM after the test was 0.055 GiB.
- Docker CLI and daemon were both unavailable. Therefore this notebook is **not** a valid host for ASTRA's current Docker-isolated worker, and no production host-preflight passed.
- The official Wan2.1 T2V-1.3B model information describes an approximately 8.19 GB VRAM requirement and recommends 480p for stability; this is a vendor-reported figure, not an ASTRA measurement. The observed T4 memory is encouraging for a later isolated compatibility experiment but does not prove full pipeline fit, speed, or successful inference.
- No packages or model weights were installed/downloaded as part of this check; no model was loaded, no inference/MP4 was produced, and generation remains disabled.
- Next safe GPU task: verify FP16 CUDA tensor support and record the runtime's baseline/peak memory telemetry without acquiring model files. Full Wan inference remains gated on the exact runtime image, Docker/NVIDIA passthrough, artifact/licence gates, and production-ready moderation.

- Additional user-run T4 kernel checks passed: FP16 3D convolution output shape `[1, 16, 8, 32, 32]`; FP16 scaled-dot-product attention output shape `[1, 4, 128, 64]`; reported peak allocation 0.086 GiB. These are primitive-operation checks only, not a Wan pipeline run.
- Runtime compatibility caveat discovered: the temporary Colab has Python 3.13.16 / PyTorch 2.14.1+cu130, while ASTRA's digest-pinned runtime is intentionally PyTorch 2.5.1 / CUDA 12.4 with Diffusers 0.33.0 and Transformers 4.46.3. Passing kernels on Colab does not validate the pinned ASTRA runtime. The Docker runtime build and import smoke test must be performed on a Docker-capable host before inference.
- The T4 is compute capability 7.5; the first-inference runbook correctly specifies `--wan-precision fp16`. Do not rely on the runtime builder's bf16 default for this T4 path.

## Verified continuation checkpoint — 29 November 2026

The earlier "Next development sequence" is partially superseded by implementation now present on this branch. The following foundations are implemented and covered by mocked/unit/CI tests:

- Authenticated Worker-to-private-model-server queue proxy exists in `backend/queue-proxy.mjs`; it forwards only normalized fields, derives ownership server-side, keeps the private server token on the Worker, and uses fixed HTTPS routes.
- Public queue proxy and queue API remain independently disabled by default. Job creation additionally requires runtime, moderation, worker, generation-approval, and cost-policy readiness flags.
- Private worker control API, worker client, worker process/bootstrap, lease heartbeat, single-job execution, cancellation handling, exact model/revision adapter selection, and GPU reservation/launch-intent controls exist.
- Worker validates actual image/video bytes and metadata before completion, checks generated output through the moderation client, uploads to owner/job-scoped private storage, and removes uploaded output when completion is definitively rejected.
- Docker sandbox execution has bounded resources and fail-closed cleanup handling. Unconfirmed container cleanup quarantines the worker and holds the GPU reservation.
- Mocked end-to-end tests exercise Worker API → client → worker runner → validated image → private asset-store contract. These do not prove live deployment, real inference, real moderation, or actual object storage.

### Remaining external/runtime blockers — still open

1. **GPU host/container runtime:** no authorized Linux x86_64 NVIDIA host with Docker and NVIDIA Container Toolkit is available. The Colab T4 has CUDA but no container runtime; it cannot satisfy the sandbox preflight.
2. **Model artifacts:** no Wan weights have been staged or checksum-verified. The adapter and runtime image build helper are not proof that the model can load or fit in the available GPU memory.
3. **Moderation service:** only the authenticated fail-closed HTTPS client contract exists. No real prompt + image + video moderation service, credentials, readiness response, or independent quality validation is configured.
4. **Private infrastructure:** no live private model server, worker process, GPU host agent, or private object-storage integration has been deployed and end-to-end verified. Required secrets and environment configuration are absent by design.
5. **Owner-controlled gates:** model/source terms and deployment approvals must be checked by the account owner. Do not fabricate attestations, accept terms on the owner's behalf, configure billing, or bypass age/account rules.
6. **Real media proof:** no real image or MP4 has been generated. CI mocks and CPU tests are not inference evidence.

### Current safe next steps

- Continue repository-only review and improve deterministic tests/documentation where a concrete defect is found.
- When a suitable authorized host and approved model files are available, run the documented runtime build, immutable-image preflight, artifact checksum verification, then a single bounded local smoke inference.
- Independently validate the real moderation service and private storage, then run live end-to-end failure-injection tests.
- Only after those checks may an owner explicitly consider enabling any queue/generation flags. The Worker-level creative-generation pause and default-off queue flags must remain unchanged until then.

Latest known verified PR head at the time this checkpoint was appended: `6529c9410d5d7a3120da3960b33132a29a83075c`. Re-check GitHub CI after this documentation commit; do not treat the prior green run as validating this new head.


## Zero-budget notebook experiment decision — 29 November 2026

The free Colab T4 is a CUDA-capable interactive notebook, but it is not an authorized Docker/NVIDIA host and must not impersonate the existing production worker.

### Safe first-image experiment path

- Treat a notebook as a manually operated, internal-only experiment runner. It does not poll the durable queue, claim GPU reservations, register as a production GPU host, expose an HTTP tunnel, or accept public/user jobs.
- Keep the current Docker worker, GPU identity checks, launch-intent state machine, moderation gate, private storage path, and Cloudflare generation pause unchanged.
- Before any model download, an appropriately authorized adult project owner must review the exact model revision and current license/access terms, confirm permitted use, and approve the download. Do not accept gated terms or attest owner review on their behalf.
- The notebook must first run environment/version and VRAM checks, then validate locally staged model artifacts against the existing immutable manifest and checksums. No remote-code loading or arbitrary model repository execution.
- A first image experiment must use a bounded prompt, small supported dimensions/steps, a fixed timeout, and local output validation. It is an internal experiment only; do not upload or publish output until the real moderation and private-storage path is available.
- The current Colab Python/PyTorch/CUDA stack differs from ASTRA's pinned Docker runtime. A notebook-specific dependency set and adapter compatibility test are required; successful CUDA primitive tests do not establish model compatibility.
- Free notebook sessions are temporary and may disconnect or become unavailable. This path cannot provide public generation, background processing, uptime, or guaranteed free capacity.

### Explicit exit criteria

1. Owner-approved model/revision and permitted artifact source.
2. Notebook runtime compatibility check passes without weakening model or safety gates.
3. Exact local artifact manifest and SHA-256 verification passes.
4. One genuine image inference completes and the resulting bytes pass local image validation.
5. Record the actual model revision, dependency versions, GPU/VRAM, settings, latency, and output digest.

Until these criteria pass, ASTRA image/video generation remains disabled and no first-generation milestone is claimed. Video remains a later, separate experiment after the image path is proven.


## GPU capacity and automatic generation decision — 30 November 2026

- Added [ASTRA-GPU-CAPACITY-AND-AUTOMATION-DECISION.md](./ASTRA-GPU-CAPACITY-AND-AUTOMATION-DECISION.md) (commit `5d56f725ba3d35326a5af701a16d0f57be05bf93`).
- Architecture decision: ASTRA chat submits authenticated durable jobs; independently supervised persistent GPU workers claim them; the browser/Worker never waits synchronously for inference.
- Colab free T4 is experiment-only. Do not automate notebook keep-alive/reconnect or present Colab as a persistent service. Without a healthy worker, ASTRA must show a truthful waiting/offline state.
- No paid compute, deployment, migrations, secrets, generation flags, or production settings were changed.
- This is a documentation-only commit. No workflow run was returned for this commit; do not claim CI passed for it. The previous successful run remains tied to its own tested code commit.
- Next: audit the current Worker-to-queue and frontend async job lifecycle against the decision, then add no-worker/worker-heartbeat integration coverage while keeping generation disabled.


## ASTRA chat queue-client foundation — 30 November 2026

- Added root-level `astra-queue-client.mjs` (commit `2f0b0ccecff6c9bea48905f409c8174c4f5718e7`) with authenticated requests to the existing Cloudflare Worker queue proxy, status/cancel/asset-url operations, bounded polling, terminal failure handling, and HTTPS-only private image URL validation.
- Updated `astra-page.js` (commits `b13dd483abe573ce83ef08895365050fa0749ea9` and `40afb2ddb903c59a892a7b604e4794b3db198157`) to accept a structured queue job/request response, submit a server-provided create action, poll the job, and display the completed private image inline. Existing base64 image display remains supported.
- Added `backend/astra-queue-client.test.mjs` (commits `f6b6bf60a96d67b5858988cb9be2450d884eb6ae` and `cba63e28e35573f121864c7fb4c455577743a8bf`) for authenticated requests, missing-session rejection, malformed IDs, completion polling, private URL validation, offline-worker waiting, terminal failure, and cancellation.
- Polling accepts queued/waiting/offline worker states and stops on terminal failure or after a bounded ten-minute browser wait. It does not keep a browser tab alive indefinitely.
- **Integration boundary still open:** the current Worker chat response has not yet been changed to produce a structured `queueRequest` or `queueJob`. The frontend lifecycle is ready to consume that contract, but ordinary natural-language image requests do not yet create queue jobs. That requires a separate, explicit backend intent/action contract and owner-approved generation gates.
- The queue flags, generation approval, model runtime, moderation readiness, and cost-policy gates remain unchanged and disabled. No deployment, model download, paid service, migration, or secret was added.
- Tests have been authored but have not yet been executed in this environment. Do not claim they pass until the corresponding CI run completes successfully.


### Queue-client CI verification — 30 November 2026

- The first CI attempt exposed an incorrect relative import in the new Node test; corrected it in commit `ed908e91e354205e9049460a0dd3854e154d1170`.
- CI run `46477671716` then passed all three jobs: `syntax`, `model-server`, and `windows-cpu`.
- The Node suite ran 68 tests with 68 passing and zero failures. The model-server suite ran 416 tests with 55 expected skips; the Windows CPU job also completed successfully.
- The syntax job confirms browser JavaScript syntax, queue proxy syntax, and the full Node test suite. These tests are mocked/unit validation, not live queue, GPU, moderation, storage, or browser E2E proof.
- The latest documentation-only checkpoint update is separate from the code commit validated by CI; do not treat the documentation commit itself as a tested code revision.


## Natural-language image intent → gated queue contract — 30 November 2026

- Added `backend/creative-intent.mjs` and `backend/creative-intent.test.mjs`. The lightweight candidate filter avoids an extra model call for ordinary chat; a structured ASTRA classifier then distinguishes explicit image-creation requests from discussion/questions about images.
- The classifier is allowed to return only intent and aspect ratio. The original user message—not model-generated rewritten text—is used as the image prompt.
- Added trusted server-side model selection from `ASTRA_IMAGE_MODEL_ID` and `ASTRA_MODEL_CATALOG_JSON`. The builder requires an explicitly enabled image model with declared ratio and sufficient dimensions; it never guesses a model or silently falls back.
- Updated `backend/worker.js` (commit `a68d599dba8a3c9740705d5bcb6fc71cf86f69c8`) to moderate the original prompt, enforce the existing creative-owner restriction, reserve the image allowance, and submit an idempotent create action through the existing gated queue proxy. Immediate queue rejection releases the reservation.
- On accepted queue creation, Worker returns a structured `queueJob` with a conversational reply; the existing chat frontend polls and renders the private image inline. When the feature, model, moderation, quota, or queue is not ready, ASTRA returns a truthful chat reply and submits no job.
- No feature flags were enabled, no deployment or migration was performed, and no paid service or secret was added.
- CI for `a68d599dba8a3c9740705d5bcb6fc71cf86f69c8` was pending at checkpoint authoring time. This commit is not considered verified until all workflow jobs pass.
- Remaining proof: CI, then live signed-in Worker-to-queue integration with all gates still disabled (expected fail-closed response); later live generation requires separately approved persistent GPU, real moderation, private storage, and owner-approved configuration.


### Follow-up validation notes

- CI first caught that the direct descriptive-prompt regex had been double-escaped; corrected it in commit `1b9156666162e03e66d2a901f682ccd74c43682b`.
- The earlier pilot-order test was also scoped to the legacy fixed-prompt handler so the new queue handler's quota reservation does not confuse a source-order assertion.
- Re-run CI on the latest branch head before treating this milestone as verified.



## Colab availability response — 30 November 2026

- Updated the natural-language image request path in `backend/worker.js`: while `ASTRA_CREATIVE_ENABLED` is not explicitly enabled, ASTRA now replies exactly: **“The image-generation server is currently offline. Please try again later.”**
- This path returns a normal chat response and does not submit a queue job, reserve image quota, or claim that generation has started.
- Colab is not yet connected as a remote worker. The existing `notebook_image_experiment.py` is a manual, fixed-prompt local experiment; it is not an authenticated HTTP worker and must not be exposed through an improvised public tunnel.
- A real Colab bridge still requires a separately designed authenticated worker-registration/heartbeat and job protocol, plus compatible execution, moderation, private storage, cancellation, and lease-loss handling. The existing production worker requires Docker and GPU-host identity controls that the tested Colab session did not satisfy.
- No Colab endpoint, tunnel, secret, migration, deployment, paid resource, or generation flag was added or enabled. Do not claim Colab online until a real authenticated heartbeat from a validated worker is observed.


## Daily image allowance countdown — 30 November 2026

- When natural-language image generation is paused because `ASTRA_CREATIVE_ENABLED` is not enabled, the Worker still returns the exact offline message and now includes the next UTC daily allowance reset timestamp.
- The ASTRA chat renders a live HH:MM:SS countdown and the corresponding local reset time beneath that offline response.
- Added a Worker-level regression test proving the disabled-generation path returns the offline message + reset timestamp without creating a queue job or calling the quota RPC.
- The countdown is explicitly labelled as the **daily image allowance** reset. It does not claim that Colab or a GPU worker will reconnect at that time; server availability remains independent and may be unknown.
- The reset boundary follows the existing image quota policy in migration `0022_astra_first_image_pilot_limit.sql`: midnight UTC (05:30 India Standard Time). This code change does not apply migrations or enable generation.
- No Colab connection, public tunnel, deployment, secrets, paid resources, or production configuration changes were made.


## Ephemeral worker registration + heartbeat protocol — 30 November 2026

- Added migration `0024_astra_ephemeral_worker_presence.sql` with one-use enrollment codes and short-lived worker sessions. Raw enrollment/session secrets are not stored; only SHA-256 hashes are persisted.
- Enrollment codes are bound to one host ID and exact NVIDIA GPU UUID, expire in at most 30 minutes, and are consumed atomically once. The SQL issuance function is service-role only.
- Worker sessions expire after at most 12 hours. Heartbeats refresh a 90-second presence lease; status becomes offline after 75 seconds without a heartbeat.
- Added private API routes for enrollment, heartbeat, and server-authenticated presence lookup. Presence routes are disabled unless `ASTRA_WORKER_PRESENCE_API_ENABLED=true`.
- Added a small client for enrollment and heartbeat. It deliberately exposes no queue-claim method and validates that the API says `can_claim_jobs=false`.
- New sessions do not enable GPU inventory, approve model profiles, bypass the Docker sandbox, or authorize generation. Existing fixed-identity worker claim routes are unchanged.
- This protocol is not yet wired into Cloudflare chat readiness or the production worker claim identity. No secrets were created, no migration was applied, no tunnel or deployment was created, and generation remains disabled.


## Owner-approved GPU gate for ephemeral enrollment — 1 December 2026

- Tightened migration 0024: enrollment codes and sessions reference an existing exact `astra_gpu_devices(host_id, gpu_uuid)` inventory row.
- Enrollment-code issuance requires that GPU to be owner-enabled, freshly observed (within 30 seconds), and not quarantined.
- Code redemption repeats the same checks under a row lock, so disabling or quarantining a GPU after code issuance prevents enrollment.
- Presence cannot insert a GPU, enable it, clear quarantine, approve a model profile, or authorize queue claims.
- Migration 0024 remains unapplied and depends on migration 0015 being applied first.

## Recovery checkpoint — 2 December 2026

- Re-verified PR #20 and branch `feature/astra-creative-skills`; PR remains open, draft, and unmerged.
- Identified the direct Cloudflare image detour in commit `5e8eba1383`. Restored the natural-language image route to `buildImageQueueAction(...)` followed by the authenticated private queue proxy. Restored the matching queue integration tests and safety assertions.
- Removed the Cloudflare image provider selection from the preview Wrangler config and set preview `ASTRA_CREATIVE_ENABLED = "false"`. Video remains disabled. No implicit provider fallback was added.
- The existing Cloudflare provider adapter remains in the provider registry for compatibility/tests, but it is not selected by the checked-in preview configuration.
- No Worker deployment was performed as part of this recovery. The previously deployed preview Worker may still be running its earlier configuration until an explicitly approved preview redeployment. Production was not touched.
- No Supabase migration, secret, billing setting, model download, GPU registration, or generation activation was performed.
- The private queue/model-server foundation remains a code foundation, not a live inference service: no GPU host is registered, no worker has enrolled, the production Docker/GPU sandbox compatibility is unverified, no production moderation provider is approved, and the model-server image/video inference routes remain unimplemented/fail-closed.
- CI initially caught two recovery-test mismatches: the queue fixture omitted the output-moderation readiness flag, and the safety test still expected Cloudflare to be selected. Both tests/config assertions were corrected; the latest CI result must be checked before treating the recovery as verified.
- Documentation discrepancy to resolve before model qualification: `ASTRA-GPU-CAPACITY-AND-AUTOMATION-DECISION.md` describes a successful SD3.5 T4 experiment, while other checkpoints state that no model weights or real inference were completed. Treat that experiment as unverified until its output, model manifest, and run metadata are located.
- Next: verify CI, then audit the chat-side job status/rendering path and compare the queue/worker readiness contracts against the current migrations. Keep generation disabled until the actual model runtime, moderation, private media path, and worker capacity are proven.

## Image Studio private-queue integration recovery — 2 December 2026

- Restored ASTRA chat's natural-language image path to the authenticated private queue after identifying the Cloudflare FLUX detour.
- Updated Image Studio so `creativeAction.generate-image` is validated by the Worker, checked against the configured owner, moderated, matched to the explicit enabled image model catalog, quota-reserved, and submitted through `forwardQueueAction`.
- Image Studio now polls the private queue through `astra-queue-client.mjs`, retrieves the owner-authorized short-lived private asset URL, and displays the validated image type. Queue rejection releases the reserved allowance.
- Removed the Cloudflare Workers AI FLUX image adapter from `creative-providers.js`; no Cloudflare image-generation fallback remains in the provider registry. Cloudflare Workers AI remains available for ASTRA's assistant/classification functions, not as its image generator.
- Kept video generation disabled. Kept `ASTRA_CREATIVE_ENABLED` false in checked-in preview configuration. Queue/runtime/readiness gates remain fail-closed.
- Added integration tests for Image Studio owner/moderation/quota/queue behavior, unsafe prompt rejection, queue rejection/refund, and no Cloudflare image provider.
- CI on code commit `62a02d5d9d3306acf99ed4d75d01141a3f5fd42e` passed syntax, browser-chat-image, model-server, and Windows CPU jobs after the queue integration, Cloudflare image-adapter removal, editable prompts/ratios, ten-image quota migration, and pending-job recovery changes. Later commits through `6aa11e5b380011561430008fced2d191091af3d0` are documentation/checkpoint-only; their latest workflow run is still in progress.
- No Worker deployment, Supabase migration, quota change, model download, GPU registration, moderation service configuration, or generation activation was performed.
- Added repository migration `0028_astra_ten_daily_image_allowance.sql` and applied it to the connected ASTRALORE Supabase project on 2 December 2026 (Supabase migration history name `astra_ten_daily_image_allowance`, version `20261201215212`). Read-back verification confirms the function now allows up to 10 images per UTC day, retains the USD 0.30 shared estimated-spend ceiling and one-video limit, and preserves the authenticated-user ownership check. The migration does not enable generation.
- Actual inference remains blocked: the private worker has no registered/approved live GPU, the production Docker/GPU sandbox compatibility is not verified, the moderation contract has no live classifier, and the self-hosted SD3.5 runtime has not been proven in the live queue. The existing local SD3.5 model snapshot is documented under the user's Google Drive emergency backup; only a read-only preflight may be run before any further model operation. Model licence review and any live inference require appropriate adult owner review/approval.
- Next: get a fresh CI pass; inspect the actual queue/job schema against `buildImageQueueAction` and the GPU worker runtime; resolve the model/runtime and moderation readiness prerequisites without enabling generation or downloading weights.

## Live queue readiness inspection — 2 December 2026

Read-only inspection of the connected ASTRALORE Supabase project after migration 0028:

- `astra_gpu_devices`: 0 rows.
- `astra_model_resource_profiles`: 0 rows.
- `astra_worker_enrollment_codes`: 0 rows.
- `astra_ephemeral_worker_sessions`: 0 rows.
- `astra_generation_jobs`: 0 rows.
- The durable queue, GPU inventory and worker-enrollment schema are present, but no GPU/worker/model profile is currently registered or approved.
- The quota function is executable by `authenticated` and not by `anon`; its function body checks `auth.uid() = p_user_id`. The Supabase linter still reports a warning for authenticated execution of a SECURITY DEFINER function; this is an existing intentional RPC pattern with the ownership check, not a new grant to anonymous users.

## Stale preview Worker protection — 2 December 2026

- Added the versioned `GET /health/creative` endpoint, which identifies the private-queue image API without exposing secrets.
- Image Studio and clear natural-language image-generation requests verify this API version before sending a generation request. A stale preview Worker that lacks the endpoint is rejected by the browser before it can receive an image prompt, preventing accidental use of the previously deployed Cloudflare FLUX Worker.
- The health endpoint reports the creative enable flag but does not enable generation. Current checked-in preview config remains paused.
- CI for this additional compatibility guard is running; the preceding code checkpoint passed all test jobs. No Worker redeployment was performed.
