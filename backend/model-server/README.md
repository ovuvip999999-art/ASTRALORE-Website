# ASTRA Private Model Server — scaffold

This is the first deployable API-server scaffold for ASTRA's self-hosted image/video engines. It is **not an image or video model** and does not perform inference yet.

## Endpoints

- `GET /health`: reports whether model IDs are configured, without revealing secrets.
- `POST /v1/image`: authenticated image request using the contract in `backend/ASTRA-SELF-HOSTED-GENERATION-API.md`.
- `POST /v1/video`: authenticated 5-second, 480p video request using the same contract.

Both generation routes intentionally return HTTP 503. This is fail-closed behavior until a model runtime is selected, installed, license-reviewed, and tested. Setting a model ID alone does not enable generation.

## Local development

Requires Python 3.12+.

```bash
python -m venv .venv
# Windows:
.venv\\Scripts\\activate
# macOS/Linux:
source .venv/bin/activate
pip install -r requirements.txt
```

Set a development-only random token of at least 32 characters in the shell, then start the API:

```bash
# PowerShell
$env:ASTRA_MODEL_SERVER_TOKEN = "replace-with-a-long-random-development-secret"
uvicorn app:app --host 127.0.0.1 --port 8000
```

Health check: `http://127.0.0.1:8000/health`.

For a local-only test, bind to loopback as above. Do not expose this service publicly until TLS termination, network restrictions, secret management, rate limiting, request limits, monitoring, and GPU resource caps are configured.

## Runtime selection

The server currently has no model dependencies or weights. Before adding them:

1. Compare candidate image and video models for GPU VRAM, inference speed, quality, and commercial-use license.
2. Pick model versions and pin dependencies/weights by immutable version or checksum.
3. Implement a dedicated inference adapter for each model; do not load untrusted model files.
4. Add queue limits, timeouts, cancellation, concurrency caps, and output storage controls.
5. Add tests with tiny fixtures and mock inference before downloading large weights.
6. Measure GPU hours, storage, and bandwidth. Self-hosting avoids a third-party generation API, not infrastructure costs.

Do not configure the ASTRA Worker to call this server until it is deployed privately and the integration has passed end-to-end tests. The Worker-level generation pause remains active.


## Quality benchmark harness

ASTRA includes a deterministic, human-rating benchmark tool:

- `benchmark_prompts.jsonl`: initial shared prompt pack for image and video tasks.
- `quality_eval.py`: validates generation metadata and blinded reviewer scores, then calculates modality-specific weighted quality summaries.
- `test_quality_eval.py`: unit tests for scoring, video-specific temporal criteria, duplicate ratings, unknown samples, and invalid metadata.

Example (after producing benchmark outputs and collecting blinded reviewer ratings):

```bash
python quality_eval.py --runs runs.jsonl --ratings ratings.jsonl --output report.json
```

The run manifest and rating file are JSONL: one JSON object per line. Run metadata records the model revision, runtime version, seed, dimensions, generation time, peak VRAM, and output SHA-256. Ratings use a blind model label and integer scores from 1–5. Image and video use separate rubrics; video explicitly scores temporal coherence and motion quality.

The evaluator does not generate media, anonymize files, or claim statistical significance. Keep the prompt set, generation settings, and review process consistent when comparing models. Do not put private media URLs, user secrets, or personal data in benchmark manifests.

## Creative Brief Compiler

ASTRA also exposes an authenticated, provider-neutral structured brief endpoint:

- `POST /v1/brief/compile` with JSON body `{"brief": {"prompt": "...", "modality": "image"}}`.
- Optional fields: `aspect_ratio`, `style`, `subjects`, `environment`, `composition`, `camera`, `lighting`, `motion` (video only), and `negative_constraints`.
- The response includes a normalized brief, deterministic compiled prompt, schema version, and SHA-256 fingerprint.
- Unknown fields, invalid modality/ratio, duplicate list entries, and overlong values are rejected.
- The original user prompt remains first. The compiler adds only explicitly supplied fields and does not invent scene details.

This is a deterministic structured-input compiler, not an LLM parser or a guarantee of better model output. It does not call a generation model and can be tested without GPU hardware.

Example:

```json
{
  "brief": {
    "prompt": "A lone explorer at the edge of an ancient observatory",
    "modality": "image",
    "aspect_ratio": "16:9",
    "style": "hand-painted cinematic illustration",
    "lighting": "warm light from a low sun",
    "composition": "wide establishing shot"
  }
}
```

## Explicit model capability registry

ASTRA includes a server-configured model catalog and authenticated `POST /v1/models/route` preflight endpoint.

- Configure `ASTRA_MODEL_CATALOG_JSON` only in the private model-server environment.
- Each catalog entry declares a pinned model ID/revision, provider, supported modalities and aspect ratios, maximum dimensions/pixels, minimum VRAM declaration, and enabled state.
- A route request must name an exact model ID. Unknown or disabled models are rejected; there is no automatic model fallback.
- Modality, ratio, dimensions, and pixel bounds are validated before a route descriptor is returned.
- The response exposes only capability metadata, not local paths or credentials.

This is a capability/preflight decision, not proof that a GPU is available. The eventual inference worker must measure actual free VRAM and enforce concurrency/resource limits immediately before loading or running a model. No model is enabled by default, and no weights are installed by this registry.

## Generation job lifecycle contract

`job_lifecycle.py` defines the storage-neutral state machine for future asynchronous image/video jobs:

- States: `queued`, `running`, `succeeded`, `failed`, `cancelled`.
- Legal transitions are explicit; terminal states cannot be reopened.
- Duplicate same-state transitions are idempotent.
- Timestamps must be timezone-aware and monotonic.
- Successful jobs require validated output metadata, including MIME type, dimensions (maximum 16K per side / 100 megapixels), bounded size (512 MiB), and SHA-256; video also requires a bounded duration.
- Failed jobs expose only a safe machine-readable error code, not raw exception text or filesystem paths.

This is a pure contract and validator, not a durable queue or API endpoint. Production requires a transactional database/queue, ownership checks, atomic claims, worker leases, retry policy, cancellation signaling, and concurrency/resource limits. An in-memory queue must not be used as a production substitute.

## HTTP integration tests

Install test dependencies with `pip install -r requirements-dev.txt`. The CI suite uses FastAPI's TestClient to exercise actual HTTP routing, bearer authentication, brief compilation, model-catalog routing, schema rejection, health output, and the intentionally disabled image/video inference endpoints. CI also starts an isolated PostgreSQL 16 service and executes migration 0010 against it, testing queue admission/idempotency, atomic claims, leases, retries, completion validation, owner RLS, cancellation, and concurrent worker claims. The generation endpoints are expected to return HTTP 503 until reviewed runtimes are installed.

### Run the checks on Windows

