# ASTRALORE / ASTRA — Master Project Checkpoint

**Checkpoint date:** 2026-11-28  
**Purpose:** Durable handover for future ChatGPT conversations. This file is the project resume source of truth; do not rely on chat memory alone.

## 1. Repository and active development location

- Repository: `ovuvip999999-art/ASTRALORE-Website`
- Active PR: [#20 — ASTRA V2: Skills + Image & Video Studio Foundations](https://github.com/ovuvip999999-art/ASTRALORE-Website/pull/20)
- PR state: OPEN, DRAFT, NOT MERGED.
- PR head branch: `feature/astra-creative-skills`
- PR base branch: `feature/astra-cloud-memory` (do not silently change the base).
- Last verified PR head at checkpoint creation: `e2a82aa1c8e13fe88665af6b3aa45d5b50ecb361`
- PR snapshot: 366 commits, 75 changed files.
- Keep PR #19 and production untouched unless the owner explicitly authorizes otherwise.
- Never merge, deploy, apply production migrations, enable generation, incur paid compute, or alter secrets without explicit owner approval.

## 2. Project purpose

ASTRA is the AI production system inside ASTRALORE. The long-term goal is an ASTRA-owned creative platform with:
- Image generation and video generation as separate modalities.
- A provider-independent creative API and explicit model registry.
- Structured creative briefs and repeatable prompt handling.
- Durable generation jobs, private asset storage, worker orchestration and moderation.
- Locally hosted/open model runtimes where feasible, with licensing and hardware constraints respected.
- Character/style consistency, post-processing and a blind quality benchmark.
- User-facing Image Studio and Video Studio integrated into the ASTRALORE website.

Do not describe the current scaffold as a functioning image/video generator. The interfaces and contracts exist, but real inference has not been run.

## 3. Current verified implementation

### Website / Worker
- Image Studio and Video Studio UI foundations exist.
- Skills UI supports private Markdown skill management.
- `backend/creative-providers.js` defines provider boundaries and separate image/video provider selection.
- Creative generation remains fail-closed in the Cloudflare Worker.
- Separate image/video feature flags are default-off; unset/unknown providers fail closed.
- No provider should be activated just by setting a model ID.
- Cost safeguards deliberately block generation until a reliable shared budget and all approval gates exist.

### Private model-server foundation
Located in `backend/model-server/`:
- FastAPI app, Dockerfile, requirements and README.
- Authenticated brief compiler, explicit model registry/router, job lifecycle and queue API.
- Durable queue storage contract and SQL migration 0010.
- Private media storage foundation and SQL migration 0011.
- Actual image/video byte validation foundation.
- Private worker API/client, worker runner, bootstrap composition root and graceful process loop.
- Model artifact manifest validation, code-owned runtime registry and explicit owner license-review gate.
- Prompt/output moderation interface that fails closed without a real provider.
- Local-only candidate adapters: SD 3.5 Medium image and Wan2.1 T2V 1.3B video.
- Quality evaluation harness and benchmark prompt pack.
- Docker sandbox command/policy builder in `sandbox_policy.py`.

### Crucial incomplete item
The Docker sandbox work is **policy only**. It builds a restricted Docker command/plan but does NOT launch or supervise containers, enforce wall-clock timeout, kill on cancellation/lost lease, collect bounded outputs, or isolate the current worker process. Do not enable inference until a real supervised executor is integrated and tested on the target host.

## 4. Model and licensing status

- SD 3.5 Medium and Wan2.1 T2V 1.3B are evaluation candidates, not final approved production models.
- No model weights have been downloaded or installed.
- No model license has been accepted/attested by the account owner.
- Any gated license requires adult account-owner review before acceptance or download.
- No actual GPU inference has been performed.
- No GPU host or inference daemon is running.
- Self-hosting is not assumed to be free: GPU compute, storage, bandwidth and operations can cost money.

## 5. Queue, database, storage and deployment status

- Queue migration 0010 and private storage migration 0011 exist in the branch.
- Both migrations are **NOT applied** to Supabase.
- Queue API, worker API and generation are disabled by default.
- No Worker/Pages/model-server deployment has been performed from this work.
- No production secrets or runtime flags have been configured.
- No paid AI services, billing or payment integration are authorized.
- Do not apply older/superseded migrations 0008 or 0009 without a fresh migration review; the PR notes explicitly say not to apply them.

## 6. Test status

- Last explicitly documented green model-server CI checkpoint: run #1014.
- At that checkpoint: 35 Node tests and 193 Python tests passed, including PostgreSQL 16 integration and mocked worker/model adapter coverage.
- The sandbox policy tests were included in that green run.
- CI #1014 proves policy and orchestration tests with mocks; it does NOT prove Docker execution, GPU inference, model quality or production readiness.
- Newer workflow activity at the checkpoint includes successful ASTRA Cloud Memory Validation runs on the same PR head. Those are not substitutes for the model-server test suite.
- Always inspect the latest relevant workflow runs before claiming current test status.

## 7. Immediate engineering continuation

Resume from the current branch and implement a **supervised Docker inference executor** before any model execution:
1. Inspect current `sandbox_policy.py`, `worker_runner.py`, `worker_bootstrap.py`, API contracts and tests before editing.
2. Add a parent-side executor that launches only the exact immutable image digest and explicit GPU/device configuration generated by the policy.
3. Enforce wall-clock deadline from the parent process; terminate, then force-kill if needed.
4. Support cancellation and lost-lease cleanup; never leave a detached container running.
5. Enforce no network, read-only root, non-root user, dropped capabilities, no-new-privileges, read-only model mount, bounded CPU/memory/PIDs/tmpfs and explicit GPU device.
6. Use bounded structured IPC/output collection; reject symlinks, path traversal, oversized files, unexpected file types and outputs outside the designated mount.
7. Validate actual output bytes with existing media validation before moderation and private upload.
8. Ensure the worker refuses inference unless a supervised executor, exact reviewed model runtime, moderation provider, queue, private storage and all readiness/approval/cost gates are present.
9. Add unit tests using a fake Docker client/process, timeout tests, cancellation tests, lease-loss tests, output-path adversarial tests, and an opt-in host integration test that does not run by default in CI.
10. Run the complete model-server suite and relevant Node checks; record exact workflow run IDs and commit SHA in this checkpoint.

After the executor is verified, continue with host capability/preflight, model-license review, model artifact acquisition only after owner approval, VRAM benchmarking, one-image smoke test, then one short-video smoke test. Keep each stage independently gated and reversible.

## 8. Working rules for future assistants

- Treat this file plus the current GitHub branch/PR as the durable project context.
- At the start of each new conversation, read this file, inspect the PR head, inspect the latest relevant CI, and inspect the files related to the immediate task.
- Never claim to have recovered every historical chat. The 100 conversation entries visible in the user's sidebar are not automatically readable as a single archive. Use this repository checkpoint as the durable reconstruction and ask for a specific old conversation only if a decision cannot be recovered from code/docs.
- Do not make the user repeat facts already present here.
- Work in cohesive batches, but create a Git checkpoint after each meaningful milestone. Do not do a giant unreviewed rewrite.
- Before each write, inspect the current file and branch. Keep changes on `feature/astra-creative-skills` and within PR #20 unless explicitly authorized.
- After each batch: run tests, inspect the diff, record what changed, what passed/failed, exact commit SHA, and exact next task.
- Do not claim something is saved unless a GitHub commit or other durable file confirms it.
- User owns the repository and makes final decisions. Be transparent about uncertainty and ask before irreversible or cost-incurring actions.

## 9. Resume prompt

"Continue ASTRALORE/ASTRA from `ASTRALORE_MASTER_CHECKPOINT.md` in repository `ovuvip999999-art/ASTRALORE-Website`. First verify PR #20 head and latest model-server CI. Preserve PR #19 and production. The next task is the supervised Docker inference executor described in section 7. Inspect existing code before editing, work on `feature/astra-creative-skills`, test thoroughly, and update this checkpoint with the new commit and test results. Do not deploy, apply migrations, enable generation, download weights, accept licenses, or incur costs without explicit approval."

## 10. Engineering checkpoint — supervised executor first implementation (2026-11-28)

### Commits
- `3906cec2421e90eec4c775acb2cc9815057ec8c9`: added `backend/model-server/sandbox_executor.py`.
- `f4cb970e326712415d3c26c07da149d7db6b53f7`: added `backend/model-server/test_sandbox_executor.py`.
- `2c06aaa8e795915c70d7b3d484223a8e288c1955`: updated `.github/workflows/astra-cloud-validation.yml` so the new executor and tests are included in Python compilation and unittest discovery already run by CI.
- Active branch remains `feature/astra-creative-skills`; no merge or deployment performed.

### Implemented in this batch
- Parent-side Docker CLI supervisor starts a uniquely named container without auto-removal, writes a bounded JSON request to stdin, polls for cancellation and wall-clock timeout, and removes the container afterward.
- Cleanup issues Docker kill on interrupted runs and force-removes the named container.
- Output collection uses Docker copy from the container's bounded `/outputs` tmpfs and checks for exactly one non-empty regular media file, allowed media suffix, no symlinks, bounded total bytes and bounded file count.
- Process invocation uses argument arrays, no shell, and discards container stdout/stderr to avoid unbounded log capture.
- Added deterministic fake-process tests for successful collection, cancellation, nonzero exit, pre-populated output directory, unsupported output type and invalid JSON payload.
- CI workflow compile list now includes `sandbox_executor.py` and `test_sandbox_executor.py`.

### Important limitations — not yet production-ready
- This is the first executor layer only. It is NOT yet wired into `GenerationWorker` or `worker_bootstrap.py`.
- The trusted `astra_sandbox_entrypoint` module is not yet present in the repository/runtime image. A dedicated model-runtime image containing the reviewed adapters and this entrypoint must be designed and pinned by digest before real container inference.
- The current API Dockerfile is not the GPU model-runtime image. Do not use it as the model runtime.
- The executor uses the existing policy's container command, but host bind-mount collection, Docker daemon trust, host integration behavior, timeout/lease race handling and Windows/Linux host behavior still need dedicated review and tests.
- No Docker daemon or GPU execution was run in this environment. No model weights downloaded. No inference performed. Generation remains disabled.
- GitHub Actions run `46145488449` for commit `2c06aaa8e795915c70d7b3d484223a8e288c1955` completed successfully: both `syntax` and `model-server` jobs passed, including compile and full `python -m unittest -v` discovery. Duplicate PR run `46145484297` also passed both jobs. Earlier run `46145458942` for the test-file commit also passed both jobs. The final checkpoint-only commit below triggered run `46145535179`; its syntax job passed and its model-server job was still running when last checked.

### Exact next engineering actions
1. Confirm the model-server job in run `46145535179` completes successfully; the equivalent full test suite already passed in run `46145488449` for the code/workflow commit.
2. Harden executor tests: verify Docker copy failures, symlink/path traversal behavior, output byte cap, timeout cleanup, container name handling and cleanup failures.
3. Resolve a key architecture issue: existing SD3.5/Wan adapters load and run inside the worker process. Define a strict request/response protocol and a dedicated trusted model-runtime image that initializes only code-owned model adapters from the verified model manifest, with no model downloads or remote code.
4. Wire a sandbox-backed adapter into worker bootstrap so no model adapter can execute in-process in production. Keep fake adapters available only to tests.
5. Ensure heartbeat lease loss/cancellation always terminates the named container before worker cleanup returns; cover race cases with tests.
6. Add opt-in Docker host integration tests; they must not run on ordinary CI unless a dedicated runner is configured.
7. Update this file with exact CI run IDs, final test counts and commit SHA after each batch.

## 11. Trusted runtime entrypoint — first implementation (2026-11-28)

### Commits
- `df92cacd8db7c1a105e630a30a3b2e723d04b1f1`: added `backend/model-server/astra_sandbox_entrypoint.py`.
- `bd1e45145c19be7256b2e16f86088171d8eaa4c8`: corrected Wan adapter factory name to the actual code-owned `make_wan_factory`.
- `7031f38be0f6f243f3331062c2c7c283c2693efc`: added `test_astra_sandbox_entrypoint.py`.
- `c1c7c954630ac7b323127db5db8a2a09df503a56`: added entrypoint and tests to model-server CI compile list.
- Latest branch head at checkpoint: `c1c7c954630ac7b323127db5db8a2a09df503a56`.

### Implemented
- One-job stdin JSON protocol with exact top-level field allowlist and 1 MB input bound.
- Selects exactly one model by model ID and immutable revision.
- Parses the strict model manifest and re-verifies selected model artifacts inside the container under `/models`.
- Requires owner-reviewed license attestation and uses only code-owned SD3.5 / Wan adapter factories.
- Ensures output directory begins empty and output file resolves inside `/outputs`.
- Emits only a small success filename record; errors are sanitized.
- Added protocol shape, unknown-field and model-root containment tests.
- CI run IDs for the entrypoint commits: `46147802086`, `46147815534`, `46147832270`, `46147841426`. These were queued/in-progress at checkpoint update; inspect final conclusions before claiming green.

### Important limitations
- Entrypoint is not yet connected to `DockerSandboxExecutor` payload contract. The executor currently accepts arbitrary payload dicts and does not itself ensure the required `model_id`, `model_revision`, `job`, and `manifest` fields are provided.
- The executor currently discards container stdout, so the entrypoint's structured success record is not yet consumed. Parent must capture a strictly bounded stdout protocol (or use a dedicated result file) without unbounded buffering.
- `GenerationWorker` still invokes adapters in-process. No sandbox-backed adapter is registered in `worker_bootstrap.py`.
- Runtime image build definition, pinned runtime dependencies, manifest-to-container request construction, lease-loss container cancellation, host integration tests and GPU execution are still outstanding.
- Do not deploy or enable inference. This is an entrypoint scaffold, not an operational generation runtime.

### Next actions
1. Check CI run `46147841426` and duplicates for syntax/model-server success; fix test failures.
2. Implement a sandbox adapter conforming to `GenerationAdapter` that passes only the exact job/model/revision and owner-reviewed manifest into the container.
3. Update supervisor to capture bounded stdout protocol, verify returned filename exactly matches the one output copied, and reliably kill/remove container on cancellation, timeout and lease loss.
4. Add a separate GPU runtime Dockerfile and pinned requirements; keep API Dockerfile separate. Do not include/download model weights in the image.
5. Wire sandbox adapters into `worker_bootstrap.py` as the only production path; in-process adapters must remain test-only.
6. Add tests for protocol mismatch, stdout overflow, timeouts, cancellation, lease loss, Docker cleanup errors and worker integration.

## 12. Sandbox adapter bridge — first implementation (2026-11-28)

### Commits
- `2ddb7176aea53ced2e04fabebc98a0d48e8bc9a3`: added `backend/model-server/sandbox_adapter.py`.
- `ae280291b908c661a7a4d02d275f60db299118d6`: added `backend/model-server/test_sandbox_adapter.py`.
- `d9cb8ead43a9da7791dd14e7e93709f10037528a`: included adapter and tests in CI compile/discovery.
- Branch head at this checkpoint: `d9cb8ead43a9da7791dd14e7e93709f10037528a`.

### Implemented
- Added a `SandboxGenerationAdapter` implementing the worker's generation adapter contract.
- Enforces exact model ID, immutable revision, and modality match before container launch.
- Builds the entrypoint request from a verified model record and strips host-only resolved filesystem paths from the manifest payload.
- Delegates execution to the Docker supervisor and maps cancellation, timeout and output validation failures to stable worker error codes.
- Added tests for exact manifest payload, revision mismatch refusal and cancellation mapping.
- CI now compiles and discovers the new adapter tests.

### Limitations
- The adapter is not yet wired into `worker_bootstrap.py`; bootstrap still uses in-process factories.
- Docker supervisor currently discards stdout, while entrypoint emits a small status line. Output file copy is currently the effective success signal; protocol/result matching should be hardened.
- The executor's output copy helper currently ignores Docker CLI return codes; a failed `docker cp` can be misreported later as invalid output. Fix this before host use.
- No Docker host integration or GPU inference has been run. No model weights downloaded, no license accepted, no migrations applied and no deployment performed.
- The model runtime Docker image is not yet built or digest-pinned in an actual registry.

### Next
1. Harden executor command result handling and stdout/result protocol, including copy errors, timeout and cleanup failures.
2. Wire sandbox adapter as the only production bootstrap path; ensure no in-process model factories can be selected by production worker.
3. Add GPU runtime Dockerfile and pinned dependencies, then run static image build checks only. Do not pull weights or run GPU inference.
4. Add worker integration tests proving lease-loss/cancellation stops the sandbox process and no output is uploaded after lease loss.



## 13. Supervised sandbox worker integration and executor hardening — 2026-11-28

### Commits
- `8fcd1d5ff4df7c09ba01e2859c07db77da837f70`: Docker control commands now report exit status; failed `docker cp` is rejected even if a partial file appears in the destination; successful execution requires confirmed container removal.
- `d23bd9b321447026570fcf3461e4a9328c36f738`: regression test for failed Docker copy with a partial output file.
- `881894482b57e8da2ce1fb616ce1b88c5f6d0e86`: corrected the Wan runtime entrypoint to call the actual code-owned `make_wan_factory`.
- `81b918058ddaf9a43aaed2b346d0808d32a1ee25`: regression test for Wan factory binding.
- `15e5e9db40363f9f41929a7b2c27e4b9db203a7a`: added `build_sandbox_adapter_registry`, binding verified exact model revisions only to the supervised Docker adapter and checking verified files remain under the configured model root.
- `73eb59c2de1ac65e7eead3f0f297453de8d4c859` and `aeb803eff9c975cc7d4ababf1eeca80c61ae904b`: worker bootstrap now requires a `DockerSandboxExecutor`, verifies the sandbox model mount exactly matches the host-verified model root, and registers sandbox adapters instead of loading model adapters in the worker process.
- `bcf73a98aa5710d384ad54bb1d51b6631c1f9557`: updated bootstrap tests for the supervised sandbox path.
- `c7f31c6c502f8e0d5ea6f917c1b6b90a38901849`: model container payload now excludes user IDs, lease tokens, storage paths and unrecognized request fields; only model-required generation fields cross the boundary.
- `54abb391a000e843668892783ddd147d197b41c6`: regression test verifies worker secrets and control-plane fields do not enter the container payload.
- `ed093cdfb7621ac00e164fca971f389d5926f283`: clarified the sandbox-only bootstrap test.
- Current branch head at this update: `ed093cdfb7621ac00e164fca971f389d5926f283`. PR #20 remains OPEN, DRAFT, NOT MERGED, base `feature/astra-cloud-memory`.

### Implemented
- Worker bootstrap no longer accepts arbitrary in-process model factories. The supported production route is a sandbox-backed adapter registry.
- Heartbeat cancellation and lease-loss events already feed the same cancellation event observed by the executor; the executor polls it and kills/removes the named container.
- The model container receives a minimal generation job, not the worker's lease token, owner ID or storage/control-plane metadata.
- Docker copy failures and successful cleanup failures are no longer silently treated as successful inference.
- Fixed a Wan runtime factory name mismatch that would have prevented the video runtime from initializing.

### Verification status
- GitHub Actions run `46148819094` was observed in progress at commit `54abb391a000e843668892783ddd147d197b41c6`; syntax checks had passed, while model-server tests were still running. A fresh workflow run for the latest head `ed093cdfb7621ac00e164fca971f389d5926f283` must be inspected before claiming the complete batch is green.
- No Docker host integration test, image build, GPU inference, model weight acquisition, moderation provider, deployment, migration application or generation activation has occurred.

### Remaining blockers before actual image/video generation
1. Finish bounded entrypoint result protocol: capture and validate the structured filename response and match it to the one copied output.
2. Add a separate GPU runtime Dockerfile and fully pinned compatible runtime dependencies; keep model weights out of the image.
3. Add lease-loss and cancellation integration tests that assert the Docker container is terminated before worker cleanup returns and no upload occurs after lease loss.
4. Run Docker host preflight on an authorized GPU host; verify the immutable runtime image digest and actual device/resource limits.
5. Have an adult account owner review/accept any gated model license and approve any compute/storage/bandwidth costs before acquiring weights or provisioning infrastructure.
6. Install a real reviewed moderation provider, run image and video quality/VRAM benchmarks, then perform one controlled image smoke test followed by one short-video smoke test.
7. Keep Cloudflare generation guard, queue flags, migrations 0010/0011, secrets and deployment unchanged until separately approved.



## 14. Sandbox-only bootstrap, bounded result IPC, and runtime image definition — 2026-11-28

### Additional commits
- `588e3dda46ea8e6ead6ee85042d50a3ddc02ea46` and `4b54830440880e67dbbacc1cbfce234315c385c3`: added a bounded 4 KiB JSON result protocol, drained concurrently to prevent stdout pipe backpressure, and required the reported filename to match the single file copied from `/outputs`.
- `ed0e6ba694d7bffa45e84bf734d43e19b96dc81c`: tests for filename mismatch and oversized result records.
- `46f27255492890861211442d5fe57cd8cfa5b94e`, `42ca0b75b1d6a1cf280c908175d3469f759cdef2`, `066664b4bd5af19d39f0e2fccaf204195db76b1e`, `39926c15a25865cb812866a9350c2153938c0e96`, `45e7b14ee48f2c14ce974ce3908bd63977be3474`: extracted a small standalone `runtime_errors.py` contract so the GPU runtime image does not need to import the entire API/worker dependency graph.
- `aac3be6c7cf0a302bd940c99ff72c1c10da50dae`: added the standalone error module.
- `a62609b06067836590b6a1fc8953fc3d2354741b` and `5d0484522c37e593364cca4cad5ff91dcedbd895`: added the runtime error module to CI compile coverage.
- `ba5d671dc59e3e2113c200473cf252dfd25b1c0b`: added pinned direct runtime dependency requirements.
- `ba933facc9a1a79dc317271463cde3512d31decb`: added a separate CUDA/PyTorch runtime Dockerfile that requires a digest-pinned base image, validates PyTorch/CUDA versions, installs dependencies, compiles trusted modules and imports runtime code. No weights are included.
- `4db30927ee6bbf32e838138bb8a039c8a8a17ab9`: documented the isolated runtime build and approval boundaries.
- `a6f78cf1784232d9f211791bd4f7c795ccc937cf`: clarified the sandbox-only bootstrap contract.
- `ebbc5b8f648973cc0abba65c708b3164c7f2785f` and `ad999cd676ea576f40b61a60d1aebaccdd6cf906`: added tests for sandbox mount mismatch and runtime/modality mismatch.
- Current PR head at this update: `ad999cd676ea576f40b61a60d1aebaccdd6cf906`. PR #20 remains OPEN, DRAFT, NOT MERGED, base `feature/astra-cloud-memory`.

### Verification
- CI run `46149196538` completed successfully on commit `ba933facc9a1a79dc317271463cde3512d31decb`: both syntax and model-server jobs passed; the model-server job ran 209 tests successfully, including the bounded result protocol, sandbox bootstrap integration and PostgreSQL 16 integration.
- That run's compile command did not yet include `runtime_errors.py`; the workflow compile list was corrected in `5d0484522c37e593364cca4cad5ff91dcedbd895`. The two additional regression tests were added afterward. A fresh CI run for the latest head must be checked before claiming those final additions are green.
- No Docker image build, Docker daemon host test, GPU execution, weights, model license acceptance, moderation provider, deployment or generation activation has occurred.

### Remaining work
1. Verify latest CI, including explicit compilation of `runtime_errors.py` and the newest sandbox registry tests.
2. Run a real Docker host integration test on a controlled Linux GPU host, including timeout, process cancellation, container kill/removal and output collection.
3. Verify the runtime Docker build against the selected immutable PyTorch/CUDA base digest; check exact Diffusers/PyTorch compatibility and the actual output codecs.
4. Implement or install a real reviewed moderation provider and validate its coverage before any output can be stored.
5. Add worker-level integration proving a heartbeat lease loss stops the running Docker container and prevents upload/completion.
6. Only after adult account-owner license and infrastructure-cost review, acquire local model artifacts, measure VRAM/latency, run one image smoke test and then one short-video smoke test.
7. Keep Worker generation guards, queue/worker flags, migrations 0010/0011, secrets, production and deployment untouched until explicit approval.


## 15. Opt-in real Docker host probe and final CI expansion — 2026-11-28

### Commits
- `4ee023cefe02bca28e8d49c9719ef192cf58db8b`: test-only sandbox entrypoint fixture that reads one probe request, writes one small output file, and returns the exact bounded result JSON.
- `1206bec821f9b29925b9b17a209e762f6853dc0b` and `5d7ea43b09a5e2bc88393cfc8b38e220e37e9d53`: fixture Dockerfile requires a digest-pinned Python base image and sets its import path for the supervisor's `python -m astra_sandbox_entrypoint` command.
- `9857fc99754b25081ce81a46c773e30d8dbfd32a`: added `test_sandbox_executor_docker.py`, skipped unless `ASTRA_DOCKER_INTEGRATION=1`, requiring an immutable fixture image digest and explicit numeric GPU device.
- `8ec170aa06c63060952db1765d55e1cd31ba0860`: added the opt-in host test to CI compile coverage.
- `f20800707f714dab72b534261e53e3f08fecc1b3`: documented fixture build and opt-in host test procedure.
- Current PR head at this checkpoint: `f20800707f714dab72b534261e53e3f08fecc1b3`; PR #20 remains OPEN, DRAFT, NOT MERGED, base `feature/astra-cloud-memory`.

### Verification
- CI run `46149455970` completed successfully at checkpoint `210dea279be17ee7d1f88115c66c08ca99684279`: syntax and model-server jobs passed; model-server reported 209 tests passing. It included sandbox bootstrap, bounded stdout/result matching, secret stripping, and PostgreSQL 16 integration.
- Runs `46149596427`, `46149600593`, and `46149615000` were observed in progress after adding the opt-in host fixture, its test module, and expanded compile list. Inspect the newest run before claiming the latest additions green.
- The opt-in Docker test is intentionally skipped in ordinary CI and has not been run against a real Docker/NVIDIA GPU host.
- Runtime Dockerfile has not been built. The selected PyTorch base image digest has not been supplied or verified. No weights, license acceptance, GPU host, moderation provider, deployment, production flags, or database migrations have been configured.

### Current technical state
- Worker bootstrap now requires the supervised Docker executor and never accepts arbitrary in-process generation factories.
- Lease heartbeat cancellation/loss is propagated through the worker cancellation event to the executor's container-kill path; worker checks lease loss before storage/completion.
- Container stdout is drained concurrently with a 4 KiB cap and parsed as exact JSON; returned filename must equal the single validated copied file.
- Model request payload excludes owner IDs, lease tokens, storage paths and unrecognized fields.
- Model runtime source is separated from the API/worker dependency graph through `runtime_errors.py`; a separate digest-pinned-base Dockerfile and pinned direct dependency list exist.
- Remaining blockers are real host/GPU integration, exact runtime dependency validation, real moderation-provider deployment, owner license/cost approval, model artifact installation and controlled inference benchmarks.


### Latest verification — 2026-11-28
- PR workflow run `46149619291` completed successfully on commit `f20800707f714dab72b534261e53e3f08fecc1b3`: both `syntax` and `model-server` jobs passed.
- The model-server job compiled `runtime_errors.py` and `test_sandbox_executor_docker.py`, then ran 212 tests successfully; the opt-in Docker/GPU host test was correctly skipped because no authorized GPU host was configured (`OK (skipped=1)`).
- This validates the Python contract/unit/integration suite and PostgreSQL 16 tests. It does not validate an actual Docker runtime host, CUDA image build, GPU inference, model quality, license acceptance, moderation provider or production deployment.
- The workflow run for the subsequent checkpoint-only commit is not needed to establish the code/test result above; latest verified code commit remains `f20800707f714dab72b534261e53e3f08fecc1b3`.


## 16. Lease-loss container termination regression — 2026-11-28

- Commit `3b8f953e86d82e7fdf4636174a06a38937b1a684`: added a worker-level test using the real `SandboxGenerationAdapter` and `DockerSandboxExecutor` with a deterministic fake Docker process. A heartbeat lease-loss error sets cancellation; the executor sends Docker kill/removal; the worker performs no output upload, no completion and no stale-lease failure write.
- PR CI run `46149780292` completed successfully on commit `3b8f953e86d82e7fdf4636174a06a38937b1a684`: both syntax and model-server jobs passed. The model-server suite ran 213 tests successfully, with one expected skip for the opt-in real Docker/GPU host test.
- This verifies the lease-loss cancellation contract with a fake Docker process; it is not a real Docker daemon/GPU host integration.
- Current PR head at this test checkpoint: `3b8f953e86d82e7fdf4636174a06a38937b1a684`.


## 17. Live host preflight enforced at worker startup — 2026-11-28

### Commits
- `c5021655dce24e2990e5fe971325086b3250f8d6`: added `host_preflight.py`, a read-only check for Docker daemon, exact local RepoDigest match, selected NVIDIA GPU, total VRAM and currently free VRAM.
- `4ce01f21bad959d6c235ddb602c0928e205096b4`: added mocked tests for valid host, unavailable Docker, unverified image digest, missing GPU and insufficient free VRAM.
- `ed66f696dfe31d0bcebbd7a87471441f4f1675d1`: added host preflight module/tests to CI compile and test discovery.
- `5ce77d59bc191fe8611f96bd21c5844c48fd0981`: documented the read-only host preflight command.
- `8a1ee9025a4406c4ddf5da50677bff07dcc0efc6`: worker bootstrap now runs host preflight before worker creation, using the highest minimum VRAM requirement among registered owner-reviewed models.
- `81cd8ee3de1995727c19491b465d9702306b671e`: tests patch the host probe for deterministic bootstrap tests and verify startup refuses a failed host preflight.
- `c391bc9deb68a8410f965a9ad63d351ef3c63135`: cleaned up test mock imports.
- Current code/test head at this checkpoint: `81cd8ee3de1995727c19491b465d9702306b671e`.

### Verification
- CI run `46150005404` passed syntax and model-server jobs on `c391bc9deb68a8410f965a9ad63d351ef3c63135`: 218 tests passed, with one expected opt-in Docker/GPU host-test skip. This included all mocked host-preflight tests.
- An intermediate run `46150069459` failed because the bootstrap success test had not yet mocked the newly required host preflight. The test was corrected in `81cd8ee3de1995727c19491b465d9702306b671e`.
- PR CI run `46150085499` passed both jobs on `81cd8ee3de1995727c19491b465d9702306b671e`: 219 tests passed, one expected opt-in host-test skip.
- Worker bootstrap now fails closed if Docker is unavailable, the exact digest-pinned runtime image is absent, the selected NVIDIA device is unavailable, or free VRAM is below the registered model's manifest requirement.
- No actual GPU host preflight has been executed. CI uses mocks. No model weights, accepted licenses, moderation provider, deployment, production flags or database migrations have been added or enabled.


## 18. HTTPS moderation transport and environment-driven worker process — 2026-11-28

### Commits
- `9ed53f6a952e7108f3e63aebd5bfd9be668b55ee`: added `moderation_http.py`, an HTTPS-only authenticated transport adapter for prompt and generated-media moderation. It uses fixed routes, no redirects, TLS verification, bounded request/response sizes, and a strict decision schema. Generated-media payloads are capped at 64 MiB.
- `152d6ee2a5b30cd776264ae95c6c5487672ad2b0`: tests prompt/output requests, integrity metadata, invalid config, transport failure and fail-closed SafetyGate behavior.
- `012a09f50136359e62d95f47c981d7b271c2e853`: added moderation and worker process modules/tests to CI compile coverage.
- `38de95046aa8b17569e2f418f14c9dc14c9da08e`: documented the worker environment and external moderation service contract.
- `b7f9117cd667de4e4d07c30c41983c3125c26659`: added authenticated `GET /health/ready` validation; the moderation service must report prompt, image and video capabilities.
- `b115ed6f7430d513ebdce54ce0ef236889195d8d`: tests for moderation readiness and required modality coverage.
- `9a1e29e1c23aefbb997992b24661fc3a359a4695`: completed the existing `worker_process.py` as an environment-driven process entrypoint; validates all required settings, reads a bounded non-symlink manifest, constructs private API/storage clients and Docker sandbox, checks moderation readiness, then delegates to the fail-closed worker bootstrap. Added graceful SIGTERM/SIGINT shutdown and bounded polling/backoff.
- `655e98bd9d0568dcfd71182b7bce18d9ce4bc176`: tests manifest safety, incomplete configuration and verifies moderation readiness is checked before worker construction.
- `2f4e69a537820c54e1bd318a122a90f1ef2944f9`: documents the mandatory moderation readiness endpoint and the worker launch command.
- Current PR head: `2f4e69a537820c54e1bd318a122a90f1ef2944f9`. PR #20 remains OPEN, DRAFT, NOT MERGED, base `feature/astra-cloud-memory`.

### Verification
- CI run `46151487107` completed successfully on the current head `2f4e69a537820c54e1bd318a122a90f1ef2944f9`: syntax and model-server jobs passed; 230 tests passed with one expected skip for the opt-in real Docker/GPU host test.
- The suite covers the new moderation readiness contract and environment-driven worker bootstrap with mocks. It does not prove a real moderation classifier is provisioned, reachable, or accurate.
- The HTTPS adapter is transport only, **not a moderation model**. An administrator-operated compatible service is still required. Generated media above 64 MiB is not supported by this transport adapter and fails closed; a reviewed streaming integration is needed for larger video.
- `python worker_process.py` is now a real process entrypoint in code, but has not been run on a provisioned host because no approved service credentials, GPU host, runtime image or model artifacts are available.
- No model weights were downloaded; no license terms accepted; no GPU compute provisioned; no migrations applied; no API generation flags enabled; no production deployment performed.

### Next engineering work
1. Add an independently reviewable moderation-service implementation or select and validate an approved existing service. Do not treat a fake or the HTTPS transport adapter as moderation.
2. Build and verify the dedicated GPU runtime image on a controlled host using a verified immutable base digest; verify actual pinned PyTorch/Diffusers/Wan imports and codecs.
3. Run the opt-in real Docker/GPU host probe; test cancellation, timeout, container cleanup and output transfer on a real Docker daemon.
4. Validate model artifact layout, checksums and the exact SD3.5/Wan adapter compatibility with actual local weights only after appropriate adult account-owner license review.
5. Run a controlled image smoke test, then a short-video smoke test and the existing blinded quality benchmark.
6. Only after those gates pass should API routes, queue admission and deployment be considered. Keep PR #20 unmerged and production unchanged until explicit approval.


## 19. Fail-closed heartbeat and worker-loop recovery — 2026-11-28

### Commits
- `226bfec3c851e91b8f278f34d8ee30313a717ce4`: worker heartbeat loop now treats any exception as uncertain lease ownership, sets the lease-lost and cancellation events, and returns. This ensures a container is terminated rather than continuing inference if the heartbeat path fails unexpectedly.
- `06f5d777cb59e46e8e4f144e9a7990d3588fc563`: worker process now catches unexpected polling exceptions, emits only a fixed safe status string, and applies bounded exponential backoff.
- `c734a31b6d65d29d5116edbb015462fca6e738ee`: removed obsolete worker-client exception import.
- `3ca41d7e7010b7c289745c5c5d5a0f70f5bdeb31`: worker integration regression test now injects an unexpected heartbeat failure and proves container termination and no upload.
- `3eeaf46a7d8e55742b1375cee9365ffdd0a86315`: test worker-loop recovery from unexpected exceptions without leaking exception details.
- `25fcc899618069e1b9883e4d3c37168a22115cbc`: removed unused worker-runner exception import.
- `87518ee8567c461e4c87c27dad4c04b1071dee26`: retained fatal validation for an invalid processed-job count outside the transient-error recovery block.
- Current PR head at this verification: `87518ee8567c461e4c87c27dad4c04b1071dee26`.

### Verification and correction
- CI initially failed on `3eeaf46a7d8e55742b1375cee9365ffdd0a86315` because the broad recovery handler also swallowed a programming-contract error for an invalid processed-job count. The check was moved outside the transient-exception handler in `87518ee8567c461e4c87c27dad4c04b1071dee26`.
- CI run `46151755290` passed both syntax and model-server jobs on `87518ee8567c461e4c87c27dad4c04b1071dee26`: 231 tests passed, one expected opt-in Docker/GPU host test skipped.
- This verifies mocked cancellation and error recovery. Real Docker daemon, GPU host, moderation service, and inference remain untested.

### Current gate
- The worker process and fail-closed safety plumbing are now connected in code, but ASTRA is not yet ready to generate media. A compatible real moderation service, digest-verified GPU runtime image, authorized GPU host, model artifacts, and owner-reviewed model licenses are still missing.


## 20. Sandbox adapter integration confirmed and latest PR verification — 2026-11-28

### Integration status confirmed from current branch
- Re-inspected `sandbox_adapter.py`, `worker_bootstrap.py`, `worker_runner.py`, `sandbox_executor.py`, `astra_sandbox_entrypoint.py`, and `sandbox_policy.py` at PR head `b1c41232bfe8a78d6cee7919e46fa17da7593e78`.
- The worker is no longer using an in-process model adapter: `worker_bootstrap.py` builds the `SandboxGenerationAdapter` registry, which invokes the supervised `DockerSandboxExecutor`.
- The executor drains stdout concurrently with a 4 KiB cap, parses the exact success JSON contract, copies exactly one allowed output, and requires its filename to match the runtime-reported filename.
- The trusted container entrypoint verifies the selected model/revision and artifact manifest, invokes only code-owned SD3.5/Wan factories, and emits the bounded result protocol.
- The Docker command enforces no network, read-only root, non-root UID, dropped capabilities, no-new-privileges, resource bounds, read-only model mount, selected GPU and bounded output tmpfs.
- Lease-loss cancellation reaches the sandbox executor; regression tests verify container termination and no stale-lease upload/completion.
- This closes the earlier checkpoint's stated gap that the worker invoked adapters in-process. Earlier sections are historical; this section records the corrected current state.

### Latest CI
- PR workflow run `46151845899` completed successfully on current PR head `b1c41232bfe8a78d6cee7919e46fa17da7593e78`; both `syntax` and `model-server` jobs passed.
- The preceding code-verification run `46151755290` passed 231 Python tests with one expected skip for the opt-in real Docker/GPU host test. The later `b1c41232` commit updates checkpoint documentation only.
- CI remains mocked/hosted test coverage. It does not build the digest-pinned CUDA runtime image, connect to a real GPU Docker host, provision a real moderation classifier, download/verify real model weights, or perform actual inference.

### Remaining gates before first real media
1. Provision/authorize a suitable GPU host and perform Docker/NVIDIA host preflight.
2. Select and provision a real moderation classifier/service implementing the existing authenticated contract; transport-only code is not a classifier.
3. Complete model licence review with the appropriate account owner, then install exact local SD3.5 and Wan2.1 artifacts and verify checksums/layout.
4. Resolve the immutable PyTorch CUDA base-image digest, build the runtime image, and validate pinned imports/codecs on the actual host.
5. Run and inspect the first SD3.5 image; fix any runtime, VRAM, codec or output issues.
6. Run and inspect the first Wan2.1 five-second 832x480 video; current moderation transport has a 64 MiB output payload cap, so larger clips fail closed until a streaming moderation path is available.
7. Only after both smoke tests pass, run the blinded quality benchmark and consider UI/queue activation. Keep generation flags off, migrations unapplied, PR #20 unmerged, and production untouched until explicit owner approval.

### Current status
- Software orchestration and sandbox protocol are integrated and CI-verified.
- Real-host/runtime/model/moderation/inference validation is still outstanding. Do not claim ASTRA has generated an AI image or video until real media files have been produced and inspected.


## 21. Runtime image build automation and base-image pin — 2026-11-28

### New implementation
- Added `runtime_image_build.py`: validates a strict immutable `repository@sha256:<64 hex>` base reference and safe local tag; builds the CUDA runtime for linux/amd64 with Docker, no cache, and the selected pinned base; then runs a network-disabled, read-only import smoke test for PyTorch, Diffusers, Transformers and the trusted ASTRA entrypoint.
- The script never downloads model weights, pushes an image, provisions services, or runs generation. It returns `registry_digest: not_published` explicitly; a local build is not treated as a deployable immutable registry image.
- Added five unit tests for build command shape, immutable digest enforcement, invalid tags, smoke-test output validation, and sanitized Docker failures.
- Added the script to CI compile checks and documented the local build workflow in `backend/model-server/README.md`.
- Pinned the documented PyTorch base to the official PyTorch Docker Hub linux/amd64 manifest digest `sha256:c8268a92a69bd500f8be0e665b2630ee006dadaf7bfbc24249141b15ff622755` (repository-only digest reference, as required by ASTRA's image reference validator).

### CI debugging
- The first CI run exposed that the test fixture used a tagged image reference, while ASTRA's immutable-image validator intentionally accepts repository@digest without a tag. Corrected the fixture and documented reference to digest-only form.
- CI on the latest branch head must be checked before reporting the new tests as passing; prior failed run is a diagnosed test-fixture mismatch, not concealed.

### Remaining real-host gates
- No Docker runtime image has yet been built in this environment. This repository tool session does not expose a GPU host or Docker daemon for a real build.
- After local image build/import smoke test, an authorized owner must publish the image to a selected registry and record its resulting digest; then perform GPU host preflight and the opt-in Docker lifecycle probe.
- Real moderation classifier, owner-reviewed model license/artifact manifest, actual model weights, first image inference, and first video inference remain outstanding.
- Do not enable generation, apply migrations, publish/deploy, or merge PR #20 without explicit owner approval.


## 22. In-container CUDA execution preflight — 2026-11-28

### Implementation
- Extended `host_preflight.py` beyond host-level `nvidia-smi` visibility. After confirming the Docker daemon, exact local image digest, selected host GPU and total/free VRAM, preflight now runs a short-lived container from that exact digest with only the selected GPU exposed.
- The probe uses `--network none`, a read-only root filesystem and a bounded temporary filesystem. It mounts no model directory and loads no model weights.
- Inside the container it checks the pinned CUDA runtime version, verifies CUDA is available and exactly one selected GPU is visible, checks device memory against the declared threshold, allocates CUDA tensors, performs a matrix multiplication, synchronizes the device, and requires the exact `ASTRA_CUDA_GPU_OK` marker.
- Container startup, CUDA initialization, kernel execution, or marker failures are surfaced as the sanitized `CUDA_CONTAINER_PROBE_FAILED` status. The container is automatically removed.
- Expanded `test_host_preflight.py` with command-shape/success assertions and negative tests for missing success marker and container execution failure.
- Updated the model-server README to distinguish this CUDA execution smoke test from actual model inference and from a production security certification.

### Verification state
- CI run `46154139428` completed successfully on this implementation sequence: both `syntax` and `model-server` jobs passed; the model-server suite ran 238 tests with one expected opt-in Docker/GPU host test skipped. This verifies mocked command construction and fail-closed behavior, not real GPU execution.
- Tests use mocked Docker/NVIDIA command runners in hosted CI. They verify command construction and fail-closed behavior, not an actual GPU device.
- The real CUDA container probe still requires an authorized Linux host with Docker, NVIDIA Container Toolkit, and the final digest-pinned ASTRA runtime image.

### Remaining gates unchanged
- No actual CUDA host has been exercised in this session.
- No model weights downloaded or licensed, no real moderation classifier provisioned, no image/video inference run.
- Generation remains disabled; no paid compute or external registry push; no migrations, deployment, or PR merge.


## 23. Local model artifact checksum inventory — 2026-11-28

### Implementation
- Added `model_artifact_inventory.py` to inventory model files already staged in an administrator-controlled directory. It computes deterministic SHA-256 hashes and exact byte sizes, sorts relative paths, and applies the same file-count and size ceilings as `runtime_manifest.py`.
- Rejects symlinks, non-regular files, empty directories, mutable model revisions, invalid model/runtime/capability metadata, oversized files/models, and output paths inside the model directory.
- Output is created exclusively and never overwrites an existing manifest. The generated JSON is validated through the existing `load_manifest_json` schema before writing.
- Critically, the tool always sets `license_reviewed_by_owner=false`. It never downloads weights, executes model code, or accepts/attests a license.
- Added `test_model_artifact_inventory.py`, included both tool and tests in CI compile checks, and documented the local inventory workflow in the model-server README.

### Verification state
- The new inventory implementation and tests are committed on `feature/astra-creative-skills`.
- CI run `46154608607` completed successfully on the checkpoint commit containing the inventory implementation: both `syntax` and `model-server` jobs passed; 244 Python tests passed with one expected opt-in Docker/GPU host test skipped. The six new inventory tests passed.
- Tests use small local fixture files; they do not inspect real SD3.5/Wan weights or perform inference.

### Remaining external gates
- A model directory must first be supplied by an appropriately authorized account owner after reviewing current model terms and deciding whether to obtain the weights.
- The inventory only creates hashes and metadata. The license attestation must remain false until owner review is genuinely complete.
- GPU runtime, moderation service, first image inference, and first video inference remain outstanding. Generation flags stay off.


## 24. Descriptor-based model artifact verification — 2026-11-28

### Security hardening
- Replaced path-based artifact hashing in `runtime_manifest.py` with descriptor-relative traversal. The verifier opens the model root and every parent directory with no-follow directory flags, then opens the final file with no-follow semantics.
- Hashing is performed through the opened file descriptor, not by reopening a pathname after symlink checks. The verifier checks regular-file type, bounded size, SHA-256, and stable device/inode/size/mtime before and after hashing.
- Added regression coverage for a symlinked parent directory, complementing existing missing-file and final-component symlink tests.
- Updated README to explain the reduced symlink/path-swap race exposure.

### Verification state
- CI run `46155495457` completed successfully on this hardening checkpoint: both `syntax` and `model-server` jobs passed; 245 Python tests passed with one expected opt-in Docker/GPU host integration test skipped. The new symlinked-parent regression test passed.
- This is startup-time artifact verification hardening. It does not replace read-only model mounts, administrator-controlled model directories, or host isolation.

### Remaining external gates unchanged
- No actual GPU runtime host, model weights, accepted/reviewed model license, moderation classifier, image inference, or video inference is available in this session.
- Generation remains disabled; no paid compute, registry push, migrations, deployment, or merge.


## 25. Offline model package readiness validator — 2026-11-28

### Implementation
- Added `model_readiness.py`, a no-download, no-model-import structural checker for the pinned SD3.5 Medium and Wan2.1 T2V 1.3B adapter profiles.
- It first validates the runtime manifest and SHA-256 artifacts using the descriptor-based verifier, then checks the expected Diffusers pipeline class, component directories, required JSON configs, tokenizer metadata, and core safetensors files.
- The report distinguishes structural validity from owner license review and inference eligibility. It always reports `inference_performed=false`; this tool does not load PyTorch/Diffusers, execute model code, download weights, or claim successful inference.
- Added six tests covering both model layouts, missing components, wrong pipeline metadata, checksum verification, sharded weights, exact manifest coverage, and the license-review gate.
- Checked the official Hugging Face model cards/repository listings: Wan's Diffusers transformer can use two safetensors shards plus an index, so the validator now detects safetensors by component rather than requiring one fixed shard filename. SD3.5's official model card documents the Diffusers component layout and gated access. The validator remains structural and does not fetch gated files.
- The first CI attempt exposed a fixture issue: direct unit tests passed unverified manifest entries to a function that expects verifier-enriched entries. Updated fixtures to call the checksum verifier first; the corrected current head still needs a fresh CI result.
- Updated the model-server README and CI compile/test list.

### Verification and limits
- The new validator uses tiny synthetic fixtures. It has not inspected real SD3.5 or Wan weights, and its structural profiles must be checked against the exact immutable model revisions chosen by the owner before production staging.
- A structurally valid report is not a substitute for actual model loading, CUDA inference, quality benchmarking, moderation, or deployment readiness.
- Generation remains disabled. No model downloads, GPU hosting, registry push, paid service, migration, deployment, or PR merge occurred.


## 26. Zero-budget dual-mode delivery plan — 2026-11-28

- Confirmed product direction: ASTRA will support both internal ASTRALORE production and a future public generation mode, sharing the trusted worker/safety pipeline while separating permissions, identity, quotas, and access.
- Added docs/ASTRA_ZERO_BUDGET_ROADMAP.md with staged rollout gates: offline architecture, internal-only inference experiment, public-mode readiness while disabled, and a limited public pilot only after stable permitted compute exists.
- The roadmap explicitly treats free notebook GPUs as interactive development resources, not permanent production servers. It prohibits assuming free-tier uptime, unlimited capacity, paid services, or public notebook tunnels.
- Model downloads and licence acceptance remain blocked pending owner review and an appropriate legal review. SD3.5 and Wan remain candidates pending exact immutable revision and package validation.
- Moderation classifier evaluation, fail-closed behavior, separate public quotas, private assets, abuse controls, and a global kill switch are required before public activation.
- Profit is not guaranteed by a zero-budget build; compute, storage, bandwidth, moderation, support, and compliance costs must be measured before any commercial launch.
- During CI review, found a test bug: the manifest-inspection test serialized verifier-enriched file records (which contain internal resolved-path fields) as raw manifest entries. Corrected the fixture to serialize only the three schema fields path, sha256, and size_bytes. CI run #1258 passed both jobs; the current roadmap/checkpoint head was also verified by run #1262, with 251 Python tests passing and one expected opt-in GPU test skipped.
- No real model weights, GPU host, moderation classifier, inference, public service, paid service, deployment, or merge has been activated.


### Model readiness fixture correction — CI verified
- CI run `46158830839` passed both `syntax` and `model-server` jobs on commit `e9557ae6f14be12069128c3004910b0d0100bdbe`.
- The initial run exposed one test-fixture issue: the fixture serialized verifier-enriched top-level model fields into the strict public manifest. The test now serializes only the exact manifest schema fields, including the exact `path`, `sha256`, and `size_bytes` file records.
- Python model-server suite: 251 tests passed; one expected opt-in GPU test skipped. The model-readiness checksum/structure test passed.
- This verifies synthetic fixtures only. No real model packages, weights, GPU inference, moderation classifier, deployment, or public generation were provisioned.


## 27. Internal/public generation job access-mode foundation — 2026-11-28

### Implemented on PR #20
- Added unapplied migration `0012_astra_job_access_modes.sql`: existing rows default to `internal`; new rows carry a constrained `request_origin` of `internal` or `public`.
- Added a service-role-only `astra_enqueue_generation_job_v2` RPC. It requires an explicit origin, includes origin in idempotency matching, enforces a separate per-user active-job cap (2 internal, 1 public), and retains the global 100-job ceiling.
- Updated the queue-store adapter to call the v2 RPC with an explicit origin. The API exposes explicit `/v1/internal/jobs` and `/v1/public/jobs` route families; origin is taken only from the path segment, never from request JSON or a query parameter. Matching origin-specific status/cancel/asset URL routes are available under `/v1/public/jobs/{job_id}`; legacy routes remain internal.
- User status and asset lookups now retrieve the persisted origin and reject cross-mode access as not found. Cancellation first checks the same owner-visible origin before invoking the existing owner-scoped cancellation RPC.
- Added API, queue-store, migration-contract, and PostgreSQL integration coverage for origin stamping, origin mismatch, and the separate public active-job cap.

### Safety and verification limits
- Migration 0012 is a repository artifact only; it has NOT been applied to Supabase. No secrets, routes in the public Cloudflare Worker, feature flags, deployment, or generation settings were changed.
- The existing worker can continue claiming both origins through the shared queue. Worker-side prioritization/fairness and a distinct internal service identity remain follow-up work; this milestone does not claim complete end-to-end isolation from a compromised shared credential.
- CI must pass against the new migration and route changes before this milestone is considered verified.

- Follow-up hardening: added independent `ASTRA_INTERNAL_QUEUE_API_ENABLED` and `ASTRA_PUBLIC_QUEUE_API_ENABLED` gates in addition to the global queue flag. Both origin modes remain disabled unless their own server-side flag is explicitly true; the public Worker proxy also fails closed unless its public-mode flag is enabled. Tests cover public-mode default-off behavior.
- The Cloudflare queue proxy now uses only `/v1/public/jobs` for create/status/cancel/asset retrieval. The internal legacy routes are not selected by the browser-facing Worker.

- Route-hardening correction: removed the legacy path decorators so origin cannot be overridden through a query parameter. Internal callers must use the explicit `/v1/internal/jobs` family; the Worker uses only `/v1/public/jobs`.

### Access-mode CI verification — passed
- Latest CI run `46159841216` passed both `syntax` and `model-server` jobs on commit `a5d5d7b4524d41cce802f672bbc1eeddf361b7eb`.
- Python model-server suite: 259 tests passed; one expected opt-in real Docker/GPU test skipped. PostgreSQL 16 integration executed migration 0012 and passed the new separate-origin quota/idempotency test.
- Worker proxy syntax and Node tests passed, including the public-route forwarding and public kill-switch checks.
- These are code/ephemeral-PostgreSQL tests only. Migration 0012 remains unapplied to Supabase; public/internal API flags remain unset in production; no generation, deployment, or merge occurred.


## Origin-isolated worker identity and queue claims — implementation in progress
- Worker API now authenticates two distinct server-side worker credentials and derives `internal` or `public` from the matching secret. The claim body does not accept an origin field.
- Queue-store claim calls now require an explicit origin; a new SQL migration will replace the all-origin claim RPC with a strict origin-filtered RPC. Separate worker deployments must receive separate worker tokens; this repository does not provision or set secrets.
- Verification is pending CI and PostgreSQL integration. Production credentials and migrations remain untouched.

- Origin-isolated worker claim hardening is implemented in migration `0013_astra_origin_scoped_worker_claims.sql`: the previous all-origin claim RPC is removed, and the replacement requires a valid origin and filters the locked claim selection by persisted `request_origin`. The worker API derives origin from two distinct server-side tokens; the claim request itself cannot select an origin.


### Origin-isolated worker claims — CI verified 2026-11-28
- Added migration `0013_astra_origin_scoped_worker_claims.sql`. The replacement service-role-only claim RPC requires `internal` or `public`, filters the atomic `FOR UPDATE SKIP LOCKED` selection by persisted `request_origin`, and drops the old all-origin claim function. Expired lease recovery remains shared state maintenance; actual job selection is origin-scoped.
- Worker API requires two separately configured server-side credentials: `ASTRA_INTERNAL_WORKER_TOKEN` and `ASTRA_PUBLIC_WORKER_TOKEN`. They must both be strong and different. The API derives origin by constant-time token comparison; the claim request has no origin field. Each worker process still receives its own single `ASTRA_WORKER_TOKEN` secret.
- Queue-store claims require an explicit origin. Added unit/API tests, a full mocked worker end-to-end test update, migration contract coverage and PostgreSQL integration proving internal workers claim internal rows and public workers claim public rows only.
- CI run `46160509289` passed both `syntax` and `model-server` on commit `813c9dddda179c764361cb22f67ac6d3ecb0418c`. Model-server suite: 264 tests passed, one expected opt-in Docker/GPU test skipped. PostgreSQL integration applied migration 0013 in CI and the origin isolation test passed.
- No worker secrets have been created or configured, no worker deployment has been provisioned, and migrations 0012/0013 have not been applied to Supabase. Public/internal production flags remain off; no generation, deployment or merge occurred.


## Worker scheduling and resource fairness — CI verified 2026-11-28
- Added migration `0014_astra_worker_capacity_fairness.sql` with a service-role-only capacity row. Default logical capacity is four total running jobs, with public jobs capped at two; this leaves two slots reserved from public consumption for internal work.
- Internal jobs may use any free slot (including idle public capacity), while public claims are bounded by both the public cap and the global cap. Claims serialize capacity accounting with a transaction-scoped advisory lock before counting active leases and atomically selecting queued jobs.
- Expired leases are recovered before capacity is counted. Batch claims are reduced to the number of available slots. A PostgreSQL integration test exercises a saturated public pool while proving two internal slots remain claimable; migration contract coverage checks the reservation and serialization invariants.
- Added README documentation distinguishing logical concurrency limits from physical GPU reservation. Defaults are placeholders requiring benchmark-based tuning; this does not create separate GPUs or provision capacity.
- Migration 0014 remains unapplied to Supabase. No worker secrets, GPU host, moderation service, deployment, paid resource, generation, or merge was activated. CI verification is pending.

- CI run `46161009043` passed both `syntax` and `model-server` on commit `4cbb80fa1aa20193b99d8b74e1791180bc653806`. The model-server suite ran 266 tests successfully; one expected opt-in Docker/GPU integration test was skipped. PostgreSQL 16 executed migrations 0010–0014, and the reserved-capacity integration test passed.
- The CI result validates logical database scheduling only. No real GPU scheduling, host isolation, model inference, or production deployment was exercised. Migration 0014 remains unapplied to Supabase.


## Per-process lease safety — CI verified 2026-11-28
- GenerationWorker claims exactly one job per polling cycle and processes that lease before another claim. It rejects batch sizes above one; the environment parser also rejects `ASTRA_WORKER_BATCH_SIZE` values above one before startup.
- This removes batch pre-claiming followed by sequential processing, which could let later leases expire while waiting. It limits each process to one active inference job.
- Added regression tests for single-job claim behavior and rejection of unsafe batch-size configuration.
- CI run `46161622965` completed successfully on the implementation head: both `syntax` and `model-server` jobs passed. This verifies the configured CI checks only; it is not a real GPU inference test.
- No production settings or infrastructure were changed.

## GPU-aware scheduling — design checkpoint 2026-11-28
- Added `docs/ASTRA_GPU_AWARE_SCHEDULING_DESIGN.md` (commit `666d1b799a6e8f3509e466494b22402fb3c29025`).
- Identified the central gap: logical database slots and one-job-per-process do not stop multiple worker processes from targeting the same physical GPU and observing the same free VRAM.
- The design specifies stable GPU UUID inventory, immutable model/runtime resource profiles based on measured peak VRAM, atomic device-scoped reservation + job claim, linked reservation/job leases, stale-agent handling, crash cleanup/quarantine, and preservation of internal/public fairness.
- Implementation sequence begins with pure validation types, then a new unapplied migration and PostgreSQL contention/expiry tests, then host-agent and worker lifecycle integration.
- This is design only. No migration, host agent, GPU reservation, model weights, moderation classifier, generation, deployment, or merge was activated. Existing generation flags remain off.


## GPU inventory and model resource registry — CI verified (2026-11-28)
- Added migration `0015_astra_gpu_resource_registry.sql` (commit `a3349369c82d8f7765e09539f62e1fadd46d2156`). It creates private GPU device inventory and model/runtime benchmark profile tables.
- GPU observations use stable host ID + NVIDIA GPU UUID, bounded total/free VRAM, driver/model metadata, and monotonic observation timestamps. The service-role RPC rejects stale/future telemetry and does not allow an older observation to overwrite a newer one.
- Model resource profiles require immutable model revision and runtime image digest, at least three benchmark samples, measured peak VRAM, safety headroom, GPU/driver identity, settings SHA-256 and measurement timestamp.
- The profile-recording RPC always sets `owner_reviewed=false` and `enabled=false`; it cannot approve or enable profiles. Both tables have RLS enabled and direct grants revoked; only fixed service-role RPCs can write observations/evidence.
- Added PostgreSQL integration tests for telemetry validation, stale update rejection, insufficient benchmark samples, and the non-approval invariant. Added migration contract tests and included migration 0015 in the ephemeral PostgreSQL CI migration sequence.
- Updated `backend/model-server/README.md`.
- **Important:** this is registry storage only. Existing worker claim RPC is unchanged and does not yet reserve a GPU. Do not describe ASTRA as GPU-aware or schedule inference against this registry yet.
- CI run `46162624659` passed both `syntax` and `model-server` on commit `80e8022703813c1c2698c9ddf09a03f880826789`. The model-server suite ran 285 tests successfully, with one expected opt-in Docker/GPU test skipped. PostgreSQL 16 applied migrations 0010–0015 in the ephemeral CI database; all four new GPU-registry integration tests passed. A first test run exposed that the test was querying private tables as `service_role`; tests were corrected to inspect via the database owner, preserving the intended no-direct-grants security boundary.
- Migration 0015 is not applied to Supabase. No host agent, GPU, model, classifier, generation, deployment, or merge was activated.


## Atomic GPU reservation and job claim — implementation added, CI pending (2026-11-28)
- Added migration `0016_astra_gpu_atomic_reservations.sql` (commit `f101bd43aed806ed9dc8408a4c6b99abf57334c8`, subsequently hardened in `da59d2f` and `25174e6`).
- Added private `astra_gpu_reservations` table with partial unique indexes enforcing at most one active reservation per physical GPU and per job. Reservation history is retained across retries.
- Added `astra_claim_generation_job_on_gpu`: shares the existing logical-capacity advisory lock, preserves internal/public capacity rules, locks a specific fresh enabled device, rejects active/quarantined devices, requires an enabled owner-reviewed profile matching exact model revision/runtime digest/GPU model/driver, checks measured peak VRAM plus safety headroom, and claims one compatible job with its reservation in one transaction.
- Added a job trigger to extend reservation expiry with lease heartbeats, release reservations on completion/failure/cancellation/retry, and quarantine a device for two minutes after an expired worker lease.
- Added PostgreSQL integration coverage for atomic reservation, heartbeat extension, completion release, same-GPU concurrent contention, and expired-lease quarantine. Added migration contract checks and included migration 0016 in the ephemeral PostgreSQL migration sequence.
- Updated the GPU scheduling design and model-server README.
- **Scope boundary:** Python worker still calls the legacy origin-scoped claim RPC and does not yet call the GPU claim RPC. No physical GPU-aware scheduling is active until worker/client/host-agent integration is complete. Migration 0016 is not applied to Supabase; no host, model, classifier, inference, deployment, or merge was activated.
- CI run `46163424778` found one lease-expiry regression: the trigger initially classified a reservation as a generic failure when the lease timestamp expired before job recovery. Fixed in commit `5a317dace88212f7c751254627e8c8d43f54076d` so an expired running lease immediately releases with `lease_expired` and quarantines the device. The prior escaped-newline test fixture compile issue was corrected in `20f4973`. Latest run `46163527643`: syntax job passed; model-server job is still in PostgreSQL service initialization at last poll.


## GPU crash quarantine hardening — migration 0017 (2026-11-28)
- Added `backend/migrations/0017_astra_gpu_crash_quarantine.sql` (commit `9f68703774ce62f1e37639dea3138fa0ea25a0d8`).
- Corrected a safety weakness in the initial 0016 behavior: a fixed two-minute quarantine is not evidence that a Docker sandbox stopped. Expired GPU leases now release the job reservation but set `quarantined_until = 'infinity'`.
- Migration upgrades any prior lease-expiry quarantine to infinity and retains the legacy claim RPC temporarily; it must be removed in the same migration that switches all worker callers to GPU-bound claims, so there is no compatibility gap.
- Added migration 0017 to ephemeral PostgreSQL CI sequence and a contract test proving indefinite quarantine + legacy claim removal.
- Updated the model-server README and GPU scheduling design.
- The only safe future release path is a trusted host-side reconciliation agent proving all reservation-associated sandbox containers have stopped. No timed auto-release or user-facing unquarantine endpoint exists.
- **Latest full CI before migration 0017:** run `46163575683` passed both `syntax` and `model-server`, including 291 tests (one expected opt-in Docker/GPU test skipped). Migration 0017 has not yet completed CI.
- **Next:** finish CI for migration 0017, then integrate worker API/client with `astra_claim_generation_job_on_gpu`, add reservation ID to worker/sandbox lifecycle, and build a trusted host inventory + container reconciliation agent. The worker must remain disabled until that end-to-end path is tested.
- Migrations 0015–0017 remain source-only and are not applied to Supabase. No GPU host, weights, classifier, inference, deployment or merge is activated.


## GPU-bound worker claim integration — source implementation (2026-11-28)
- Added `SupabaseQueueStore.claim_gpu_job` calling `astra_claim_generation_job_on_gpu` and returning exactly one job with a validated reservation UUID.
- Switched the private worker API claim route to require host ID + stable GPU UUID and to call the GPU-bound claim method. API server configuration binds each internal/public worker token to its expected host/GPU pair; a worker cannot spoof another host/GPU by changing request JSON.
- Updated `WorkerClientConfig` to require `ASTRA_GPU_HOST_ID` and `ASTRA_GPU_UUID`; client validates one-job claims and reservation identity. Worker runner refuses to start inference if the claim response lacks a canonical reservation ID.
- Model catalog now requires an immutable `runtime_image_digest`; queue admission persists the exact digest into each job so the DB can match the approved benchmark profile.
- Sandbox adapter passes only the reservation ID (not lease secrets) into the executor. Docker containers are labeled `astra.job_id` and `astra.reservation_id` so a future trusted host agent can locate crash-leftover sandboxes.
- Added/updated unit and end-to-end tests for GPU claim RPC shape, token-to-host binding, runtime digest routing, reservation validation and sandbox labels.
- CI run `46165262698` passed both syntax and model-server jobs on commit `3d405005204b1e439030467740f94ac83e99405b`. This included the worker API/client, model digest and indefinite-quarantine integration before the later sandbox-label commits.
- Latest full head `7c6f87e` run `46165321316`: syntax passed; model-server job is still initializing PostgreSQL at last poll.
- **Remaining before worker enablement:** trusted GPU inventory publisher, UUID-to-local-index verification, trusted Docker reconciliation agent + quarantine-release RPC, fix exact profile/job compatibility in the GPU claim SQL, and remove the legacy logical-only claim RPC in the same migration that completes cutover. Keep all generation/worker flags off.
- No GPU host, moderation classifier, model weights, real inference, deployment, Supabase migration, or merge is active.


## Trusted GPU host inventory + crash reconciliation — migration 0018 (2026-11-28)
- Added migration `0018_astra_gpu_host_reconciliation.sql` (commit `46cd73a395af3fe6944cca2cfea06fd2ad662a61`, hardened in `b252a40`). It adds service-role-only list/confirm RPCs and `sandbox_stopped_at` reservation evidence. A device leaves indefinite quarantine only after every expired reservation is confirmed stopped and no active reservation remains.
- Migration 0018 also redeclares `astra_claim_generation_job_on_gpu` so both model-profile selection and final job selection require exact modality + runtime image digest matching. This closes a possible cross-profile job selection mismatch.
- Added queue-store adapters and separate-token GPU-agent API endpoints for inventory observation, pending reconciliation, and stopped-container confirmation. The agent API binds to server-side `ASTRA_GPU_AGENT_HOST_ID`; the token is separate from worker tokens.
- Added `backend/model-server/gpu_host_agent.py`: one-shot `nvidia-smi` inventory publisher + Docker reconciliation. It queries all containers (including stopped) by `astra.reservation_id` label, inspects every state, leaves quarantine untouched if any is running or Docker is unavailable, confirms stopped state through the authenticated API, then publishes fresh GPU UUID/model/VRAM/driver observations.
- Added mocked host-agent tests for inventory parsing, successful stopped-container reconciliation, running-container refusal, and Docker failure fail-closed behavior. Added PostgreSQL integration test proving host-scoped confirmation is required before quarantine clears, plus migration contract and queue-store/API tests.
- CI run `46165824096` passed both syntax and model-server jobs on commit `5bba116a3d1bb23d4258c634737e2dc40d7424fc`, including migration 0018 and mocked host-agent tests. Latest docs-only head `8ae91e3` triggered fresh CI run `46165874916` (still running at last poll).
- **Still required before enabling:** real authorized GPU host test, UUID-to-local-index verification, and a final migration retiring the legacy logical-only claim RPC once all legacy tests/callers are migrated. Agent API, worker API, and generation flags remain off.
- No model weights/classifier, real inference, production Supabase migration, deployment, or merge has occurred.


## GPU UUID-to-local-index identity verification — implementation + CI pending (2026-11-28)
- Extended `host_preflight.py` to query `nvidia-smi --query-gpu=index,uuid,memory.total,memory.free`, require a syntactically valid expected NVIDIA UUID, and compare the exact UUID reported for the configured numeric GPU index against that expected identity.
- The CUDA container probe is not started if the selected index is missing, the UUID output is malformed, or the UUID does not match. Successful preflight returns the verified GPU UUID.
- Threaded mandatory `ASTRA_GPU_UUID` from the worker process environment through `worker_bootstrap.py` into host preflight. The standalone preflight CLI now also requires `--gpu-uuid`.
- Added mocked tests for the UUID query, matching identity, mismatch fail-closed behavior, invalid expected UUID, and worker bootstrap propagation.
- Latest head at implementation time: `2daf126b21e15586f646576b282a8d17cc8fadc8`. GitHub Actions run `46166952247`: syntax job passed; model-server job was still initializing its PostgreSQL service at last check. CI is not yet fully verified.
- This remains mocked CI coverage only. No real NVIDIA host/Docker test has run; no GPU has been rented or provisioned. Migrations remain unapplied, no weights/classifier/inference/deployment, no merge.
- **Next:** confirm model-server CI result, fix any failures, then move to legacy logical-claim RPC retirement only after confirming all remaining callers and tests have migrated.


## Legacy logical-only claim path retirement — migration 0019 (2026-11-28)
- Confirmed the production worker API already calls only the GPU-bound `astra_claim_generation_job_on_gpu` path; remaining references were the obsolete `SupabaseQueueStore.claim_jobs` method/unit test and PostgreSQL historical regression tests for origin fairness, logical capacity and lease recovery.
- Removed `claim_jobs` from the Python queue-store adapter and removed its legacy unit test. The worker client has no logical-only claim adapter remaining.
- Added `0019_retire_logical_only_worker_claims.sql`: explicitly revokes function execution from `public`, `anon`, `authenticated`, and `service_role`. The function remains temporarily for owner-run historical PostgreSQL regression tests, not runtime use.
- Updated PostgreSQL integration setup to apply migration 0019 and added a privilege regression test proving `service_role` cannot invoke the legacy function. Historical capacity/lease tests temporarily execute as database owner through a narrow test helper; the runtime role is restored immediately afterward.
- Updated migration contract tests, README, and this checkpoint. Migration 0019 is source-only and has NOT been applied to Supabase.
- Latest fully verified CI before this change: run `46167016519` passed both syntax and model-server jobs, including GPU UUID-to-index preflight tests.
- **Next:** run CI for migration 0019 and verify the new privilege test + PostgreSQL historical regression suite. If green, next inspect whether legacy logical function can be safely dropped only after replacing the owner-run tests with GPU-backed equivalents. No GPU host is available under the zero-budget constraint.
- No paid services, GPU, model weights, moderation classifier, real inference, production migration, deployment, or merge.


## Legacy logical-only claim retirement — CI verification update (2026-11-28)
- First CI run `46170890985` exposed three stale unit-test references to the removed `claim_jobs` method (two errors + one assertion failure). The production code and PostgreSQL privilege test were not the cause.
- Fixed all remaining `claim_jobs` unit-test calls to exercise the GPU-bound `claim_gpu_job` interface, including invalid-origin, invalid-UUID and sanitized HTTP-error cases.
- Verified by repository inspection: `queue_store.py`, `test_queue_store.py`, and `worker_client.py` contain no legacy logical claim RPC/method references. `worker_api.py` still has a route handler named `claim_jobs`, but it exclusively calls `claim_gpu_job`; the remaining direct SQL references are limited to owner-run historical PostgreSQL tests and the migration contract.
- CI run `46171010492` on head `2b0382ee79834fe13d79055285b24db727f2c2b2` passed both `syntax` and `model-server`. Model-server ran 311 tests, 1 expected opt-in hardware test skipped. PostgreSQL 16 migration/integration tests, including the service_role permission-denial check for the legacy RPC, passed.
- PR #20 remains open/draft and unmerged. Migrations 0015–0019 remain unapplied to Supabase.
- **Next:** assess whether historical logical-capacity/lease tests can be rewritten as GPU-backed integration tests without relying on a real GPU, then drop the legacy SQL function in a subsequent migration only if equivalent coverage remains. No real GPU host is available or funded under the zero-budget constraint.

## GPU-backed queue regression coverage — CI verified (2026-11-28)
- CI runs `46171648687` (push) and `46171652983` (PR) both completed successfully on commit `4b49b83f5f7607875fc131c7027fe2d60081be84`; syntax and model-server jobs passed in both.
- Model-server/PostgreSQL suite ran 316 tests with 1 expected opt-in hardware test skipped. The added PostgreSQL tests all passed:
  - Public capacity remains capped while internal jobs can use remaining global GPU slots.
  - Expired lease requeues the job, releases the old reservation, and keeps the old GPU quarantined.
  - Retryable and terminal failure release reservations.
  - Cooperative user cancellation releases its reservation after worker acknowledgement.
  - Two concurrent workers on distinct simulated GPUs claim distinct jobs/reservations.
  - Existing same-GPU concurrency and host reconciliation coverage remains green.
- The previous commit `c62c52d` also passed both CI workflows (runs `46171385365` and `46171390126`).
- **Legacy SQL function retirement decision:** do NOT add migration 0020 DROP yet. The new GPU-backed tests cover physical reservation, fairness and recovery, but the wider historical PostgreSQL suite still uses the owner-only logical RPC for some origin-scoping and generic queue lifecycle tests. Migration 0019 continues to deny all runtime roles, including service_role. Keep the function until those remaining owner-only tests are ported or replaced with equivalent coverage; preserve the dedicated privilege-denial regression.
- Updated `backend/model-server/README.md` to correct stale scheduler wording and document the current coverage/retirement boundary.
- PR #20 remains open/draft and unmerged; base remains `feature/astra-cloud-memory`. No production migration applied, no GPU host/model weights/moderation classifier provisioned, no inference/deployment/merge.
- **Next:** migrate the remaining owner-only PostgreSQL test cases to GPU-backed fixtures where meaningful, while retaining tests for RLS, queue lifecycle and exact origin scoping. Only then add a narrowly scoped DROP migration and re-run the complete CI suite.

## GPU-backed PostgreSQL cutover complete — migration 0020 (2026-11-28)
- Replaced the historical PostgreSQL `claim()` test helper with a GPU-bound claim helper backed by a rotating fleet of eight simulated devices. Default test enqueue payloads now carry the immutable model revision/runtime digest required by approved test profiles; both image and video test profiles are registered.
- Ported the remaining historical queue tests to the GPU claim path, including origin isolation, capacity fairness, heartbeat/lease recovery, completion metadata, retry/final failure, cooperative cancellation and concurrent distinct-job claims. No owner-role bypass remains in the test helper.
- Added migration `0020_drop_logical_only_worker_claims.sql`, which drops `astra_claim_generation_jobs_v2` after migration 0019 has revoked it from all runtime roles. PostgreSQL integration now applies migration 0020 and asserts the legacy function is absent. Migration contract tests verify the revoke-then-drop sequence.
- CI runs `46172106061` (push) and `46172109781` (PR) passed both syntax and model-server jobs on head `d6d2fbc8f312559733eb53af84da0cf04d5e0c95`. Model-server suite: 316 tests, 1 expected opt-in hardware test skipped. This includes the new GPU-backed regression cases and the migration 0020 absence assertion.
- An earlier intermediate CI run failed because migration 0020 had not yet been added to the PostgreSQL test migration list; the test setup was corrected to apply 0020, and the final head above is green.
- Updated `backend/model-server/README.md` to reflect completed claim cutover.
- PR #20 remains open/draft/unmerged; base remains `feature/astra-cloud-memory`. Migrations 0015–0020 remain unapplied to Supabase. No GPU host, model weights, moderation classifier, real inference, deployment or merge.
- **Next:** verify the latest documentation-only CI runs, then continue with the next queued ASTRA milestone. The real GPU host/inference/moderation dependencies remain external and unfunded under the zero-investment constraint.

## Runtime compatibility gate — 28 November 2026
- Strengthened the digest-pinned runtime image smoke test to import exact APIs used by SD3.5/Wan adapters: `StableDiffusion3Pipeline`, `WanPipeline`, `AutoModel`, `UniPCMultistepScheduler`, and `export_to_video`.
- Verifies callable API entry points plus PyTorch 2.5.1/CUDA 12.4 versions. Runs network-disabled; it does not load model weights or perform inference.
- Dockerfile and standalone build helper use the same compatibility contract; unit tests assert required symbols and that no `from_pretrained()` model load is invoked by the smoke check.
- CI pending on latest branch head. No Docker image build, model download, GPU, external paid service, deployment, or migration.
- **Next:** verify CI; then use a permitted ephemeral GPU session only after confirming provider terms and runtime compatibility. Free notebook compute is not assumed to support Docker or persistent worker hosting.


## Wan/Diffusers version compatibility correction — 28 November 2026
- Identified a real mismatch in the previous runtime contract: `requirements-runtime.txt` pinned `diffusers==0.32.2`, but the official Wan2.1 Diffusers model repository's `model_index.json` records `_diffusers_version: 0.33.0.dev0`; the old import smoke test did not assert the installed Diffusers version.
- Updated the runtime pin to stable `diffusers==0.33.0` and added an exact `diffusers.__version__` assertion to both Docker build validation and the network-disabled runtime smoke test.
- Replaced the generic `AutoModel` VAE loader in `wan21_adapter.py` with the explicit `AutoencoderKLWan` class used by the Wan pipeline integration. The runtime image compatibility check now requires `AutoencoderKLWan` as well.
- Updated mocked adapter and runtime-build tests to verify the revised API contract. No model weights downloaded, no Docker image built, no GPU used, no inference run, no deployment, and no migration applied.
- **Next:** run CI for the adapter/runtime contract change. If green, inspect the official model repository's pinned revision/component metadata and validate the offline package profile against that exact revision before any model artifact staging.


## Exact model component metadata validation — 28 November 2026
- Reviewed the official Wan2.1 T2V 1.3B Diffusers model index and component directories. The current published model index declares `WanPipeline`, `UniPCMultistepScheduler`, `UMT5EncoderModel`, `T5TokenizerFast`, `WanTransformer3DModel`, and `AutoencoderKLWan`; the repository exposes the expected scheduler/text_encoder/tokenizer/transformer/vae component folders and safetensors shards.
- Reviewed the published SD 3.5 Medium Diffusers layout: StableDiffusion3Pipeline, FlowMatchEulerDiscreteScheduler, two CLIPTextModelWithProjection encoders, T5EncoderModel, CLIPTokenizer pairs, T5TokenizerFast, SD3Transformer2DModel and AutoencoderKL.
- Hardened `model_readiness.py` to compare each `model_index.json` component declaration exactly (library + class), not only the pipeline class and folder names. Added regressions for incorrect and missing component declarations; synthetic fixtures now use the published component maps.
- Updated README and this checkpoint. This is metadata/layout validation only; it does not parse tensor shapes, load weights, establish upstream revision integrity, or run inference. Exact immutable model revisions still must be selected and pinned before staging; no weights downloaded.
- Sources reviewed: official Wan2.1 T2V 1.3B model index and component trees; Stability AI SD 3.5 Medium model card and published Diffusers file layout.
- **Next:** run CI for exact component-map validation. If green, add an upstream-revision lock and metadata-only lock verification for the approved model commits before any artifact staging.


## Immutable model revision pinning — 28 November 2026
- Added explicit upstream commit pins to both model-readiness profiles. SD 3.5 Medium is pinned to `b940f670f0eda2d07fbb75229e779da1ad11eb80` (Hugging Face model API metadata); Wan2.1 T2V 1.3B Diffusers is pinned to `0fad780a534b6463e45facd96134c9f345acfa5b` (official model-index revision).
- Model readiness now rejects a manifest revision that differs from the exact pinned commit, with a regression test. Synthetic fixtures now use the pinned IDs.
- This locks metadata identity only; artifact checksums still verify staged bytes, and no model files were downloaded. SD 3.5 remains gated and requires separate adult/owner review of access and Stability Community License terms before any acceptance or use. No license was accepted, and `license_reviewed_by_owner` remains false by default.
- Sources: Hugging Face model metadata for SD 3.5 Medium; official Wan2.1 T2V 1.3B Diffusers model index at commit `0fad780a...`.
- **Next:** run CI for the immutable revision guard, then add metadata-only consistency checks tying the manifest's revision to the recorded upstream model-index digest before any model staging.


## Canonical model-index fingerprint gate — 28 November 2026
- Added a deterministic SHA-256 fingerprint over the canonical JSON projection of each pinned model's `_class_name`, `_diffusers_version`, and all required component declarations. This avoids relying on raw JSON whitespace/key ordering while binding the expected component metadata.
- SD 3.5 expected projection SHA-256: `a1481b76a2671ba7380975f5a670b06f48cf896b4100286a9a93409deb84f10e`; Wan2.1 expected projection SHA-256: `04f94bc2845359c15816acad1ed3c469da3a1136ec67b5439d22b3a0a4cae20e`.
- Validator now rejects a mismatched Diffusers metadata version or fingerprint; added regression tests. Fingerprints are hashes of a canonical metadata projection, not raw upstream file bytes and not model weights.
- Official Wan pinned model-index page confirms the Wan pipeline, Diffusers metadata version, and component mapping. Official SD 3.5 model card confirms its Diffusers pipeline integration; its published model-index listing contains the expected component map. <https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B-Diffusers/blob/0fad780a534b6463e45facd96134c9f345acfa5b/model_index.json> and <https://huggingface.co/stabilityai/stable-diffusion-3.5-medium>.
- **Next:** CI for the fingerprint gate; then implement Safetensors header-only validation (no tensor loading) and reject malformed shard indexes before any inference is considered.


## Safetensors header and shard-index validation — 28 November 2026
- Added bounded header-only Safetensors inspection: validates the 8-byte little-endian header length, UTF-8 JSON, duplicate keys, metadata types, dtype, shape, tensor byte counts, in-range offsets, and complete non-overlapping data-buffer coverage.
- No tensor payload is loaded. The validator reads only the prefix and header, and caps the header at 64 MiB.
- Added sharded index checks tying each tensor name to the exact shard header, requiring safe local shard names and exact shard/index inclusion in the model manifest.
- Updated synthetic fixtures to contain valid minimal Safetensors headers; added regressions for truncated headers, duplicate keys, size mismatch, and data gaps.
- References: official Safetensors format and dtype definitions. <https://github.com/safetensors/safetensors> and <https://github.com/safetensors/safetensors/blob/main/safetensors/src/tensor.rs>.
- **Next:** CI for header/index validation; then add model component-to-shard-index discovery coverage and resource bounds for aggregate header parsing.


## Aggregate Safetensors metadata budgets — 28 November 2026
- Added a package-wide 128 MiB header budget and 2,000,000 tensor-entry budget, in addition to the 64 MiB per-header limit.
- Added shard-index bounds: 16 MiB per index, at most 4,096 index files, 2,000,000 aggregate weight-map entries, and 4,096 shards per index.
- Cache parsed shard headers during a single package inspection to avoid reparsing the same shard when validating its index.
- Added regression tests for aggregate header, tensor-count, and index-entry budget exhaustion.
- **Next:** verify latest CI, then add no-follow descriptor reads for header/index metadata to reduce path-swap exposure during inspection.


## No-follow descriptor-based model metadata reads — 28 November 2026
- Replaced separate pathname `lstat()` + reopen patterns for model component JSON, Safetensors headers, and shard-index JSON with descriptor-based reads using `os.open`, `O_NOFOLLOW` where supported, and `fstat` on the opened descriptor.
- Added bounded descriptor reads for JSON metadata/index files, header-only reads for Safetensors, and before/after descriptor identity checks (device, inode, size, mtime).
- Added regression tests rejecting symlinked model metadata and Safetensors files and duplicate keys in model metadata. Added a fallback pre-open symlink check for platforms without `O_NOFOLLOW`.
- Latest push CI run: `46174539303` on commit `88c9ce209c2ef2315d42406a775cc3470e0450c4`; syntax and model-server jobs were still in progress at checkpoint time. The immediately preceding aggregate-limit CI run `46174200951` completed successfully in both syntax and model-server jobs.
- **Next:** verify CI for descriptor-based reads. If green, stop expanding offline metadata hardening and prioritize the first permitted ephemeral GPU notebook test path, beginning with Wan2.1 video (Apache 2.0) and resolving a suitable image model/license path before any gated SD 3.5 use. No model weights downloaded, no license accepted, no GPU provisioned, no inference, no deployment, no production migration, and no merge.

- **CI correction:** first descriptor-read run `46174539303` passed syntax but exposed two regression-test failures: Linux `O_NOFOLLOW` reports a symlink as `ELOOP`, which was initially mapped to a generic read error rather than the explicit unsafe-file error. Added an `errno.ELOOP` mapping in commit `d0a1e73431906b7c0c91258fb8ff6511d6c17a69`. The corrected CI run has not yet completed; do not treat descriptor-read hardening as verified until it is green.


## Free GPU preflight notebook — 28 November 2026
- Verified CI run `46174625310` completed successfully: syntax and model-server/PostgreSQL jobs both green. It covers corrected no-follow metadata reads and symlink regression tests.
- The aggregate metadata-limit run `46174200951` also completed successfully in both jobs.
- Added `notebooks/ASTRA_GPU_PREFLIGHT.ipynb`: no-download probe for CUDA, GPU model/compute capability, BF16/FP16 support, free/total VRAM, RAM, disk, and runtime versions. It does not fetch model files, request tokens, accept licenses, start a server, or upload data.
- Hardware finding: current `wan21_adapter.py` explicitly requires CUDA BF16. Official Colab free GPU docs say hardware types and quotas vary; official Colab notes T4 is a free-tier option subject to quota. Kaggle docs list P100 and T4 x2 options. We must not assume these are BF16-capable or compatible; run the preflight first. Sources: https://research.google.com/colaboratory/faq.html and https://www.kaggle.com/docs/notebooks.
- Official Diffusers Wan docs give varying context figures: the 1.3B model is described as 8.19 GB in upstream notes, while the current T2V memory guide says about 13 GB for its example. Treat this as planning information, not ASTRA benchmark evidence. https://huggingface.co/docs/diffusers/api/pipelines/wan
- **Next:** inspect and test the notebook's compatibility report on an actually available free session. If it lacks BF16, do not silently change dtype; separately assess a reviewed FP16 implementation or a different permitted model path. Then pursue the first real inference experiment only after model/license owner review. No model files downloaded, no inference, no paid compute, no deployment, no migration, and no PR merge.


## 29. GPU preflight dtype smoke-test improvement — 2026-11-28

- Updated `notebooks/ASTRA_GPU_PREFLIGHT.ipynb` in commit `68c158e858028c4f781aab53d76b9f68efe85762`.
- The notebook now tests BF16 and FP16 with tiny actual CUDA matrix multiplications and synchronizes the device, rather than inferring FP16 support only from compute capability.
- `bf16_supported` now requires both PyTorch's CUDA capability report and a successful BF16 operation; `fp16_supported` requires a successful FP16 operation. The report includes separate smoke-test statuses and sanitized exception class names.
- The probe still downloads no models, requests no credentials, starts no service, uploads no data, and incurs no paid compute.
- GitHub confirmed the notebook is valid JSON with three cells. The commit is on `feature/astra-creative-skills`; no associated Actions run was returned at the time of this checkpoint. Cloudflare's automatic **branch Preview** for commit `68c158e` reported deployment successful; this is not a production deployment.
- This notebook change does not prove that either dtype works with the full Wan pipeline. The current adapter still requires BF16, and FP16 support remains diagnostic only.
- **Next:** verify the notebook's Python cell in CI or a local syntax check, then have the user run it in a permitted free interactive GPU session and share the JSON report. Do not download weights or change the Wan dtype until the actual hardware report and a separate reviewed adapter test support that path.
- No model weights downloaded, no license accepted, no paid compute used, no production deployment, no migrations applied, and PR #20 remains open/draft/unmerged.


## Explicit opt-in Wan FP16 compatibility path — 29 November 2026

- Updated `backend/model-server/wan21_adapter.py` to accept a code-owned precision setting: `bf16` (unchanged default) or `fp16`.
- BF16 mode retains the original CUDA BF16 capability requirement. FP16 mode selects `torch.float16` and does not require BF16 support; unknown precision values fail closed.
- `make_wan_factory(..., precision="fp16")` is the explicit opt-in point for trusted server-side composition. Existing call sites remain BF16 by default; no environment variable, client request, model catalog value, or browser input can select precision.
- Added mocked tests for the unchanged BF16 default, FP16 initialization on a simulated non-BF16 GPU, and rejection of unknown precision.
- NVIDIA's CUDA programming guide identifies T4 as compute capability 7.5, lists BF16 operations as unsupported on 7.x, and lists FP16 Tensor Core input support for 7.5. Source: https://docs.nvidia.com/cuda/cuda-programming-guide/05-appendices/compute-capabilities.html
- This is an adapter compatibility code path only. It does NOT establish full Wan FP16 numerical stability, successful model loading, memory sufficiency, video quality, or actual inference. The user's T4 report showed 14.41 GiB free at probe time, while the existing model profile requires at least 13 GiB free; that narrow margin is not a guarantee against peak memory use.
- No model weights downloaded, no license accepted, no GPU inference run, no deployment, no production migration, no paid compute, and no generation guard change. PR #20 remains open/draft/unmerged.
- **Next:** inspect CI for the new adapter tests; if green, review the exact Wan FP16 pipeline/component behavior and runtime package before any separately authorized model acquisition or inference experiment.


## T4 FP16 sandbox wiring — 29 November 2026

- GitHub Actions for the prior adapter-only commit completed successfully: model-server and syntax jobs passed. This validates mocked tests and source checks, not real GPU inference.
- Wired the optional precision into the actual isolated sandbox entrypoint. `astra_sandbox_entrypoint.py` now reads `ASTRA_WAN_PRECISION` from the runtime container's trusted environment (default `bf16`), validates exactly `bf16` or `fp16`, and passes it to the code-owned Wan factory. The generation request schema does not accept this setting.
- `Dockerfile.runtime` now exposes a build-time `ARG ASTRA_WAN_PRECISION=bf16` as an image environment variable. A separately built, reviewed T4 experiment image can set `--build-arg ASTRA_WAN_PRECISION=fp16`; normal builds remain BF16 by default. This is not enabled in any deployed image because no runtime image has been built or deployed.
- Added sandbox-entrypoint tests for BF16 default, trusted FP16 image selection, and rejection of invalid precision values.
- The adapter FP16 path and sandbox wiring are still experimental. No actual Wan weights were downloaded or loaded; no inference, quality, stability, or peak-memory behavior has been measured. The user's Colab T4 showed 14.41 GiB free at preflight, but this does not guarantee the 480p pipeline fits at peak.
- No Docker image build, GPU host setup, deployment, production migration, moderation bypass, or generation activation. PR #20 remains open/draft/unmerged.
- **Next:** wait for CI on the sandbox-wiring commit. If green, the remaining blocker is an owner-approved model acquisition and a controlled real T4 model-load/inference test on a permitted runtime; the temporary Colab notebook alone is not the production Docker host.


## Pinned Diffusers loading API correction — 29 November 2026

- Reviewed the pinned runtime dependency (`diffusers==0.33.0`) against its versioned documentation. The 0.33 API documents `torch_dtype` for `from_pretrained`; the newer `dtype` spelling is documented in later releases.
- Corrected both Wan VAE and pipeline initialization to pass `torch_dtype`, and updated mocked tests to assert the exact keyword. This closes a real integration mismatch that mocked tests using generic kwargs would not detect.
- Source: https://huggingface.co/docs/diffusers/v0.33.0/en/api/pipelines/auto_pipeline
- CI must be rechecked on the new commits. This still does not constitute real model loading or inference.


## CI verification and Wan 0.33 API follow-up — 29 November 2026

### Verified repository state
- PR #20 remains OPEN and DRAFT, head branch `feature/astra-creative-skills`, base `feature/astra-cloud-memory`; latest inspected PR head: `732569674517bc6fd123652fa15d4732433cac89`.
- GitHub Actions runs `46177958933` and `46177954283` both completed successfully on that exact head commit. Both are ASTRA Cloud Memory Validation workflow runs; they must not be represented as proof of GPU inference or as a substitute for the model-server suite unless their job contents establish that coverage.
- No merge, deployment, production migration, model download, license acceptance, or generation activation occurred.

### Wan runtime compatibility review
- Runtime dependency file pins `diffusers==0.33.0`, `transformers==4.46.3`, and the other direct runtime dependencies. `Dockerfile.runtime` expects an explicit PyTorch 2.5.1 / CUDA 12.4 base-image reference; its comment records the candidate linux/amd64 manifest digest. The image has not been built.
- Wan adapter uses `torch_dtype` for both VAE and pipeline `from_pretrained` calls, matching the versioned Diffusers 0.33.0 API. Scheduler setup uses `UniPCMultistepScheduler.from_config(..., flow_shift=3.0)`; versioned Wan docs describe this scheduler configuration and require frame counts satisfying `(num_frames - 1) % 4 == 0`. The current 81-frame setting satisfies that constraint and corresponds to five seconds at 16 fps.
- Official versioned docs reviewed: https://huggingface.co/docs/diffusers/v0.33.0/en/api/pipelines/wan and https://huggingface.co/docs/diffusers/v0.33.0/en/using-diffusers/loading
- These checks validate API-level compatibility only. Mocked tests do not validate dependency installation, real pipeline loading, actual memory peaks, video encoding, model quality, or successful inference.

### T4 status and remaining gates
- The previously shared Colab preflight reported a Tesla T4, 14.41 GiB free at the time of the check, and compute capability 7.5. The runtime defaults to BF16 and has an explicit trusted-image FP16 option; the T4 result means BF16 must not be assumed supported on that GPU. The tiny notebook smoke test is not proof that Wan inference works.
- The adapter manifest currently requires 13,312 MiB free VRAM and the video profile is 832x480, 81 frames, 16 fps. The free-memory snapshot leaves limited headroom and does not prove peak memory sufficiency. Do not lower the threshold or claim a successful T4 run without a measured controlled experiment.
- Next safe engineering action: verify the exact runtime dependency set and runtime-image build contract in a controlled non-production environment, without downloading model weights or enabling inference. Any model-license review and acquisition must be handled by the appropriate adult account owner. Real inference still additionally requires an authorized host, actual model artifacts, a real moderation service, and owner approval for any infrastructure costs.


## Exact CI job verification and Wan 0.33 scheduler confirmation — 29 November 2026

- Inspected the individual jobs for both latest-head Actions runs, not just their top-level conclusions. On commit `732569674517bc6fd123652fa15d4732433cac89`, push run `46177954283` and pull-request run `46177958933` each completed successfully with both `model-server` and `syntax` jobs green.
- The model-server job installed the model-server API dependencies, compiled the model server, and ran authentication/model-readiness tests. The syntax job checked Worker, creative-provider, private queue proxy, browser JavaScript, document retrieval, and patch whitespace. These are source/CI validations; neither run built the runtime Docker image, downloaded Wan weights, or ran GPU inference.
- Reviewed the official Diffusers 0.33.0 Wan API page. It explicitly documents the Wan pipeline, FP32 VAE recommendation, CPU offload example, `UniPCMultistepScheduler` with `flow_shift=3.0` for 480p, and the frame constraint `(num_frames - 1) % 4 == 0`. The existing 81-frame setting is valid under that constraint. Source: https://huggingface.co/docs/diffusers/v0.33.0/en/api/pipelines/wan
- No source-code change was required by this review. The existing mocked tests remain the current validation level; a real runtime-image build and controlled inference test are still outstanding.
- **Next:** before any model acquisition, the appropriate adult project owner must review and approve the model's license and acquisition. After that, the next technical milestone is a controlled, non-production runtime-image validation and short, measured T4 experiment only if an authorized free runtime and moderation path are available. Do not represent CI as inference success.
- No model weights downloaded, no license accepted, no Docker runtime image built, no GPU inference run, no production deployment/migration, and no PR merge. PR #20 remains open/draft/unmerged.


## Explicit FP16 runtime-image build selection — 29 November 2026

- Found a practical gap in the non-production runtime build helper: `Dockerfile.runtime` supported the trusted `ASTRA_WAN_PRECISION` build argument, but `runtime_image_build.py` always built the default BF16 image and offered no CLI selection.
- Added a validated `wan_precision` build-helper argument, defaulting to `bf16`; only `bf16` and `fp16` are accepted. The helper now passes the value as the Docker build argument and includes it in the local result. CLI exposes `--wan-precision {bf16,fp16}`; no request or browser value controls this.
- Added tests for BF16 default, explicit FP16 build argument, result reporting, and rejection of invalid precision before Docker is invoked.
- Commits: `e4293e11989e75c5e7b5c7fced08b146caefcf35` (build helper), `2e1b594b87f444ffce55c66d2c95b843012d54c7` (tests).
- This only makes a local, trusted experimental FP16 image build selectable. No Docker build was run, no image was created, no model weights downloaded, and no inference performed. The runtime image build still needs a permitted machine with Docker and network access to the pinned base image and Python packages.
- **Next:** run CI on the current branch head. If green, the next actual engineering/hardware milestone remains adult-owner license review followed by an authorized local runtime-image build and controlled model load/inference test. No production activation or generation guard change.


## Latest runtime build-helper CI verification — 29 November 2026

- Verified GitHub Actions run `46178485182` on commit `09c0820032cc4ed9023116bb208a62e9cdb5bd1b`: both `model-server` and `syntax` jobs completed successfully.
- This validates the runtime build-helper precision selection and its tests, plus the configured source/syntax checks. It does not build a Docker runtime image, download model weights, load Wan, or perform GPU inference.
- PR #20 remains open/draft/unmerged on `feature/astra-creative-skills`; no production deployment, migration, license acceptance, model download, or generation activation occurred.
- **Next practical milestone:** after adult project-owner license review and authorization, validate the FP16 runtime image on an authorized free Docker/GPU environment, then attempt a short Wan model-load/inference experiment. Keep generation fail-closed until real moderation and all runtime gates are available.


## Wan Apache-2.0 licence clarification — 29 November 2026

The official Wan2.1 T2V 1.3B Diffusers model card identifies the exact candidate as Apache-2.0. Apache 2.0 itself does not require a parent signature or gated click-through acceptance. ASTRA's earlier generic adult-owner attestation gate was an internal safeguard, not a requirement of that licence. A narrow code-owned exception now covers only model ID `Wan-AI/Wan2.1-T2V-1.3B-Diffusers`, revision `0fad780a534b6463e45facd96134c9f345acfa5b`, and `apache-2.0`; all other models retain the existing review gate. This does not waive platform age/account terms, third-party component licences, Apache notices, safety/moderation, artifact verification, or infrastructure approval. No model weights have been downloaded and no inference has occurred; CI verification is pending.


## Moderation integration contract — 29 November 2026

- Audited the full worker path: `worker_process.py` loads the HTTPS moderation provider from environment, checks `/health/ready`, and only then constructs the worker. `worker_runner.py` checks prompts before generation and generated media before publishing. The worker refuses to claim jobs without adapters and a safety gate.
- Clarified internal error/doc wording: the moderation service must be configured and ready; this is not a parent-signature or owner-licence-review requirement.
- Added `MODERATION-SERVICE-CONTRACT.md` documenting readiness, prompt/output routes, exact response schema, image/video requirements, fail-closed behavior, privacy/operational requirements, and current missing pieces.
- The HTTPS transport and gate are implemented, but the actual classifier/service, endpoint, credentials, and live readiness check are not. Mocks are test-only and must never be treated as production moderation.
- CI for these latest wording/documentation commits is pending. No moderation service was installed or configured; generation remains disabled.


## 29 November 2026 — moderation audit and Wan loader gate correction

- Moderation candidate source audit documented at `backend/model-server/MODERATION-CANDIDATE-REVIEW.md`. The candidate remains evaluation-only and is not approved as ASTRA's production moderation service. Source pin, dependency lock/SBOM needs, model-artifact provenance gap, sampled-video limitation, and fail-closed handling requirements are recorded. No candidate package or weights were installed/downloaded.
- Moderation audit CI for commit `0c7db7d9c6c124718311255fa4c9d7b6f76360b1` passed both jobs (run `46183193185`).
- Found and fixed a separate Wan adapter gate inconsistency: the shared policy allowed the exact pinned Apache-2.0 Wan revision without an owner-attestation flag, but the final adapter loader still required the flag to be true.
- `wan21_adapter.py` now calls the shared `model_license_gate_satisfied` policy. Regression tests verify the exact model ID/revision/licence passes with the flag false, while a different revision or licence does not.
- Updated `WAN-FIRST-INFERENCE-RUNBOOK.md` to clarify that the verified artifact manifest retains `license_reviewed_by_owner=false` for this exact candidate.
- Commits: `4c24c5c5037e4fd0434c7efaeb5ecb7e9146c400` (adapter), `334e53b40263f683b3e4372c19d7b72c78056688` (tests), `53d9094e84b148e3a7fe1e11f70d112e07b18652` (runbook).
- CI for the latest Wan loader/runbook commits is pending as of this checkpoint. No model weights downloaded, no Docker image built, no real model load/inference, and no MP4 generated.
- PR #20 remains open, draft and unmerged on `feature/astra-creative-skills`; no production deployment, migration, or generation activation.


## 12. Cloudflare zero-cost guard regression and usage API audit — 29 November 2026

- Confirmed the previous checkpoint CI run 46191054365 passed both syntax and model-server jobs on commit 66291c2affedb47df822923816db90002779d266; the Cloudflare Pages Preview for that checkpoint also reported success. Preview only; no production deployment.
- Added an end-to-end Worker regression test in backend/creative-providers.test.mjs (commit 8fa4256e541b6fe00f9ca84dce99ad079084a504). It enables both creative feature flags and configures both Cloudflare providers in the test environment, then verifies image and video requests still return HTTP 503 before quota or provider calls. The mocked auth request is the only network request; env.AI.run must never be invoked.
- CI for the test commit: syntax job passed; model-server job was still initializing at the time of this checkpoint update. Workflow runs: 46191356599 and duplicate 46191361079; inspect final conclusions before claiming the full suite is green.
- Audited Cloudflare's Billable Usage API. It provides account-level usage/cost reporting, but Cloudflare says the data is updated daily, not in real time. It is therefore useful for retrospective monitoring, not atomic pre-call reservation or a hard spending cap. Documented this in backend/CREATIVE-GENERATION-SAFETY.md (commit 25cfb524fb6c3a0d879995436145213dd4a89daf).
- Workers AI currently documents 10,000 shared Neurons/day; Workers Free stops after that daily allocation, while Workers Paid bills usage above it. The account's actual plan and usage have not been checked. Do not assume either plan.
- Decision unchanged: keep image/video generation blocked at the Worker guard; do not add billing credentials, call the Billable Usage API from the Worker, remove the guard, apply migrations 0008/0009, enable video, or deploy.
- Next: finish CI verification for the regression test; then choose the next isolated engineering task without weakening the no-cost guard. Any account-plan/usage check must be read-only and must not ask the user to paste secrets or tokens into chat.



## First ASTRA image-generation readiness checkpoint — 29 November 2026

- User confirmed the Cloudflare account is on the Free plan. Cloudflare's published Free allocation is shared across the account and hard-stops Workers AI requests when exhausted; this is a finite shared allowance, not an ASTRA reservation. Keep a conservative per-ASTRA usage cap when the generation route is eventually approved.
- Cloudflare FLUX.2 Klein 4B image adapter is implemented for square, portrait, and landscape dimensions. It now validates bounded base64 and PNG signature bytes before returning image data.
- The self-hosted image adapter now validates decoded image signatures against declared PNG/JPEG/WebP MIME types. Malformed, oversized, unsupported, or mismatched data is rejected. Tests use a valid PNG fixture.
- Updated Image Studio copy to state the actual two launch gates: verified zero-cost usage protection and production-ready prompt/output moderation. The UI generate button remains disabled; Worker returns 503 before quota/provider calls.
- Added Xyran 1.3.0 to the moderation candidate review as a possible local-only image-signal experiment. It is not a complete prompt/image/video moderator and is not production-approved. No install, model download, or inference occurred.
- Corrected the self-hosted image fixture regression. GitHub Actions run `46225809609` passed both syntax/Node tests and model-server jobs. Latest full branch validation run `46225864391` passed both jobs.
- Current PR #20: open, draft, unmerged; base `feature/astra-cloud-memory`; head `6a99c4a3f2607749bcd6fea71a27660ca90df3e6` (checkpoint update may trigger another validation run).
- No live image inference, moderation classifier, production service credentials, model download, deployment, production migration, or billing change has occurred.
- **Next milestone:** complete a source/package review and isolated benign-fixture evaluation of a suitable image moderation candidate, while continuing to identify a separate prompt safety path. Do not remove the Worker guard until the complete production safety and usage requirements pass.

## Creative hard-stop regression — 29 November 2026

- Added a regression assertion in `backend/astra-v2-safety.test.mjs` proving the creative 503 hard stop is positioned after successful authentication and before either image/video route, provider construction, quota reservation, or model inference.
- Commit: `025f876ee99352fc864c36ad47fa143d500cc9d4`.
- The pull-request validation's syntax/Node test job passed, including the new regression test. The model-server job was still running at the last check; the push validation was also still running.
- No provider was called and no generation was enabled by this test. The Worker hard stop remains in place.

## Self-hosted provider transport hardening — 29 November 2026

- Hardened `backend/creative-providers.js`: self-hosted model-server POSTs now set `redirect: "error"` and use a 15-second `AbortSignal.timeout`, so redirects are rejected and requests have a bounded duration.
- Added regression tests for redirect rejection and timeout-signal use in `backend/creative-providers.test.mjs`.
- Code commit `fa8c19c00f5a44b7496c9cc54e5c7f6ecd3da500`: both syntax/Node tests and model-server CI passed on push and pull-request workflows (runs `46226255562` and `46226259569`).
- Updated `backend/CREATIVE-GENERATION-SAFETY.md` with the transport hardening scope and limitations (commit `eaa8f2cd2e759c2c5716371e5f559f9a05cc8ad6`).
- These changes do not enable a provider or generation. No moderation classifier, no-cost shared budget enforcement, production credentials, model weights, migrations, or deployment were added. The Worker hard stop and disabled Studio controls remain in place.

## Self-hosted model-server response hardening — 29 November 2026

- Added a 20 MiB streaming response cap and JSON content-type/shape validation to the self-hosted model-server adapter.
- Added regression tests for malformed/oversized responses, invalid endpoint URLs and embedded credentials, credential-bearing video output URLs, and error-body/token redaction.
- Corrected regular-expression escaping discovered by CI; the final code commit is `3f37382fce39d16bcb221c3a80086acde7274481`.
- Push workflow run `46226532520`: syntax and model-server jobs passed. Pull-request workflow run `46226536345`: syntax and model-server tests passed; final container cleanup was still running at checkpoint update.
- Generation remains disabled. No moderation classifier, free shared-budget enforcement, model weights, production secrets, migrations, or deployment were introduced.


## Self-hosted response streaming-limit regression — 29 November 2026

- Added regression tests for malformed Content-Length metadata and an oversized streamed response with no Content-Length header.
- The test exercises the 20 MiB streaming cap and fail-closed cancellation before JSON parsing.
- Test commit: 46934e33e53309f2c29fa2ca5d8ef7c181854a8a.
- Safety documentation update: 6e0ff0cf701bd96e6a6144fa52238d579839a423.
- CI verification for these commits is pending; do not mark this test batch green until both workflow jobs finish successfully.
- No model weights, provider credentials, deployment, migration, moderation activation, or generation enablement.


## Oversized response cancellation assertion — 29 November 2026

- Strengthened the streamed-response regression test to assert that the underlying response stream's cancellation callback actually runs after the 20 MiB cap is exceeded.
- This closes a test-coverage gap: the previous test proved rejection but did not independently prove cancellation.
- Test commit: aab46e2a979cc79f0fa77c77dee8d22cbbe2eb50.
- CI verification is pending; do not treat this assertion as verified until the branch workflow finishes successfully.
- No runtime behavior, provider configuration, model, infrastructure, migration, deployment, or generation gate was changed.


### Cancellation-test fixture correction

- The first CI run for the new cancellation assertion correctly exposed a test-fixture issue: the synthetic stream was already closed before the adapter attempted cancellation, so the underlying cancel callback could not run.
- Updated the fixture to leave the stream open after enqueueing the oversized chunk, making explicit cancellation observable.
- Corrective test commit: 7428fc281d61d2e8a16f7a6104c395544ffac232.
- Fresh CI verification pending. The production adapter logic was not changed; no runtime or launch gate was altered.


### Sandbox timeout regression — 29 November 2026
- Added a timeout-path test for the Docker sandbox executor, including retryable error classification and kill/removal requests. The initial test setup violated the policy's 30-second minimum; it was corrected using a deterministic monotonic-clock mock at commit 94c37ccfe9b14521345a0c26bd988e4329ae81fc.
- CI run 46227250330 is in progress; syntax and model-server outcomes are not yet verified. No real Docker/GPU host or model inference was used.


## Latest CI and sandbox executor review — 29 November 2026

- CI run `46227250330` passed both `syntax` and `model-server` jobs for the corrected sandbox timeout-test checkpoint.
- The test verifies the timeout branch with a mocked monotonic clock and the policy's valid 30-second minimum; it does not exercise a real Docker daemon or GPU.
- A follow-up source review identified a remaining fail-closed requirement before executor wiring: cleanup must be positively confirmed when cancellation, timeout, or lease loss occurs. If the Docker CLI is terminated while a container remains alive and cleanup cannot be confirmed, the worker must not release the GPU reservation as an ordinary failed job; it must preserve the lease/quarantine path for host reconciliation. This is an identified engineering gap, not a completed fix.
- All production and generation gates remain unchanged. No GPU host, model weights, moderation service, secrets, migration application, deployment, or merge.


## Sandbox cleanup quarantine hardening — 29 November 2026

- Closed the silent Docker-removal gap: the executor now requires a successful authoritative `docker rm -f` acknowledgement in its final cleanup path. It no longer double-removes the container on success.
- Unconfirmed cleanup now has a distinct `SANDBOX_CLEANUP_UNCONFIRMED` signal. The adapter marks it as reservation-hold, and the worker does not report a normal job failure or accept another job; it keeps renewing the lease while quarantined.
- Added executor, adapter, and worker regression tests. Commits are recorded in `backend/model-server/ASTRA-BUILD-CHECKPOINT.md`.
- CI is pending for the latest code/test commits. The existing PostgreSQL scheduler suite has documented indefinite quarantine after expired lease and requires later host reconciliation; no real GPU host has been exercised.
- No production migration/deployment, secrets, model weights, moderation service, or inference were used. Creative generation remains blocked.


## Quarantine heartbeat race follow-up — 29 November 2026

- Confirmed prior cleanup/quarantine implementation passed both CI jobs in run `46227767929`.
- Fixed a narrow race where a cancellation response could end heartbeat supervision just before an unconfirmed-cleanup error marked the reservation for quarantine. Cancellation now signals inference to stop while heartbeat supervision continues until normal worker cleanup; if heartbeat transport itself fails, the scheduler's expired-lease quarantine remains the backstop.
- Added a threaded regression test for cancellation arriving before the quarantine flag. Latest code commit: `9937eeb9dced3df4a90e098720a28fd36b4835e6`; CI pending.
- PR #20 remains draft/open/unmerged with base `feature/astra-cloud-memory`. Generation remains disabled; no production migration, deployment, secrets, model download, GPU host, or inference.


## Quarantine heartbeat race — CI verified, 29 November 2026

- Run `46227951995` completed successfully for both `syntax` and `model-server`, including the threaded regression test for cancellation arriving before quarantine activation. Tested code head: `9937eeb9dced3df4a90e098720a28fd36b4835e6`.
- The PR remains open/draft/unmerged, base `feature/astra-cloud-memory`. The current head is a later documentation-only checkpoint commit.
- No real Docker daemon/GPU host reconciliation, model weights, moderation provider, production migration, secret, deployment, or inference. Generation remains paused.


## GPU host reconciliation container-discovery fix — CI verified, 29 November 2026

- Fixed the GPU host agent's Docker discovery command to include `--all` when listing containers labelled with a reservation ID. This ensures stopped labelled containers are inspected too, rather than being omitted by Docker's default running-only list.
- The host agent still checks each discovered container's actual `.State.Running` value; it only confirms cleanup when no matching container is running. Docker inspection errors remain fail-closed.
- Code commit: `e566537c4dca87654a8999389561645479b4918c`; regression assertion commit: `000a73679fe8ae5efdb915a76fb86efa5df77612`.
- Push workflow `46228142644` and PR workflow `46228146137` both completed successfully. Each run passed both `syntax` and `model-server`. Both Cloudflare Pages checks on the PR head completed successfully as branch previews; these are not production deployments.
- PR #20 was rechecked: OPEN, DRAFT, NOT MERGED; head `feature/astra-creative-skills`, base `feature/astra-cloud-memory`, current head `000a73679fe8ae5efdb915a76fb86efa5df77612`.
- Verification is code/CI-only. No real GPU host or Docker daemon performed reconciliation. No model weights, moderation service, production secrets, migrations, production deployment, or inference were used. Image/video generation remains blocked by the Worker hard stop.


## GPU reconciliation mixed-container regression coverage — CI verified, 29 November 2026

- Added tests proving that a reservation with multiple labelled containers is not confirmed stopped if any inspected container is running, and that an unrecognized Docker `.State.Running` response fails closed without calling the confirmation API.
- The first test run exposed a test-fixture escaping error: the mocked Docker list contained literal backslash-n text instead of separate container IDs. Corrected the fixture in commit `e422e494b170fb255192b9bf181132ac22da81d7`; no production code change was needed.
- Test commits: initial regression tests `c838331f0bda197a638c8fbb5b730465633be92c`; fixture correction `e422e494b170fb255192b9bf181132ac22da81d7`.
- Initial runs `46228444244` and `46228448388` failed only on the malformed new test fixture; the failure was inspected and corrected.
- Corrected commit passed both push run `46228494662` and PR run `46228498281`: syntax and model-server jobs succeeded. Both Pages branch-preview checks also completed successfully.
- PR #20 remains OPEN, DRAFT, NOT MERGED; base `feature/astra-cloud-memory`; current head `e422e494b170fb255192b9bf181132ac22da81d7`.
- CI validates mocked Docker-state handling only. No real GPU host/Docker reconciliation, model weights, moderation provider, migration, secret, production deployment, or inference. Generation remains blocked.


## Critical follow-up: stale-worker late-launch fencing is still unresolved — 29 November 2026

- A further architecture review found that Docker inventory reconciliation alone does not prove a stale worker cannot create a reservation-labelled container after the host agent's empty-container scan.
- Race scenario: a worker claims a reservation, is paused before Docker launch, its lease expires and the scheduler quarantines the GPU; the host agent sees no matching container and confirms stopped; the old worker then resumes and launches its container. The current worker launches Docker directly and the container entrypoint does not independently validate the live lease/reservation before model initialization.
- The current Docker-label tests and host-agent CI do not cover or prevent this race. Do not describe host reconciliation as production-safe or enable ASTRA_GPU_AGENT_API_ENABLED until a fencing design closes it.
- Required direction: make sandbox launch and reconciliation mutually exclusive under a trusted host-side supervisor/lock, or introduce an equivalent server-validated launch permit that the container must verify before any GPU/model initialization. A worker paused before launch must not start a usable container after its reservation expires or is reconciled.
- Add deterministic race tests covering: worker paused before launch; lease expiry and reconciliation; worker resumes; stale launch is rejected before model/GPU initialization. Also test a valid active reservation still launches normally.
- No code was changed for this issue in this checkpoint. GPU reconciliation remains disabled by default; generation remains blocked. No GPU host, Docker daemon, model weights, moderation provider, migration, secret, deployment, or inference was used.


## Host-local GPU launch fencing protocol designed — 29 November 2026

- Added `backend/model-server/GPU-LAUNCH-FENCING-DESIGN.md` (commit `6279fce9bce14f1149229fc624116661faadff2d`) describing a shared Linux host-local interprocess lock used by both the worker's final lease validation + Docker launch and the host agent's Docker scan + database confirmation.
- The protocol closes the observed ordering race: if worker owns the lock, host reconciliation waits until the container is visible; if reconciliation confirms first, a stale worker later acquires the lock and must fail exact lease validation before Docker is invoked.
- It requires revalidation of each candidate inside the lock, exact job/lease credentials, bounded Docker visibility checks, fail-closed cleanup, same physical host/local filesystem, and independent-process race tests. It explicitly rejects silent per-process/default lock fallback.
- This is a design document only. No launch/reconciliation code changed for this protocol; no GPU host or Docker daemon exists here. Do not enable GPU agent API or generation until implementation, independent-process tests, CI, host deployment review, and explicit approval.


## GPU fencing design correction: database launch intent is also required — 29 November 2026

- Re-reviewed the host-lock proposal against the actual queue lease/reaper architecture. A host-local lock alone is insufficient: the database can expire/release a GPU reservation independently while a worker is paused inside the lock after its last heartbeat.
- Corrected `backend/model-server/GPU-LAUNCH-FENCING-DESIGN.md` in commit `1a498fe36be40b1fc48a040995ed0f53fb964ffd`.
- The corrected protocol now requires BOTH (1) one shared host-local interprocess lock and (2) a durable database `launch_pending` intent created atomically against the exact active lease/reservation/host/GPU identity. Lease-expiry SQL must preserve/quarantine reservations with active launch intents. The worker transitions intent to running only after Docker visibility; the host agent may revoke an abandoned intent only while holding the same host lock and after Docker inspection. The trusted sandbox entrypoint must validate a scoped intent before importing model adapters or initializing CUDA; never pass the general worker or GPU-agent token into model code.
- Required schema/API, reaper, host-agent, worker, entrypoint, independent-process and database race-test tasks are now enumerated. This is design only; no code or migration changed. GPU agent remains disabled and generation remains blocked.


## Repository-specific GPU launch-fencing integration review — 29 November 2026

- Inspected migrations `0016`, `0017`, `0018`, worker API/client, queue-store adapter, and GPU host-agent reconciliation implementation.
- Found both the reservation-sync trigger in `0017` and the expired-job reaper embedded in the GPU claim RPC redefined in `0018` must be changed. The claim RPC's own expiry update can requeue a job before the trigger sees the row; fixing only the trigger would leave a stale-launch gap.
- Existing `0018` reconciliation candidates are only released `lease_expired` reservations; existing confirm checks host/GPU/reservation identity but has no launch nonce/state. Both candidate and confirm RPCs need explicit launch-intent semantics.
- Added repository-specific state machine and transaction requirements to `backend/model-server/GPU-LAUNCH-FENCING-DESIGN.md`, commit `edf1c752db890cc1667222f8191630cc762a4f9f`.
- Design calls for a durable launch intent to hold the reservation against both reaper copies; a tiny bootstrap container must wait for a narrowly scoped intent-validation endpoint before importing model code/initializing CUDA; host reconciliation must revoke the exact intent only after same-host lock + complete Docker inspection proves no matching container is running.
- This was a source review and documentation change only. No migration authored/applied, no worker or host-agent code changed, no GPU agent enabled, no deployment, model download or inference. Generation hard stop remains.

## Additional GPU launch-intent race review — 29 November 2026

- CI for checkpoint commit `82828c185708c2ae397a0bc8a2d2e20745676bba` completed successfully: workflow run `46229301635`; both `syntax` and `model-server` jobs passed. This validates the existing code/test suite at that commit, not the new design-only change below.
- Further review found the `0018` expired-job reaper must exclude active launch-intent jobs from its job-row UPDATE, not merely rely on the `0017` reservation trigger. Otherwise the job could be requeued while its GPU reservation remains held, permitting a second claim of the same logical job.
- Cancellation/admin-failure trigger paths must also preserve active launch intent until the worker or host agent proves the sandbox stopped. Intent deadline is only a reconciliation threshold; it must never release a GPU by itself.
- Runtime bootstrap must wait for the durable `container_running` transition before model/CUDA initialization. Added worker pause, Docker-start-before-transition, cancellation, idempotency/unknown-API-outcome and row-lock-order requirements to `GPU-LAUNCH-FENCING-DESIGN.md`, commit `2e5520f9cdc14f83cdb7217a80abcfe091106177`.
- This is design/documentation only. No migration/code/DB operation/deployment, no GPU host or model weights. GPU agent remains disabled; generation hard stop remains.

## PostgreSQL and runtime-bootstrap test harness review — 29 November 2026

- Found an existing real PostgreSQL migration/integration harness in `backend/model-server/test_queue_postgres.py`; it applies migrations 0010–0020 using `ASTRA_TEST_DATABASE_URL` and provisions test GPU devices/profiles. The next migration must be appended to its migration sequence and exercised there with transaction/concurrency cases. `test_queue_migration.py` is a separate static SQL contract suite and should also assert grants, constraints, and both expiry paths.
- Found a critical runtime ordering issue: `astra_sandbox_entrypoint.py` imports runtime registry and model adapters at module import time, before `main()`; authorization inside `main()` would be too late. The future implementation must split a standard-library-only bootstrap, validate scoped launch authorization, and only then import model runtime modules. A subprocess test must prove invalid authorization exits before adapter import side effects.
- Added these concrete harness findings to `GPU-LAUNCH-FENCING-DESIGN.md`, commit `3fcd498d300305443f5c4275b04ea9598f268323`.
- CI run `46229425525` was started for prior checkpoint commit `62864938684e2ef2fe30120ad5ea6a19c4a67615`; it was still in progress at last poll. The prior run `46229301635` for commit `82828c185708c2ae397a0bc8a2d2e20745676bba` passed both jobs. No CI claim is made for the newer design-only commits.
- Documentation/source review only. No migration, code, DB mutation, deployment, GPU setup, model download, or inference. GPU agent disabled; generation remains blocked.


## Shared GPU launch-lock primitive checkpoint — 29 November 2026

- Added `backend/model-server/gpu_launch_lock.py`, a POSIX `flock`-based interprocess lock with bounded acquisition, absolute-path validation, symlink rejection, regular-file/owner/link-count checks, and restrictive file permissions. This is a serialization primitive only; it does not itself fence database lease expiry.
- Added `backend/model-server/test_gpu_launch_lock.py` covering two independent processes contending for one lock, timeout behavior, symlink rejection, and invalid configuration.
- Commits: `06b15f1` (lock primitive), `67b1ce0` (tests).
- CI for head `67b1ce0acbf21fbeecb5b8d620111ac924b021cf`: push run `46230654152` and PR run `46230657543`; both syntax and model-server jobs completed successfully.
- PR #20 remains open, draft, unmerged; base `feature/astra-cloud-memory`, head `feature/astra-creative-skills`.
- Important: the lock is not yet integrated into worker launch or host-agent reconciliation, and durable database launch intent is still absent. Do not enable GPU workers/reconciliation or relax the creative-generation hard stop. No migration applied, host configured, secret provisioned, model downloaded, or inference performed.


## GPU launch-lock path hardening — 29 November 2026

- Hardened `gpu_launch_lock.py`: lock parent directory must be owned by the effective user and not group/world writable; every path component is checked for symlink resolution; `..` traversal is rejected; lock file remains a single-link regular file with mode 0600.
- Added regression tests for unsafe directory permissions, symlinked directory components, hard-linked lock files, and path traversal, in addition to independent-process mutual exclusion and timeout tests.
- Commits: `e0eb071e4fd28e411437f138ed6ebbcf2a8df5ae`, `b0d63ebf91facdf03d683802844b88a7f8dbcfe0`, `12e39c06b90e7e1abd1982b11864bc12896b0d1a`, `d2faf3a1c89bf12d61cb00738e818f047994817b`, `ebf5614f767d2a7993a8477ebae10f48e9431608`.
- CI for latest code commit `ebf5614f767d2a7993a8477ebae10f48e9431608`: push run `46231202260` and PR run `46231206559`; syntax and model-server jobs passed in both.
- This remains the lock primitive only; it is not integrated into worker/host-agent launch paths and does not replace durable database launch intent. Keep GPU worker/reconciliation disabled and creative generation blocked.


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


## Natural-language image queue integration coverage — 1 December 2026

- Added `backend/creative-queue-integration.test.mjs` in commit `1cd34b131e78602870eed2c5185bcf3d3c487d13`.
- The mocked Cloudflare Worker integration test covers signed-in user verification, natural-language image-intent classification, prompt moderation, quota reservation, authenticated private-queue submission, and the structured `queueJob` response consumed by the existing ASTRA chat polling flow.
- Negative-path coverage proves an unsafe prompt is rejected before quota reservation/queue submission, and a private-queue rejection releases the reserved image allowance instead of claiming a job was accepted.
- CI push run `46623977401` and PR run `46623967538` both passed all three jobs: `syntax`, `model-server`, and `windows-cpu`.
- This is mocked integration coverage only. It does not start a GPU, claim a real job, run inference, test live private storage/moderation, or prove a deployed Worker-to-model-server connection.
- No migrations, secrets, deployment, production flags, paid resources, or generation settings were changed. PR #20 remains open/draft/unmerged.
- Next no-Colab work: continue auditing durable chat/job recovery and worker-presence readiness, with the distinction that ephemeral presence alone does not authorize queue claims. Keep generation disabled until the persistent worker, moderation, storage, and approval gates are independently verified.


## Durable ASTRA image-job recovery — 1 December 2026

- Updated `astra-page.js` so accepted image jobs are persisted in the assistant's conversation message before status polling begins. The persisted reference is a validated job UUID marker, not a signed image URL.
- Cloud conversations persist the marker through the existing owner-scoped `ASTRACloud.appendMessages` path; local-only conversations use the existing device memory store. Storage must confirm success before the send flow treats the job as persisted.
- On conversation restore, ASTRA recognizes the marker, authenticates with the current user's session, checks the existing user-scoped queue status endpoint, resumes polling active jobs, and requests a fresh private asset URL after success.
- Recovered images are attached beside their original assistant message. The internal marker is hidden from the UI, excluded from future model history, and stripped from conversation exports.
- Added `backend/creative-queue-recovery.test.mjs` covering immediate success + fresh URL retrieval, resuming a still-running job, rejection of malformed job IDs before network access, and rejection of unsafe asset URLs.
- Latest code head `445469dc5e5bf4e8e6bf9e50880d83f1fdc579ef`; CI run `46625729563` passed all three jobs: `syntax`, `model-server`, and `windows-cpu`.
- This validates browser-source syntax and mocked authenticated queue recovery. It does not prove browser-level Supabase behavior, a deployed private queue, live storage authorization, a running GPU worker, or real image inference.
- No migrations, secrets, production flags, deployment, paid services, or PR merge were performed. PR #20 remains open/draft/unmerged.
- Remaining no-Colab checks: a browser session test with real sign-in and a mocked queue response, then a final review of worker-readiness gates. Real GPU inference remains a separate Colab/runtime milestone.


---

## ASTRA intelligence, plugins, AI Builder and Website Studio continuation — 3 December 2026

### Active feature chain and safety boundary

- Current working branch: \`feature/astra-ai-builder-workspace\`.
- Current verified head: \`25078d4d77ea4dbd02dfca44c18740e0e809eeb1\`.
- New draft PRs:
  - PR #35 — [Evidence-first web research routing](https://github.com/ovuvip999999-art/ASTRALORE-Website/pull/35), based on \`feature/astra-action-approvals\`.
  - PR #36 — [Trusted ASTRALORE Pages preview origin policy](https://github.com/ovuvip999999-art/ASTRALORE-Website/pull/36), based on PR #35.
  - PR #37 — [AI Builder model project workspace](https://github.com/ovuvip999999-art/ASTRALORE-Website/pull/37), based on PR #36.
- All three PRs remain open, draft, and unmerged. Production \`main\` was not changed.
- Do not merge this nested feature chain directly into \`main\` without a separate integration/rebase review. GitHub compare currently reports the feature chain and \`main\` as diverged, with \`main\` eight commits ahead. Keep production isolated.

### PR #35 — evidence-first web research

- Added explicit evidence/citation/fact-check intent detection to \`backend/web-search.mjs\`.
- ASTRA now routes requests such as source-backed explanations, citation requests, research/study questions, and fact-checking to the existing Google Search Grounding + Tavily pipeline.
- Stable concept explanations such as Newton's second law remain on the fast no-search path.
- Restricted-query checks still run before provider access.
- Existing per-user \`network.read\` permission and source provenance/citation handling are reused; no new provider or paid API was added.
- PR #35 CI passed: research, syntax, Windows CPU, model-server, browser chat/image, and preview Worker connectivity. Both Pages preview checks succeeded.
- Google Search Grounding still requires the server-only \`GOOGLE_GEMINI_API_KEY\`; Tavily keyless fallback remains the fallback when Google is not configured. No live Google credential verification has been completed.

### PR #36 — Pages preview origin policy

- Extracted Worker origin checks into \`backend/origin-policy.mjs\` with regression tests.
- Added support for branch/deployment preview hostnames only under the exact ASTRALORE Cloudflare Pages project suffixes \`astralore-aeb.pages.dev\` and \`astralore-website.pages.dev\`.
- Rejects lookalike domains, HTTP branch previews, malformed host labels, paths, credentials, and non-string origin values.
- No broad \`*.pages.dev\` wildcard is allowed.
- PR #36 CI passed: research, syntax, Windows CPU, model-server, browser chat/image, preview Worker connectivity, and both Pages previews.
- Important: this validates the feature-branch Worker source and origin-policy tests. The isolated preview Worker has not yet been redeployed from this branch; the existing preview Worker still needs a controlled preview-only deployment before the new origin policy is live there.

### PR #37 — AI Builder workspace

- Added \`ai-builder.html\`, \`ai-builder.css\`, and \`ai-builder.js\`: dedicated model-project workspace linked from ASTRA and Website Studio.
- Added \`ai-builder-project.mjs\` and tests for bounded project manifests, model task/method/runtime enums, training settings, and dataset metadata limits.
- Supports local project save/open/delete, dataset metadata selection, validation, and JSON configuration export.
- Dataset file bytes are not uploaded; only filenames and sizes are retained in the local project manifest.
- The Train Model control is intentionally disabled. No model weights are downloaded, no code is executed, no training/inference job is started, and no model deployment is claimed. This is a configuration workspace, not a live training service.
- Projects are saved in this browser's \`localStorage\`; they are not synced to Supabase.
- Added \`backend/browser/ai-builder.browser.test.mjs\` to verify save/reload/validation/export and no external data upload.
- Updated \`backend/GOOGLE-OAUTH-SETUP.md\` with the current preview return URL and the required Supabase migration sequence.
- PR #37 latest CI passed: research, ZIP export, syntax, Windows CPU, model-server, preview Worker connectivity, browser chat/image (including AI Builder browser test), and both Pages previews.
- Latest Pages branch preview:
  - ASTRA/AI Builder: https://feature-astra-ai-builder-wor.astralore-aeb.pages.dev
  - Website Studio project: https://feature-astra-ai-builder-wor.astralore-website.pages.dev
  - AI Builder page: https://feature-astra-ai-builder-wor.astralore-aeb.pages.dev/ai-builder.html

### Existing plugin and Website Studio state carried forward

- The existing feature chain already includes multi-provider research, GitHub repository search/details, per-user plugin enablement/permission grants, bounded multi-step read-only planning, action approvals, Google OAuth/PKCE, encrypted token storage, and read-only Gmail/Calendar handlers.
- Google Connected Apps is implemented in the feature branch, but Google account connection is not yet live until preview-only secrets and database migrations are configured and a Google consent flow is verified.
- Required Google OAuth/plugin migrations, in order:
  1. \`20261203_astra_user_plugins.sql\`
  2. \`20261204_astra_google_oauth_vault.sql\`
  3. \`20261204_astra_google_oauth_extensions.sql\`
  4. \`20261204_astra_google_oauth_service_role_grants.sql\`
- Preview Worker secrets must be set in Cloudflare Dashboard, not committed or pasted into chat: \`GOOGLE_OAUTH_CLIENT_ID\`, \`GOOGLE_OAUTH_CLIENT_SECRET\`, \`GOOGLE_OAUTH_REDIRECT_URI\`, \`ASTRA_OAUTH_RETURN_URL\`, \`ASTRA_OAUTH_STATE_SECRET\`, \`ASTRA_OAUTH_ENCRYPTION_KEY\`, and server-only \`SUPABASE_SERVICE_ROLE_KEY\`. \`GOOGLE_GEMINI_API_KEY\` separately enables Google Search Grounding.
- Website Studio already has local IndexedDB project persistence, sandboxed preview, ASTRA file-manifest generation, ZIP export/import, and optional Supabase cloud project sync. Cloud sync still requires its reviewed migration and manual owner-isolation verification; no Supabase migration was applied as part of PRs #35–#37.

### Exact next work

1. Complete a controlled preview-only Worker deployment from the feature chain, then verify CORS from the current branch Pages preview.
2. Configure Google Search Grounding and Google OAuth secrets in the preview Worker; apply only the reviewed preview/test Supabase migrations and verify Google consent, Gmail read-only search, Calendar read-only events, plugin disable, permission revoke, and disconnect.
3. Browser-test Website Studio local persistence, ZIP import/export, sandboxed preview, and project switching; verify cloud RLS in a test database before applying any cloud-project migration.
4. Keep the feature chain draft/unmerged until its divergence from \`main\` is reconciled and the owner approves integration.
5. Treat AI Builder training as not implemented. Its next milestone is a real authenticated training-job contract and an approved runtime/resource budget; do not enable training merely because a project manifest validates.

No production deployment, production migration, paid compute, billing change, or generation activation was performed during this continuation.


### Final browser and CI checkpoint — 3 December 2026

- Latest branch head: \`189c019ad486211fd00da1f6ef3bf5fe0c9fad3c\`.
- Added and passed \`backend/browser/website-studio.browser.test.mjs\`. The Chromium suite now passes 4/4:
  1. AI Builder local project save, reload, validation, export, and no dataset upload.
  2. Authenticated ASTRA chat-to-image queue UI flow with mocked private queue output.
  3. Unauthenticated ASTRA chat/image request is refused before API access.
  4. Website Studio autosave/restore, project switching, sandbox preview, static checks, ZIP export and import.
- The first Website Studio browser run failed only because the test treated the page's existing Google Fonts requests as unexpected external calls. The test was corrected to allow the known CDN/font assets while still rejecting other external requests; the final 4/4 browser run passed.
- Latest CI:
  - ASTRA Cloud Memory Validation run \`47077820590\`: syntax, Windows CPU, model-server, preview Worker connectivity, and browser jobs all passed.
  - ASTRA Multi-Provider Research run \`47077820719\`: passed.
  - Website Studio ZIP export run \`47077820459\`: passed, including independent archive verification.
  - Both Cloudflare Pages projects deployed the branch preview successfully.
- Current Pages branch preview aliases:
  - \`https://feature-astra-ai-builder-wor.astralore-aeb.pages.dev\`
  - \`https://feature-astra-ai-builder-wor.astralore-website.pages.dev\`
- The AI Builder page is \`https://feature-astra-ai-builder-wor.astralore-aeb.pages.dev/ai-builder.html\`.
- The Connected Apps description now accurately states that Gmail/Calendar data access requires enabling the corresponding plugin and granting \`account.read\`.
- PR #35, #36, and #37 remain open, draft, and unmerged. Production \`main\` remains unchanged. The preview Worker has not been deployed from this feature branch; Google OAuth and live Google Search Grounding still require preview-only secrets, reviewed test migrations, and owner-side verification.


### Plugin controls browser verification — 3 December 2026

- Found a real UI wiring defect: the plugin catalog rendered per-plugin \`SAVE SETTINGS\` buttons, but no click handler submitted the selected settings to the authenticated \`POST /plugins\` endpoint.
- Fixed \`astra-page.js\` to submit the exact \`toolId\`, \`enabled\` state, and checked \`grantedPermissions\` from the selected plugin card. The Worker remains responsible for validating declared permissions and saving owner-scoped preferences.
- Added \`backend/browser/astra-plugins.browser.test.mjs\`:
  - Verifies Web Search enablement and \`network.read\` grant are submitted to the Worker.
  - Verifies Connected Apps displays the read-only Google connection status.
  - Verifies signed-out users trigger no plugin or Google account API requests.
- The first test attempt exposed a test-fixture issue (the plugin modal was still open when the Connected Apps button was clicked); the fixture now closes the modal before testing the second dialog.
- Latest browser suite passes 6/6 in Chromium: AI Builder, ASTRA image queue flow, unauthenticated chat guard, plugin settings save, signed-out plugin/Google access guard, and Website Studio persistence/sandbox/ZIP round-trip.
- Latest branch head at this checkpoint: \`764a98d57d50bd5710a964e73bbaa3e65f69ab52\`.
- Latest ASTRA Cloud Memory Validation run \`47078889804\` passed all five jobs: browser, syntax, Windows CPU, preview Worker connectivity, and model-server.
- Latest research run \`47078889809\` passed; latest ZIP-export run \`47078889900\` passed. Both Cloudflare Pages branch previews deployed successfully.
- PR #37 remains open/draft/unmerged and mergeable. PRs #35 and #36 remain open/draft/unmerged. Production \`main\` remains untouched.
- Preview Worker deployment, Google OAuth secret configuration, Google Search Grounding key configuration, and required Supabase preview migrations are still outstanding; passing mocked tests do not represent live Google provider or account verification.


### ASTRA search routing, plugin consent, and preview deployment — 3 December 2026

- Latest feature branch head: \`5532d307ed32e783705b982f89100095aa074508\`.
- Fixed a real mixed-intent routing bug: Worker code had an over-escaped explicit-search regular expression, so explicit web-search requests could be missed when combined with Gmail or GitHub intents. The Worker now imports the shared \`isExplicitWebSearch()\` detector from \`web-search.mjs\`.
- Expanded explicit search detection to recognize Google and combined Google/web requests.
- Improved deterministic search query extraction so phrases such as \`Search Google and the web for the latest NASA Artemis update\` pass only the actual topic to providers, not the full instruction. Preserved generic \`search for\` routing.
- Added unit tests for explicit Google/web search intent and focused query extraction. The research workflow passes.
- Security improvement: fresh accounts now receive no external, account, or device plugin permissions by default. A missing preference is not treated as consent. Local-only calculator/text tools remain available; Web Search, public GitHub research, Gmail, and Calendar require an explicit per-user enablement and declared permission grant.
- Added a regression test proving fresh accounts cannot call permissioned plugins until they opt in; documented this behavior in the plugin architecture.
- Updated \`.github/workflows/deploy-astra-preview-worker.yml\` so this feature branch is included in the isolated preview Worker deployment trigger.
- Preview Worker deployment succeeded from this branch:
  - URL: \`https://astralore-astra-api-preview.astralore.workers.dev\`
  - Cloudflare version: \`eb2fe151-710a-422f-8c02-bb75dab3ecea\`
  - Workflow run: \`47080325154\` (success)
- A subsequent preview deployment after the plugin opt-in change also succeeded:
  - Workflow run: \`47080557856\` (success)
  - Deployed source includes the explicit opt-in plugin-management behavior.
- Latest ASTRA Cloud Memory Validation for head \`5532d307...\`: run \`47080589863\` passed all five jobs — Chromium browser suite, preview Worker connectivity/CORS, model-server, syntax, and Windows CPU-only suite.
- Latest ASTRA Multi-Provider Research run \`47080590017\` passed. Latest Website Studio ZIP export run \`47080589925\` passed.
- Earlier intermediate research runs at \`80eb8c0\` and \`23f9793\` failed because the new search extraction test exposed a missed generic \`search for\` case. The parser was corrected and the final research workflow passed at \`b3e236a\` and again at \`5532d30\`.
- PR #37 remains open, draft, and unmerged; base is PR #36's feature branch. Production \`main\` remains unchanged.
- Live Google Search Grounding still requires \`GOOGLE_GEMINI_API_KEY\` to be configured as a Preview Worker secret. Without it, the code uses Tavily keyless fallback if that provider is reachable.
- Live Gmail/Calendar access still requires the reviewed Supabase migrations, preview Google OAuth client/secrets, and a real Google consent/account test. No migration or Google secret was applied by this work.
- Passing CI and deployment verify code, preview Worker deployment, and CORS; they do not claim that live Google Grounding, Gmail, or Calendar access has been configured or tested.


### Preview database isolation safeguard — 3 December 2026

- Security review found that [env.preview.vars] in backend/wrangler.toml duplicated the production Supabase URL and publishable key. That meant the preview Worker could attempt to access production account data even though preview migrations were described as test-only.
- Corrected the preview configuration: SUPABASE_URL and SUPABASE_ANON_KEY are now empty in the preview environment until a dedicated test Supabase project is configured. The top-level production settings were not changed.
- Updated backend/GOOGLE-OAUTH-SETUP.md to require a separate Supabase test project and explicitly prohibit using production project credentials or applying preview migrations to production.
- The isolated preview Worker redeployed successfully after this safeguard: workflow run 47080966570 (success). The preview Worker remains at https://astralore-astra-api-preview.astralore.workers.dev.
- This is intentionally fail-closed: preview UI pages deploy, but authenticated preview chat, plugin persistence, and Google OAuth are not considered live until the dedicated test Supabase URL/key and test-only migrations are configured.
- Research unit workflow passed on the configuration-change head: run 47080976712. ZIP export passed: run 47080976804. The full validation workflow was cancelled by a newer branch update; the preceding code head 5532d30 had passed all five validation jobs in run 47080589863. The Wrangler preview deployment itself validates the updated TOML and deploy.
- Latest branch source commit at this checkpoint: 7f10e04889854a4f59b3b651070c2e02ac2b07fd; documentation follow-up commit: d7b31a4afec5f6c674fb10835cbf7f1e5666fe35.