From PowerShell, inside `backend/model-server`:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\run-tests.ps1
```

The script creates a local `.venv`, installs only the API/test dependencies, compiles the modules, and runs the complete unit/HTTP suite. It does not download model weights, use a GPU, call a paid API, or enable generation.

## Durable generation queue foundation (migration 0010)

The next queue milestone is scaffolded but **not yet active**:

- `backend/migrations/0010_astra_generation_jobs.sql` defines a private, owner-scoped job table and atomic Postgres RPCs.
- Admission is bounded to at most 2 active jobs per user and 100 active jobs globally; idempotency keys prevent duplicate submissions.
- Workers claim with `FOR UPDATE SKIP LOCKED`, short leases, unique lease tokens, heartbeats, bounded retries, and lease-expiry recovery.
- Users can read only their own job rows through RLS and request cancellation; running jobs receive a cooperative cancellation flag.
- Worker-only RPCs are granted to `service_role`; user cancellation checks `auth.uid()`.
- Output metadata has MIME, digest, dimensions, byte-size, and video-duration checks. The database cannot inspect the actual media bytes; the future worker must validate bytes/container before calling completion.
- `queue_store.py` is a server-side Supabase REST adapter. It keeps the service-role key server-only, verifies user access tokens through Supabase Auth, and uses the user's token for RLS-protected reads/cancellation.
- Unit tests use mocked HTTP; migration contract tests check the security and queue invariants; CI also starts an ephemeral PostgreSQL 16 service and executes the migration plus real queue/RLS/lease/concurrency integration tests.

**Important:** migration 0010 is a new SQL file only. It has NOT been applied to Supabase. Do not apply migrations 0008 or 0009. The queue adapter is not wired to public API endpoints, there is no worker process, and generation remains blocked. No database, Worker, or production deployment has been performed.

### Authenticated job API (disabled by default)

The private FastAPI server now mounts these routes:

- `POST /v1/jobs`: verifies the private Worker-to-server secret and the user's Supabase access token, derives the owner UUID from Supabase Auth (never from request JSON), compiles the structured brief, validates the exact enabled model against the server catalog, and submits an idempotent job.
- `GET /v1/jobs/{job_id}`: returns a job only when Supabase RLS makes it visible to the caller.
- `POST /v1/jobs/{job_id}/cancel`: calls the owner-checked cancellation RPC using the user's own access token.

All three routes require `ASTRA_QUEUE_API_ENABLED=true`, a server-only `ASTRA_MODEL_SERVER_TOKEN` of at least 32 characters, and a valid user session. The queue API flag is unset/false by default. The private API is not yet wired to the Cloudflare Worker, and no queue worker is running. There are intentionally no public worker-claim or completion endpoints yet.

## Actual media-byte validation foundation

- `media_validation.py` inspects only local files inside a worker-owned output directory; it never fetches URLs and never invokes a shell.
- Images are identified from their actual bytes, structurally verified, and fully decoded with Pillow (PNG/JPEG/WebP only).
- Videos are inspected with local `ffprobe`, restricted to `file,pipe` protocols, with a timeout and bounded JSON output (MP4/WebM only).
- Both modalities get a SHA-256 computed from the actual file bytes. File identity/size/mtime are compared before and after inspection to detect mutation during validation.
- Worker inspection limits: 512 MiB file size, 16K maximum side, 40 megapixels, and 120 seconds for video. The 40 MP worker ceiling is intentionally stricter than the database's 100 MP metadata ceiling to limit decode memory.
- Unit tests use real generated PNG/JPEG/WebP fixtures and mocked ffprobe results/failures.

This validator is not yet called by a generation worker because no worker or model runtime exists. The future worker must run media inspection in a restricted process/container, then upload validated bytes to private storage, and only then call the database completion RPC. No model generation or deployment is enabled.

## Private generated-media storage foundation (migration 0011)

ASTRA now has a server-only storage path for future validated generation outputs:

- Migration `0011_astra_private_generated_assets.sql` creates the `astra-generated-private` Supabase Storage bucket with public access disabled, a 512 MiB object limit, and PNG/JPEG/WebP/MP4/WebM MIME allowlist.
- A restrictive Storage RLS policy prevents any broader permissive `anon` or `authenticated` policy from granting access to this bucket. The private worker uses the server-side `service_role` credential.
- `asset_store.py` streams validated local files to Storage; it does not buffer full media files in memory, create public/signed URLs, or expose the service-role credential to clients.
- Object keys are deterministic owner/job/asset partitions: `{user_uuid}/{job_uuid}/{asset_uuid}.{extension}`.
- The adapter rechecks file identity, size, and SHA-256 while streaming. It uses `x-upsert: false`; an object conflict never triggers deletion of the pre-existing object.
- Migration 0010's completion RPC now requires the storage path to match the job owner, job ID, asset ID, and MIME extension before accepting success.
- Unit tests cover streaming, private headers/path, file mutation, digest mismatch cleanup, path traversal, and conflict safety. PostgreSQL CI simulates a broad permissive Storage policy and verifies the restrictive rule still blocks this bucket.

Migrations 0010 and 0011 are source files only and have NOT been applied to Supabase. There is no worker, Worker integration, signed-download endpoint, or generation runtime yet. Generation remains disabled.

## Private worker control plane

The model server now mounts a separate internal worker API:

- `POST /internal/v1/worker/claim`: atomically claims a bounded batch and returns job data plus lease tokens.
- `POST /internal/v1/worker/heartbeat`: renews a lease and reports cooperative cancellation.
- `POST /internal/v1/worker/complete`: completes only with the current lease and output metadata; the database validates the owner/job-scoped private storage path.
- `POST /internal/v1/worker/fail`: records a safe machine-readable error code and bounded retry decision.

Every route requires `ASTRA_WORKER_API_ENABLED=true` and a separate `ASTRA_WORKER_TOKEN` of at least 32 characters, compared in constant time. The worker token is distinct from the Worker-to-server token. The API is disabled by default and is intended for private server-to-server traffic only; it is not a browser API. There is still no polling worker process, inference runtime, or deployed private network. Never enable this flag on a publicly reachable server.

### Owner-authorized private asset retrieval

- `GET /v1/jobs/{job_id}/asset-url` uses the caller's verified Supabase session and RLS-scoped job lookup.
- It returns a 60-second signed URL only for a succeeded job whose stored object path exactly matches the authenticated user UUID, job UUID, asset UUID and MIME-derived extension.
- The server validates the signed URL response as a relative URL for the exact private bucket/object; it never accepts or returns an arbitrary external URL.
- The Storage bucket remains private. Signed URLs are bearer links and should not be logged or shared; no long-lived/public URL is created.

The route is part of the authenticated queue API and remains disabled by default with `ASTRA_QUEUE_API_ENABLED` unset/false.

## Fail-closed worker orchestration foundation

- `worker_client.py` is the authenticated client for the private worker API; it validates claim/lease responses and distinguishes confirmed HTTP 409 lease loss from ambiguous transport failures.
- `worker_runner.py` provides a testable orchestration loop: exact `(model_id, model_revision)` adapter lookup, heartbeat renewal, cooperative cancellation, actual media validation, requested-dimension checks, private asset upload, and lease-scoped completion/failure.
- The runner refuses to claim any jobs when its adapter map is empty. There are currently no installed or registered inference adapters, so this code cannot generate media.
- A confirmed lost lease after upload causes cleanup of the uncommitted private object. An ambiguous completion network failure does not delete the object, because the database may already have committed; orphan cleanup will require a later reconciler.
- The runner is a library foundation, not a deployed daemon. OS/container-level CPU, RAM, disk, GPU, and wall-clock limits plus process isolation are still required before running untrusted/model code.
- Added mocked adapter tests for no-adapter fail-closed behavior, exact revision matching, successful image pipeline, dimension mismatch, cancellation, safe inference errors, and lease-loss cleanup.

Generation remains disabled. No model weights or GPU runtime have been installed.

## Model artifact and license preflight

Before any inference adapter can be registered:

- Review `MODEL-CANDIDATE-REVIEW.md` for the initial image/video candidates, primary-source license notes, and upstream hardware claims.
- `runtime_manifest.py` accepts only exact model revisions (40-character commit SHA or SHA-256 revision), explicit modality/runtime, bounded capabilities, and an explicit list of artifact paths, sizes and SHA-256 hashes.
- Remote model code execution is forbidden. Model files must already exist under a dedicated model root; every file is checked for path traversal, symlinks (including parent-directory links), exact size and checksum. Verification opens each path component relative to no-follow directory descriptors and hashes the opened file descriptor, reducing symlink/path-swap races during startup.
- Limits: 50 GiB per artifact, 100 GiB total per model, at most 1,000 files, and at most 50 model entries in one manifest.
- This is preflight verification only. It does not download, load, execute, or enable a model. No runtime manifest is configured by default.

Do not accept gated model licenses, download weights, or enable inference until the full license and every model component have been reviewed, immutable revisions/checksums are recorded, and measured host resource limits are approved.

### Local artifact checksum inventory

After an account owner has independently reviewed the model's current license and weights have been placed in an administrator-controlled model directory, `model_artifact_inventory.py` can create the exact file list and SHA-256 checksums required by the runtime manifest. It does not download or execute files, and it **always writes `license_reviewed_by_owner: false`**; it cannot attest or accept a license. The manifest output must be outside the model directory and is created without overwriting an existing file.

Example (replace every placeholder with reviewed, measured values):

```bash
python model_artifact_inventory.py \
  --model-root /srv/astra/models/sd35-medium \
  --model-id stabilityai/stable-diffusion-3.5-medium \
  --revision <immutable-40-character-commit> \
  --modality image \
  --runtime diffusers \
  --license-id <reviewed-license-identifier> \
  --min-vram-mb <measured-minimum> \
  --max-width 1024 --max-height 1024 --max-pixels 1000000 \
  --output /srv/astra/manifests/sd35-medium.json
```

The inventory rejects symlinks, non-regular files, empty directories, mutable revisions, oversized files/models, and invalid runtime/capability metadata. The generated manifest must still be reviewed and the license attestation deliberately remains false until the appropriate account owner completes the review. Keep the model directory read-only after inventory; ASTRA rechecks file sizes and hashes before loading.

- `runtime_registry.py` binds verified manifest entries only to code-owned runtime factories. The manifest can name an allowlisted runtime label, but cannot import a module or select an arbitrary Python entry point.
- If no trusted factory is installed for a runtime, that model is omitted from the adapter registry; the worker therefore cannot claim jobs for it.
- Factory output must expose `generate` and report the exact model ID/revision from the verified manifest.

- Every runtime manifest entry must also include a license identifier and `license_reviewed_by_owner` boolean. The code-owned adapter registry skips any model whose owner-review attestation is not explicitly true.
- This is a project configuration gate, not legal advice or automatic license acceptance. For gated agreements, an adult account owner must read the current full terms and decide whether to accept them. ASTRA never automates license acceptance.

## Fail-closed moderation gate

- `safety_gate.py` defines an injected moderation-provider contract for both the user prompt and generated media output.
- Only an explicit high-confidence `allow` decision with a benign/none category proceeds. Block, review, malformed decisions, low confidence, invalid input, or provider outages fail closed.
- The worker runner refuses to claim any job unless both an exact-revision generation adapter and a moderation gate are supplied.
- Prompt moderation occurs before model inference; output moderation occurs after byte/container validation and before private upload.
- No moderation model/provider is installed yet. This is an interface and enforcement gate, not evidence that ASTRA currently has effective moderation coverage. A vetted provider, adversarial testing, and human escalation policy are required before enabling generation.

## Cloudflare Worker queue bridge (disabled by default)

- `backend/queue-proxy.mjs` validates a strict `queueAction` contract and forwards create/status/cancel/asset-url requests to fixed model-server routes. It never accepts a caller-supplied URL or owner UUID.
- `backend/worker.js` first verifies the caller's Supabase session, then forwards that same user access token with the server-only `ASTRA_MODEL_SERVER_TOKEN`. The server token is never returned to the browser.
- Queue creation additionally requires explicit `costAcknowledged: true` and all Worker readiness/approval flags: `ASTRA_QUEUE_API_ENABLED`, `ASTRA_MODEL_RUNTIME_READY`, `ASTRA_MODERATION_READY`, `ASTRA_WORKER_PROCESS_READY`, `ASTRA_CREATIVE_GENERATION_APPROVED`, and `ASTRA_COST_POLICY_APPROVED` must be set to `true`.
- The model server has its own independent `ASTRA_QUEUE_API_ENABLED` flag, also false/unset by default.
- These flags are deployment approvals, not automatic proof of host health. They must not be enabled until actual model, moderation and worker readiness have been verified.
- The existing direct `creativeAction` generation path still returns the fail-closed pause response before any provider call. This bridge only submits durable jobs; it does not generate media.
- No queue flags, URLs, secrets or readiness approvals have been configured, and no Worker has been deployed with this bridge. The frontend does not yet submit `queueAction` requests.


**Cost-policy clarification:** `ASTRA_COST_POLICY_APPROVED` is an explicit owner approval of a documented, measured cost policy. It does not mean self-hosted inference is inherently free; GPU hosting, storage, electricity and bandwidth may still cost money. Never enable it without an adult account owner's review of the actual budget.

## First model-specific local adapter: SD 3.5 Medium

- Added `sd35_adapter.py` using the built-in Diffusers `StableDiffusion3Pipeline` for the initial image candidate.
- The loader accepts only the exact model ID, image modality, Diffusers runtime, owner-attested license review, and a fully enumerated local model directory whose files are rechecked for SHA-256, size, and mutation immediately before loading.
- Loading uses `local_files_only=True`, `use_safetensors=True`, and required model CPU offload. It refuses to initialize without CUDA or the manifest-declared minimum free VRAM.
- Generation is bounded to 256–1024 pixels per side, 1 MP total, 10–50 steps, one image, bounded guidance, and deterministic seeds. Cancellation is checked at denoising steps.
- The adapter is available through a code-owned factory for the verified runtime registry. It is not automatically registered or enabled.
- Tests use a mocked Diffusers pipeline and fake CUDA runtime; they do not download weights or run actual inference.

The current Diffusers documentation describes three SD3 text encoders and notes that full-pipeline execution can be challenging below 24 GB VRAM; CPU offload is recommended. Treat the manifest's `min_vram_mb` as a host-specific gate that must be set after measurement, not as a universal upstream guarantee.

No SD3.5 license has been accepted, no weights have been downloaded, and no PyTorch/Diffusers GPU environment is installed. A gated license must be reviewed by an adult account owner before acceptance.

The model server independently rechecks readiness before accepting `POST /v1/jobs`. In addition to its own `ASTRA_QUEUE_API_ENABLED=true`, it requires `ASTRA_MODEL_RUNTIME_READY`, `ASTRA_MODERATION_READY`, `ASTRA_WORKER_API_ENABLED`, `ASTRA_WORKER_PROCESS_READY`, `ASTRA_CREATIVE_GENERATION_APPROVED`, and `ASTRA_COST_POLICY_APPROVED` all to be true. This server-side gate is separate from the Cloudflare Worker proxy gate. These are explicit approvals/configuration assertions, not a substitute for measured health checks; keep them false until all actual components are deployed and verified.

## First model-specific local video adapter: Wan2.1 T2V 1.3B

- Added `wan21_adapter.py` for the Diffusers-format `Wan-AI/Wan2.1-T2V-1.3B-Diffusers` candidate.
- Requires the exact model ID/revision, video modality, `wan-video` runtime, the narrow code-owned Apache-2.0 exception for that exact Wan revision (or owner review for other models), a supported CUDA precision selected by trusted image configuration, manifest-declared free VRAM, and a fully enumerated local model directory whose file hashes are rechecked before load.
- Loads the VAE in float32 and pipeline in the trusted image-selected BF16 (default) or explicitly configured FP16 mode, local-files-only and safetensors-only; configures the 480p scheduler flow shift and requires CPU offload. FP16 is not selectable by a job or browser request.
- Output is fixed at 832×480, 16 fps, one MP4; requests are bounded to 1–5 seconds and frame counts are derived as `duration_seconds * 16 + 1` to satisfy Wan's frame constraint. The worker checks actual probed duration against the requested duration within 250 ms before upload.
- Generation is bounded to 20–50 inference steps, one output, bounded guidance and deterministic seed; denoising callbacks observe cancellation.
- Added a code-owned factory for the verified runtime registry and mocked tests. No model weights or GPU runtime were downloaded/installed and no actual video inference was run.

The upstream Diffusers Wan guide reports about 13 GB VRAM for its T2V example; use a host-specific measured `min_vram_mb` rather than assuming that figure guarantees a working deployment. The original model card's 8.19 GB claim is for its upstream setup, not ASTRA's Diffusers pipeline.

## Worker bootstrap composition root

- `worker_bootstrap.py` composes the verified model manifest, code-owned adapter factories, moderation provider, private worker API client, and private asset store into a `GenerationWorker`.
- Startup fails before any queue claim if the moderation provider, queue client, asset store, applicable model licence gate, verified artifacts, or trusted adapter factory is missing.
- The bootstrap accepts factories and providers as code dependencies; it does not dynamically import modules named by a manifest or environment variable.
- Tests use temporary files and fake adapters/providers. This does not start a daemon or deploy a worker process.


## Container sandbox policy foundation

`sandbox_policy.py` builds a Docker invocation for a future model worker. It requires an administrator-pinned repository digest or immutable local Docker image ID and explicit GPU device, mounts verified model files read-only, disables networking, makes the container root filesystem read-only, drops Linux capabilities, uses a non-root UID, enables no-new-privileges, and applies Docker memory/swap, CPU, PID, shared-memory and bounded tmpfs output limits. The tmpfs output volume is capped at 512 MiB and writable only by the runtime UID.

`SandboxGenerationAdapter` delegates each generation to `DockerSandboxExecutor`, which launches the bounded Docker command, supervises the process deadline/cancellation, validates the result protocol, and confirms container cleanup. The worker runner remains the queue/lease orchestrator; model code runs in the separate container rather than inside the worker process. Unit tests cover mocked lifecycle and launch fencing. Real Docker/NVIDIA execution and host hardening still require validation on the authorized target host.

## Worker process loop

- `worker_process.py` wraps an already bootstrapped `GenerationWorker` in a graceful polling loop.
- Empty queues use a bounded idle wait; private API transport failures use capped exponential backoff; a supplied stop event allows clean shutdown.
- Unexpected programming/runtime errors are not silently swallowed and can be handled by the process supervisor.
- The loop does not create a worker, configure secrets, or deploy anything. It can only be used after `worker_bootstrap.py` has verified local models and a reviewed moderation provider.


## Isolated GPU runtime image (build definition only)

The model runtime has a separate image definition in `Dockerfile.runtime`; do not use the API-server `Dockerfile` for inference. The runtime image contains only the trusted entrypoint, manifest/registry code, code-owned SD3.5/Wan adapters, and pinned direct Python dependencies. Model weights are **not** copied into the image and must be mounted read-only at `/models`.

The base PyTorch/CUDA image must be supplied as an immutable digest reference. First verify the selected upstream image and its digest through the administrator's trusted registry process, then build:

```bash
python runtime_image_build.py \
  --base-image 'pytorch/pytorch@sha256:<verified-64-hex-digest>' \
  --tag astra-model-runtime:wan-fp16-validation \
  --wan-precision fp16
```

The helper returns the immutable local `image_id`. Use that exact ID for host preflight and local sandbox execution; the builder smoke-tests the same ID, not the mutable tag.

The build checks the PyTorch/CUDA version, installs the exact direct dependency pins from `requirements-runtime.txt`, runs `pip check`, compiles the trusted modules, and checks runtime imports. This definition has **not** been built or tested on a CUDA host yet. For a local, non-production GPU validation, the builder returns the immutable Docker image ID and the same ID is used for image inspection, CUDA preflight, and sandbox execution; no registry push is needed. For production GPU scheduling, publish through the approved registry process and use the repository-returned immutable SHA-256 digest in the model profile/queue admission path. Mutable tags and ordinary local tags are never accepted as sandbox image identities.

The parent worker supplies `python -m astra_sandbox_entrypoint`, a bounded one-job JSON request, and the GPU device. The container runs without network access, with a read-only model mount, bounded writable tmpfs output, a non-root UID, and resource limits from the sandbox policy. The API server and worker remain separate from this image.

No model weights are downloaded by this build. Do not accept model licenses, acquire weights, provision GPU compute, or enable generation without adult account-owner review of the applicable license and infrastructure costs. No deployment or generation flag is enabled by adding these files.


### Opt-in Docker host integration probe

`test_sandbox_executor_docker.py` is skipped in normal CI. It can be enabled only on an authorized Linux host with Docker, NVIDIA Container Toolkit, and an available GPU. It uses a tiny test-only entrypoint and does not load model weights or call a generation provider.

Build the fixture locally from a verified immutable Python base image; no registry push is needed for this host-only test:

```bash
docker build \
  --build-arg FIXTURE_BASE_IMAGE="python:3.12-slim@sha256:<verified-64-hex-digest>" \
  -f tests/sandbox-runtime-fixture/Dockerfile \
  -t astra-sandbox-probe:local .
docker image inspect --format '{{.Id}}' astra-sandbox-probe:local
```

Set `ASTRA_DOCKER_INTEGRATION=1`, `ASTRA_SANDBOX_TEST_IMAGE` to the exact `sha256:...` ID returned by the inspect command, and `ASTRA_SANDBOX_TEST_GPU` to the selected numeric GPU device, then run:

```bash
python -m unittest -v test_sandbox_executor_docker
```

This test exercises the real Docker CLI lifecycle, restricted GPU device request, stdin protocol, bounded stdout result, output copy, and container cleanup. It is intentionally not enabled in GitHub-hosted CI because that runner is not an authorized ASTRA GPU host. Do not provision or publish infrastructure solely for this test without adult account-owner approval.


### Read-only GPU host preflight

Before enabling a real worker on a controlled Linux GPU host, run the read-only preflight against an immutable local image ID (for local validation) or repository digest (for a production image), plus the administrator-controlled model directory:

```bash
python host_preflight.py \
  --image "sha256:<64-hex-local-image-id>" \
  --model-root "/srv/astra/models" \
  --gpu-device "0" \
  --min-vram-mb 13000
```

It checks Docker daemon availability, confirms the exact local Docker image ID or repository digest is present and verified, verifies the selected NVIDIA device has the required total and currently free VRAM, then starts a short-lived network-disabled/read-only container using only that GPU. Inside the container it verifies the pinned CUDA runtime, initializes CUDA, performs a small GPU matrix multiplication, synchronizes, and requires the exact `ASTRA_CUDA_GPU_OK` success marker. The container is removed automatically; no model directory is mounted and no model weights are loaded. This is a CUDA execution smoke test, not an inference or production-host security certification. The VRAM threshold must come from the reviewed model manifest and actual benchmark requirements; the example value is illustrative, not a recommendation for SD3.5 or Wan.


## Separate worker process and moderation service integration

The API server and generation worker are separate processes. The worker entrypoint is `worker_process.py`; it validates configuration and performs the Docker/image/GPU/model-artifact preflight before it can claim jobs. It then polls the private worker API, observes SIGTERM/SIGINT, and uses bounded idle/error backoff. It never runs database migrations or downloads model weights.

Required worker environment:
- `ASTRA_WORKER_API_URL`, `ASTRA_WORKER_TOKEN`
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `ASTRA_MODERATION_URL`, `ASTRA_MODERATION_TOKEN`
- `ASTRA_MODEL_ROOT`, `ASTRA_RUNTIME_MANIFEST_PATH`
- `ASTRA_RUNTIME_IMAGE` (immutable local Docker image ID for local validation, or repository digest for production), `ASTRA_GPU_DEVICE`
- `ASTRA_WORKER_ID`, `ASTRA_WORKER_OUTPUT_ROOT`

Optional resource settings are `ASTRA_SANDBOX_MEMORY_BYTES`, `ASTRA_SANDBOX_CPU_COUNT`, `ASTRA_SANDBOX_PIDS`, `ASTRA_SANDBOX_TIMEOUT_SECONDS`, `ASTRA_SANDBOX_OUTPUT_BYTES`, `ASTRA_SANDBOX_SHM_BYTES`, `ASTRA_WORKER_BATCH_SIZE`, `ASTRA_WORKER_LEASE_SECONDS`, and `ASTRA_WORKER_HEARTBEAT_SECONDS`. Invalid values fail startup.

### Moderation service contract

`moderation_http.py` is a bounded HTTPS transport adapter, **not a classifier**. ASTRA requires an administrator-operated moderation service implementing:
- `POST /v1/moderate/prompt` with `{"prompt":"...","modality":"image|video"}`
- `POST /v1/moderate/output` with `{"modality":"image|video","filename":"...","size_bytes":N,"sha256":"...","content_base64":"..."}`

Both routes must return exactly `{"action":"allow|review|block","category":"none|benign|...","confidence":0.0}`. ASTRA accepts only a high-confidence allow decision in the benign/none categories; all transport, response, size, timeout, review, and block cases fail closed. The service must also expose authenticated `GET /health/ready`, returning exactly `{"status":"ready","model_version":"...","capabilities":["prompt","image","video"]}`. Worker startup checks this readiness response before it can claim jobs. Requests use bearer authentication, fixed route paths, no redirects, TLS certificate verification, and bounded response sizes. Output bytes are capped at 64 MiB for this transport adapter; larger generated videos are rejected until a separately reviewed streaming moderation integration is implemented.

No compatible moderation service is currently provisioned or configured. A test fake is not a production moderation provider. The worker therefore remains blocked until the service is supplied and independently reviewed. Do not point this setting at an arbitrary public endpoint or place its bearer token in client-side code.


Run the worker only on the authorized GPU host after the external moderation service and private worker API are available:

```bash
python worker_process.py
```

The process exits with `ASTRA_WORKER_STARTUP_BLOCKED` if any required setting, model artifact, immutable image identity, Docker daemon, GPU, VRAM or moderation configuration fails validation. It emits only fixed operational status strings; detailed credentials and raw exception text are never printed. This command has not been run against a provisioned production environment.


## Digest-pinned CUDA runtime image build

The runtime image can be built and import-smoke-tested on an authorized Linux/AMD64 Docker host without downloading model weights or publishing an image:

```bash
cd backend/model-server
python runtime_image_build.py \
  --base-image 'pytorch/pytorch@sha256:c8268a92a69bd500f8be0e665b2630ee006dadaf7bfbc24249141b15ff622755' \
  --tag astra-model-runtime:validation
```

The example uses the official PyTorch Docker Hub linux/amd64 manifest digest shown on its image-layer record. Confirm it remains available from your Docker registry before building; placeholders and mutable tags are rejected. For the Wan T4 smoke profile, use the runbook's explicit FP16 setting and a manifest-appropriate VRAM threshold. The script builds without cache, disables network access for its container import smoke test, verifies the pinned PyTorch/CUDA versions and imports the trusted runtime modules, and never pushes to a registry.

A successful local build is suitable for local host-preflight and sandbox testing by the returned immutable Docker image ID; it is not a production scheduling identity. Production GPU scheduling still requires an owner-authorized registry publication and its repository-returned immutable image digest. Then run `host_preflight.py` and the opt-in Docker/GPU integration test on the target GPU host. No registry, GPU host, credentials, or paid service is assumed or invented here.


## Offline model package readiness check

After an administrator has staged model files and created a checksum manifest, run:

```bash
python model_readiness.py --manifest /secure/path/model-manifest.json --model-root /secure/path/models
```

The checker first verifies the manifest's SHA-256 inventory, then checks the expected local Diffusers package structure for the currently supported SD3.5 Medium and Wan2.1 T2V 1.3B adapter profiles. It accepts single-file or sharded safetensors layouts and requires every package file, including every shard, to appear in the checksum manifest. It reads bounded JSON metadata and checks required component/configuration files; it does not import PyTorch/Diffusers, execute model code, download weights, or perform inference.

Exit code 0 means every inspected model is structurally valid and explicitly marked as owner-license-reviewed. Exit code 2 means inspection completed but at least one model is structurally invalid or still blocked by license review. Exit code 1 means the manifest or root could not be safely inspected. A structurally valid package is not proof that its weights load, that the GPU has enough memory, or that inference will succeed; those require the isolated runtime and real-host checks.


## Internal and public job origins

The queue API supports two server-routed origins: `/v1/internal/jobs` is the internal-only route, while `/v1/public/jobs` stamps a public origin. The caller cannot set this field in the JSON body. Status, cancellation and signed-asset retrieval use matching `/v1/internal/jobs/{id}` or `/v1/public/jobs/{id}` paths and verify the persisted origin after owner-scoped lookup. Migration `0012_astra_job_access_modes.sql` must be reviewed and applied manually before using these routes with a database. It is not applied by CI or deployment automation. The public Cloudflare Worker bridge is not yet switched to the public route, and public generation remains disabled.

The origin-specific feature gates are independent: set `ASTRA_INTERNAL_QUEUE_API_ENABLED=true` only for approved internal operation, and `ASTRA_PUBLIC_QUEUE_API_ENABLED=true` only when public mode is approved. Both also require the global `ASTRA_QUEUE_API_ENABLED=true`. All flags default off; the Cloudflare queue proxy independently requires the public flag and routes only to public endpoints.


### Origin-isolated worker identities and claims

The private worker API now requires two distinct administrator-provisioned secrets: `ASTRA_INTERNAL_WORKER_TOKEN` and `ASTRA_PUBLIC_WORKER_TOKEN`. Both must be at least 32 characters and must not match. Each worker deployment continues to receive one token as its own `ASTRA_WORKER_TOKEN`; the API identifies the worker's origin by constant-time comparison of that credential. The claim request has no origin field. The server passes the authenticated origin to the origin-scoped database claim RPC, which only selects queued jobs with that persisted origin. A public worker therefore cannot claim internal jobs, and vice versa. Heartbeat/completion/failure remain lease-token-scoped. Configure separate worker deployments and secrets only after review; no secrets are created or set by this repository change.


### Database-enforced worker capacity fairness

Migration `0014_astra_worker_capacity_fairness.sql` adds service-role-only logical worker capacity settings. The default is four total concurrent jobs with public workers limited to two, leaving at least two slots unavailable to public traffic. Internal workers may use any otherwise-free slot, including idle public capacity; once public traffic reaches its cap, it cannot consume the reserved internal capacity.

Capacity accounting and claims are serialized with a transaction-scoped advisory lock before counting running jobs and selecting rows. This prevents concurrent internal/public claim requests from oversubscribing the configured logical limit. Expired leases are recovered before occupancy is counted. Administrators may adjust the singleton row's `global_slots` and `public_slots`; the database constraint requires public capacity to remain below global capacity.

These are database-enforced logical concurrency slots, not dedicated physical GPU reservations, GPU-memory isolation, autoscaling, or a guarantee of available compute. The default values are conservative placeholders and must be benchmarked against the actual host before deployment. Migration 0014 is a repository artifact only and has not been applied to Supabase. No worker process or GPU host is provisioned by this change.


### Per-process lease safety

Each worker process claims exactly one job per polling cycle and completes or safely fails that lease before it can claim another. `ASTRA_WORKER_BATCH_SIZE` is restricted to `1`; values above one fail startup. This avoids claiming multiple leases and then processing them sequentially while later lease timers expire. It also keeps one inference container active per worker process/GPU by default. Higher per-process concurrency is intentionally disabled until GPU-memory-aware scheduling and cancellation/lease supervision are implemented and benchmarked. To scale logical throughput, use separately capacity-limited worker processes/hosts rather than increasing a single process's batch size. This does not create or guarantee additional physical GPU capacity.


## GPU resource profile primitives (offline only)

`gpu_resources.py` defines validated, immutable GPU inventory observations and model execution resource profiles. Device observations use stable NVIDIA GPU UUIDs, timezone-aware timestamps, bounded VRAM values, and a freshness check. Model profiles are not schedulable until they include at least three benchmark samples and complete evidence (GPU model, driver, settings digest, and measurement timestamp); admission VRAM is the greater of the manifest minimum and measured peak plus safety headroom.

These are pure validation primitives only. They do not query a GPU, reserve VRAM, register a host, claim a queue job, or authorize inference. The database reservation/claim RPC and host inventory agent are separate future milestones. Unit tests use synthetic observations; no GPU host is required.


## GPU inventory and model resource registry (migration 0015)

Migration `0015_astra_gpu_resource_registry.sql` adds private database tables for stable host/GPU UUID observations and immutable model/runtime benchmark profiles.

- GPU observations are server-role-only, bounded, timestamped and monotonic; stale telemetry cannot overwrite a newer observation.
- Model profiles require at least three benchmark samples, immutable model revision and runtime image digest, measured peak VRAM, GPU/driver identity, settings SHA-256 and measurement timestamp.
- Recording a profile always leaves `owner_reviewed=false` and `enabled=false`. The RPC cannot approve or enable a profile.
- Both tables have RLS enabled and no direct grants, including to `service_role`; writes happen only inside fixed `SECURITY DEFINER` RPCs.
- PostgreSQL integration tests verify telemetry validation, monotonic observations and the non-approval invariant.

**This is registry storage only.** Migration 0015 does not alter the existing worker claim RPC or enforce GPU reservations yet. The current queue worker still uses the logical capacity mechanism; the physical GPU reservation + atomic claim must be implemented before any GPU-aware scheduling claim is made. Migration 0015 is a source file only and has NOT been applied to Supabase. No host agent, GPU, model, or generation is enabled.


## Atomic physical-GPU reservation RPC (migration 0016)

Migration `0016_astra_gpu_atomic_reservations.sql` introduces the first database transaction that binds a queued job to one physical GPU.

- `astra_claim_generation_job_on_gpu` serializes against the existing global capacity lock, locks the selected device row, checks its enabled state and 30-second inventory freshness, rejects quarantined devices, and enforces existing internal/public capacity.
- Admission requires an enabled, owner-reviewed model profile with at least three benchmark samples, exact model revision, exact runtime image digest, and matching GPU model/driver. Available VRAM must cover the greater of the profile minimum and measured peak plus safety headroom.
- One active reservation per GPU and one active reservation per job are enforced by partial unique indexes. The RPC claims one job and creates its reservation in the same database transaction.
- A database trigger follows job lease extensions, releases reservations on terminal/retry transitions, and places a device in quarantine after an expired worker lease.
- Reservation tables have RLS and no direct grants, including service-role table grants. Access is through the fixed claim RPC and a security-definer synchronization trigger.

**Scope boundary:** this migration introduced the database reservation primitive; subsequent source changes now route the worker API/client through the GPU-bound claim RPC and require a canonical reservation identity before inference. CI exercises the PostgreSQL reservation lifecycle with simulated GPU inventory. This is not proof of real-hardware operation: no authorized GPU host has been provisioned, and migration 0016 remains unapplied to Supabase.


## Crash quarantine hardening (migration 0017)

Migration `0017_astra_gpu_crash_quarantine.sql` replaces the initial timed quarantine with an **indefinite quarantine**. An expired database lease is not proof that a Docker sandbox stopped. The GPU therefore remains unavailable until a trusted host-side reconciliation process can verify that all containers associated with the reservation have terminated. The logical-only claim RPC is not used by the production worker route. Migration 0019 revokes execution from all runtime roles, and migration 0020 drops the function after the remaining PostgreSQL lifecycle tests were moved to GPU-backed simulated-device fixtures.

The trusted host reconciliation agent is implemented as a one-shot host process and authenticated GPU-agent API. There is deliberately no timer-based unquarantine RPC or user-facing way to clear this state. Migration 0019 revokes runtime access and migration 0020 removes the legacy SQL function after test cutover. Migrations 0017–0020 are source-only and have not been applied to Supabase.


## GPU-bound worker claim contract (source integration)

The worker control API now calls `astra_claim_generation_job_on_gpu` instead of the logical-only claim RPC. A claim requires a configured host ID + stable NVIDIA GPU UUID, and the API server binds each internal/public worker token to its own expected GPU identity (`ASTRA_INTERNAL_GPU_HOST_ID/UUID`, `ASTRA_PUBLIC_GPU_HOST_ID/UUID`). The request cannot select a different host/GPU by changing JSON. Each claim returns one job and a canonical `gpu_reservation_id`; the Python worker refuses to start inference if that identity is missing or malformed.

Model catalog entries must now include an immutable `runtime_image_digest`. Queue admission stores that exact digest in the job request so the database can match the job to the approved benchmark profile. The sandbox adapter forwards only the reservation identifier into the supervised executor, which labels each Docker container with `astra.job_id` and `astra.reservation_id`. These labels are the lookup key for future host-side crash reconciliation; lease tokens and owner/storage secrets never enter the container payload.

**Not yet production-ready:** no authorized GPU host has run the inventory publisher or container reconciliation agent against real hardware. The GPU device must already be registered/enabled and its profile reviewed/enabled by an administrator; the worker/API flags remain off. Expired leases now quarantine GPUs indefinitely. Migration 0019 revokes execution of the legacy logical-only claim RPC from public, anon, authenticated, and service_role; migration 0020 then drops the function. The obsolete Python queue-store method and owner-run PostgreSQL test path have both been removed. The historical queue lifecycle tests now use a rotating fleet of simulated GPUs and the GPU-bound claim RPC. CI verifies that the legacy function no longer exists. Do not start or enable a real worker until host telemetry, UUID-to-local-index verification, sandbox-stop reconciliation, and the atomic claim path are tested together.


## Trusted GPU host inventory + crash reconciliation (migration 0018)

Migration `0018_astra_gpu_host_reconciliation.sql` adds service-role-only RPCs to list unresolved expired reservations and record host-agent proof that their Docker sandboxes stopped. A GPU remains quarantined until **every** expired reservation for that device has been reconciled and no active reservation remains. The claim RPC is also redeclared to require exact modality + runtime image digest matches in both profile and final job selection.

`gpu_host_agent.py` is a one-shot process intended to run on the GPU host:
1. Fetch pending quarantined reservations through the separate GPU-agent API.
2. Query Docker for all containers labeled `astra.reservation_id=<id>` (including stopped containers).
3. Inspect every matching container; if any is running, leave the GPU quarantined. If Docker is unavailable or state is ambiguous, fail closed.
4. Confirm stopped state through the authenticated API, which calls the fixed reconciliation RPC.
5. Publish fresh `nvidia-smi` UUID/model/VRAM/driver observations.

The GPU-agent API uses a separate `ASTRA_GPU_AGENT_TOKEN`, `ASTRA_GPU_AGENT_HOST_ID`, and `ASTRA_GPU_AGENT_API_ENABLED=true` server configuration. The agent process uses `ASTRA_WORKER_API_URL` and `ASTRA_GPU_AGENT_TOKEN`; it must run on the same host as the Docker daemon and NVIDIA driver. Device enablement and model-profile approval remain administrator-only.

**No host is provisioned and this agent has not run against real Docker/NVIDIA hardware.** CI uses mocked commands and PostgreSQL 16. Do not enable the agent API or worker until a dedicated, authorized GPU host is available and UUID-to-local-index verification is completed.


## GPU UUID-to-index identity preflight

Before the worker can become ready, host preflight now requires `ASTRA_GPU_UUID` and queries NVIDIA with `nvidia-smi --query-gpu=index,uuid,memory.total,memory.free`. It requires the UUID reported for the configured `ASTRA_GPU_DEVICE` index to exactly match the configured stable UUID; a mismatch or malformed identity fails closed before the CUDA container probe. The preflight result includes the verified UUID. The standalone preflight CLI also requires `--gpu-uuid`.

This protects against numeric GPU indices changing their physical-card mapping after host or driver changes. It does not replace the real-host test: a permitted NVIDIA host and Docker runtime are still required to verify actual hardware behavior.


## Legacy logical-only claim retirement (migrations 0019–0020)

Migration `0019_retire_logical_only_worker_claims.sql` revokes execution of `astra_claim_generation_jobs_v2` from `public`, `anon`, `authenticated`, and `service_role`. Migration `0020_drop_logical_only_worker_claims.sql` drops the function after all PostgreSQL integration claim helpers were moved to the GPU-bound RPC. The Python `SupabaseQueueStore.claim_jobs` method and its unit-test path have also been removed; worker clients use only `claim_gpu_job`, which requires a physical host/GPU identity and a reservation UUID.

GPU-backed PostgreSQL regression coverage verifies public-capacity reservation, internal capacity use, origin isolation, lease heartbeat/recovery and quarantine, atomic single-device exclusion, concurrent claims across separate GPUs, retryable/terminal failure release, cooperative cancellation release, generic queue lifecycle, and host reconciliation. Historical queue lifecycle helpers now use a rotating simulated GPU fleet; a dedicated integration test verifies the legacy SQL function is absent after migration 0020.

Migrations 0019 and 0020 have not been applied to Supabase. No production behavior changes until an administrator separately reviews and applies the migrations.


## Exact model-runtime API smoke test

The digest-pinned runtime image build now imports the exact Diffusers APIs used by the SD3.5 and Wan adapters (`StableDiffusion3Pipeline`, `WanPipeline`, `AutoModel`, `UniPCMultistepScheduler`, and `export_to_video`) and verifies the pinned PyTorch 2.5.1/CUDA 12.4 versions. This is a network-disabled API compatibility check only: it does not load model weights or perform inference.


## Diffusers / Wan runtime compatibility correction — 28 November 2026

- Official Wan2.1 Diffusers model metadata identifies a `0.33.0.dev0` development build, while the previous runtime pinned `diffusers==0.32.2`; the old import smoke test did not assert the package version.
- Pinned the runtime to stable `diffusers==0.33.0` and made both the Docker build check and offline smoke test assert that exact version.
- Replaced the generic `AutoModel` VAE loader with the model-specific `AutoencoderKLWan` class used by the official Wan pipeline integration. The runtime smoke test now checks that exact class.
- Updated mocked Wan adapter tests and runtime-build tests. These checks still do not download weights or execute inference; a real Docker build and authorized GPU run remain outstanding.
- Primary references: official Wan2.1 Diffusers model metadata and Diffusers 0.33.0 package release. See the linked sources in the project checkpoint conversation.


## Exact model component compatibility gate

The offline model-readiness validator checks more than folder names: it verifies the `model_index.json` pipeline class and every declared Diffusers/Transformers component class against the supported SD 3.5 Medium and Wan2.1 T2V 1.3B profiles. For example, Wan requires `WanPipeline`, `UMT5EncoderModel`, `WanTransformer3DModel`, and `AutoencoderKLWan`; SD 3.5 requires its three encoder/tokenizer pairs, `SD3Transformer2DModel`, and `AutoencoderKL`. A folder with the right name but a wrong or missing class declaration is rejected.

This remains metadata-level compatibility validation. It does not validate tensor shapes, load weights, verify model quality, or establish inference readiness. Pin the exact immutable model revision in the runtime manifest before any artifact staging.


## Immutable upstream model revision pins

The offline readiness profiles now require exact upstream commit IDs:
- SD 3.5 Medium: `b940f670f0eda2d07fbb75229e779da1ad11eb80`
- Wan2.1 T2V 1.3B Diffusers: `0fad780a534b6463e45facd96134c9f345acfa5b`

A manifest referencing any other revision is rejected before package inspection. These pins identify reviewed upstream metadata snapshots, not an approval to download/use gated weights. SD 3.5's access and Stability Community License review remain separate owner/guardian decisions; `license_reviewed_by_owner` remains false by default. Changing a pin requires deliberate review of the new upstream model index, component layout, license, and immutable commit.


## Pinned model-index metadata fingerprints

In addition to immutable model commit IDs and component-class checks, the readiness validator fingerprints a canonical JSON projection containing `_class_name`, `_diffusers_version`, and every required component declaration. This projection is serialized with sorted keys and compact separators, so harmless JSON whitespace/key-order changes do not alter the digest. A changed pipeline class, component mapping, or Diffusers metadata version fails closed. The expected digests are code-owned profile constants; they are not hashes of the full upstream file bytes and do not validate model weight tensors.


## Safetensors header-only validation

Before a staged weight shard can pass model readiness, ASTRA reads only its fixed 8-byte little-endian header-length prefix and bounded JSON header. It checks duplicate JSON keys, UTF-8/JSON structure, supported dtype names, non-negative shapes, offset bounds, exact tensor byte lengths, and complete non-overlapping coverage of the tensor-data region. Tensor payload bytes are not loaded or interpreted. Sharded index JSON is checked against the exact shard filenames and tensor names found in each shard header; index and shard files must also be present in the signed manifest inventory. This is structural metadata validation, not proof that weights are numerically correct or inference-compatible.


## Aggregate metadata resource budgets

In addition to the per-file 64 MiB Safetensors header cap, model readiness now enforces a 128 MiB aggregate header budget, a 2,000,000 total tensor-entry budget, a 16 MiB per-index JSON cap, a 4,096 index-file cap, a 2,000,000 aggregate index-entry cap, and a 4,096 shard-per-index cap. Parsed shard headers are cached during one package inspection so shard-index validation does not parse the same header twice. These bounds constrain metadata processing only; they do not limit the model's tensor payload size beyond the pre-existing artifact inventory limits.


## No-follow descriptor-based metadata reads

Model config JSON, Safetensors headers, and shard-index JSON are opened through file descriptors with `O_NOFOLLOW` where supported. Validation uses `fstat` on the opened descriptor, bounded reads, and a before/after file-identity check rather than trusting a separate pathname check followed by a later reopen. The fallback path rejects a symlink before opening and still validates the opened descriptor. Regression tests cover symlinked model metadata and weight files plus duplicate JSON keys. This reduces final-component path-swap exposure; it does not make untrusted parent directories or concurrently mutable model roots safe by itself. Keep model roots owner-controlled and read-only during validation. CPU-only regression tests and the full-source compile check pass in CI; real-host filesystem and model-load validation remain separate.


## First free-compute gate: GPU preflight notebook

The repository now includes `notebooks/ASTRA_GPU_PREFLIGHT.ipynb`. It reports the interactive session's GPU model, compute capability, CUDA/PyTorch versions, bfloat16/float16 support, free/total VRAM, system RAM, and free disk. It deliberately does not download model weights, request credentials, accept a license, start a server, or upload artifacts. A successful hardware report is not proof of inference compatibility. The Wan adapter supports BF16 by default and an explicit FP16 mode selected only in the trusted runtime image. The first T4 validation runbook selects FP16; the generation request cannot change precision.

## Local immutable Docker image IDs (no registry required)

The runtime builder now reports the Docker image's immutable content ID after the build and offline import smoke test. It does not push the image:

```bash
python runtime_image_build.py --base-image 'pytorch/pytorch@sha256:<64-hex-digest>' --tag astra-model-runtime:validation
```

Copy the returned `image_id` value (exactly `sha256:<64 lowercase hex characters>`) into the host-preflight command as `--image`. For example:

```bash
python host_preflight.py --image 'sha256:<64-hex-image-id>' --model-root /absolute/path/to/models --gpu-device 0 --gpu-uuid 'GPU-<stable-uuid>' --min-vram-mb 16000
```

The preflight verifies that Docker reports the exact same `.Id` for that local image before running the isolated CUDA probe. The sandbox command builder accepts the same immutable ID for execution.

Repository references of the form `name@sha256:<digest>` remain supported and are still verified against Docker's `.RepoDigests`. Mutable tags such as `:latest`, ordinary local tags, abbreviated IDs, and malformed IDs are rejected. A local image ID is immutable identity for the locally built image; it is not a registry signature, provenance attestation, or proof that the build inputs were trustworthy. Keep the builder's digest-pinned base image and reviewed build process.

Both paths retain the existing sandbox controls: no network, read-only root filesystem, non-root UID, dropped capabilities, no-new-privileges, read-only model mount, explicit GPU device, and bounded memory/CPU/PIDs/time/output.


## Manual temporary-notebook image experiment (internal only)

`notebook_image_experiment.py` is a manual one-image experiment entry point for a temporary GPU notebook. It is deliberately **not** a queue worker: it does not poll or claim jobs, register a GPU host, expose an HTTP endpoint/tunnel, upload files, or accept public requests. It leaves the Docker worker and every production generation gate unchanged.

Before running it:

1. An authorized adult project owner must review the exact SD3.5 Community License terms and decide whether this model is permitted. The runner does not accept terms or attest review for the owner.
2. Stage the exact approved model revision locally and create the strict ASTRA manifest. The manifest must set `license_reviewed_by_owner: true` only after that owner review and must enumerate every file with its SHA-256 and byte size. The runner never downloads weights.
3. From a Colab GPU runtime, run `bash setup-colab-image-runtime.sh` in this directory. It creates an isolated Python 3.12.10 environment, installs PyTorch 2.5.1 CUDA 12.4 and the pinned `requirements-runtime.txt`, then checks the T4 and free VRAM. It installs packages only: it does not download weights, accept model terms, or generate an image. The inference runner intentionally rejects the base Colab Python 3.13 / PyTorch 2.14 / CUDA 13 environment; do not bypass that check.
4. Run from `backend/model-server` with a local, private output directory:

```bash
python notebook_image_experiment.py --manifest /path/to/model-manifest.json --model-root /path/to/verified-model --output-root /path/to/private-output --owner-license-reviewed
```

The command uses a fixed benign space-science prompt (no arbitrary prompt input before moderation exists) and is bounded to one 512×512 PNG, 20 inference steps and one seed. It verifies the artifact manifest before loading, uses the existing local-only SD3.5 adapter, decodes the output, checks dimensions, and writes a digest/runtime metadata file. The owner-review flag is an explicit confirmation, not a substitute for actual review.

This manual output has **no moderation pass and no private-storage upload**. Keep it local and unpublished. It is not a completed ASTRA job and does not justify enabling the website's image/video buttons. If the notebook runtime is incompatible or the free GPU session is unavailable, stop; do not weaken runtime, checksum, license, moderation, or production gates.


## Self-hosted text LLM runtime (llama.cpp)

The text-inference runtime is separate from the image/video scaffold above. It uses the official [llama.cpp](https://github.com/ggml-org/llama.cpp) server image and its OpenAI-compatible `/v1/chat/completions` endpoint.

Files in this directory:

- `docker-compose.yml`: CPU server, bound to host loopback only.
- `docker-compose.gpu.yml`: optional NVIDIA CUDA override.
- `.env.example`: non-secret configuration template.
- `smoke-test.mjs`: authenticated end-to-end text-generation check.

Follow the steps in `backend/model-server/README-LLAMA-CPP.md` for setup, model placement, server start, smoke test, and Preview Worker connection. This server requires a compatible GGUF model and sufficient host RAM/VRAM. It is not deployed or running as part of this repository change.
