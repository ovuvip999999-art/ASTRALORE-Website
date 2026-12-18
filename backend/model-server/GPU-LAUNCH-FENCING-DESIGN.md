# ASTRA GPU launch/reconciliation fencing design

Status: launch-fencing code and CPU/PostgreSQL tests are implemented on this branch. The migration is not applied to production; no GPU host deployment or real-host validation has occurred.

Date: 29 November 2026

## Problem

Docker inventory reconciliation is not atomic with worker launch. A worker can be paused after claiming a reservation but before invoking Docker. Its lease can expire; the host agent can observe no container and confirm the reservation stopped; then the old worker can resume and launch a container carrying the reconciled reservation ID.

A host-local file lock alone is not sufficient if the database lease-expiry process can release the reservation independently while the worker holds the lock. A worker can acquire the lock, validate/heartbeat its lease, pause, and resume after the database lease has expired. Therefore the database must understand an in-progress launch intent and must not release that reservation merely because the ordinary job lease expires.

## Required invariant

For each GPU reservation, one of the following must be true:

- A valid worker lease owns the reservation and no launch intent is active.
- A durable launch intent fences the reservation against ordinary lease-expiry release while the worker performs the launch critical section.
- The host agent has acquired the same host-local fence, proven no matching container exists/runs, atomically revoked any abandoned launch intent, and confirmed cleanup.
- Any ambiguous state leaves the GPU quarantined.

A stale worker must never start model/GPU initialization after the reservation has been reconciled.

## Required two-layer protocol

### Layer 1 — host-local interprocess fence

Use one administrator-provisioned host-local Linux OS file lock shared by the worker process and GPU host agent. It must be on a local filesystem, not NFS/object storage; use a trusted directory and regular lock file; reject symlinks and unsafe ownership/permissions; and never fall back to a per-process lock. Both processes must use exactly the same configured path. Unsupported OS/filesystem or lock errors fail closed.

Worker launch and host reconciliation must hold the same exclusive lock across their respective critical sections. The host agent must re-fetch/revalidate each candidate while holding the lock, inspect all Docker containers (including stopped ones), and keep the lock through the control-plane confirmation.

### Layer 2 — database launch-intent fence

Before Docker launch, while holding the host lock, the worker must call a new authenticated control-plane operation that atomically validates the exact job lease token, job ID, reservation ID, host ID, and GPU UUID, then transitions the reservation to a durable `launch_pending` state with a bounded launch-intent deadline/nonce.

The lease-expiry/reaper SQL must be changed so an active `launch_pending` intent cannot be treated as an ordinary released reservation. If the ordinary lease expires while the worker is paused with the lock held, the reservation remains quarantined/held; it cannot be returned to the GPU pool or cleared by a scan that cannot acquire the host lock.

The worker then starts Docker with the exact job/reservation/launch-intent identity and waits for bounded Docker inspection to prove the exact container is visible and running. While still holding the lock, it calls a control-plane operation to transition `launch_pending` to `container_running` (or an equivalent durable state). Only after that acknowledgement may it release the lock and continue inference.

If Docker launch/inspection or the state transition is ambiguous, the worker must terminate/remove the named container and require confirmed cleanup. Failure to confirm cleanup leaves the reservation quarantined and the worker must not claim another job.

### Host-agent reconciliation critical section

1. Fetch candidate reservations.
2. For each candidate, acquire the exact same host-local lock.
3. Re-fetch the exact reservation's current state while holding the lock.
4. List every container carrying the reservation label with `docker ps --all`; inspect every container state.
5. If any matching container is running, do not confirm.
6. If a `launch_pending` state exists but no container is present, the host agent may revoke it only through an atomic control-plane operation that checks its exact nonce/deadline and confirms the same reservation is still eligible. It must not blindly clear a pending launch.
7. Only after proving no matching container is running and revoking any abandoned launch intent may it confirm the reservation stopped, still holding the host lock.
8. Release the lock only after the control plane acknowledges the final state. Any API/Docker/lock error fails closed.

The lock prevents a live worker from crossing reconciliation while the database launch-intent state prevents ordinary lease expiry from invalidating a worker paused inside the lock. Both are required.

## Runtime-side defense

The trusted container entrypoint must validate the exact launch-intent identity before importing model adapters, loading model weights, initializing CUDA, or allocating GPU memory. This should be a narrow, short-lived, reservation-bound authorization—not the worker's general API token. It must fail closed if the reservation is expired, revoked, mismatched, or cannot be checked. The control plane should transition the intent to a durable running state only after Docker visibility is established; the runtime check verifies that state before model initialization.

Do not pass the general worker token or GPU-agent token into model code. Use a scoped launch-intent credential or authenticated host-local control channel with a narrowly defined validation endpoint. The credential must be bound to job, reservation, host, GPU, and intent nonce; it must not authorize another job or reservation.

## Implemented control-plane/schema work

- Add explicit reservation launch state and a unique intent nonce/deadline with constraints and indexes.
- Add authenticated worker endpoint/RPC to begin launch intent; validate exact active lease + reservation + host/GPU identity in one database transaction.
- Change lease-expiry/reaper behavior so active launch intent cannot be released as an ordinary expired reservation.
- Add authenticated worker endpoint/RPC to mark the exact launch intent/container as running.
- Add host-agent endpoint/RPC to revoke an abandoned intent only after the host lock is held and Docker inspection proves no matching container exists.
- Ensure the final stopped confirmation rejects active, non-revoked launch intents and mismatched host/GPU/reservation identities.
- Define cleanup behavior for expired intent, worker crash, API timeout, duplicate requests, and idempotent retries. Unknown outcomes remain quarantined.

## Validation completed in CI; remaining production validation

- Independent-process lock test: worker owns the lock; host agent cannot reconcile until worker exits the launch critical section.
- Reverse ordering: host agent reconciles first; stale worker subsequently obtains lock but database launch-intent creation is rejected and Docker is never invoked.
- Pause-before-lock: expire/reconcile reservation, resume worker, prove no launch intent and no Docker launch.
- Pause-after-lock/before launch intent: expire ordinary lease; worker's intent transaction must reject.
- Pause-after-launch-intent/before Docker: ordinary lease expiry must not release the reservation; host agent must block on lock.
- Worker crash after intent but before Docker: OS releases lock; host agent inspects Docker, revokes exact abandoned intent, and only then confirms stopped.
- Worker crash after Docker launch: host agent finds running container and refuses release.
- Docker launch ambiguity/inspection failure: cleanup must be confirmed or reservation remains quarantined.
- Runtime entrypoint rejects missing, expired, revoked, or mismatched intent before adapter import/model initialization.
- Valid active lease/intent launches normally.
- Lock misconfiguration, symlink, unsafe permissions, or unsupported filesystem fails closed.
- Exercise independent OS processes and database transaction behavior; mocked threads alone are insufficient.

## Operational constraints

- Worker and host agent must run on the same physical host and share one local lock file and Docker daemon. Remote worker, multiple Docker daemons, rootless Docker context mismatch, or a second host must be rejected unless a separately proven fencing design is implemented.
- Lock path and ownership must be provisioned by the administrator; application must not silently create a fallback lock in a user-writable directory.
- This protocol does not replace moderation, licensing review, zero-cost usage protection, output inspection, or explicit operator approval.
- No migration, production configuration, secret, host agent, GPU, model download, or inference is authorized by this document.

## Acceptance gate

Do not enable `ASTRA_GPU_AGENT_API_ENABLED`, deploy the GPU host agent, or enable generation based on branch CI alone. The database launch-intent state machine, shared host-local lock, scoped runtime validation, and CPU/PostgreSQL race tests are implemented on this branch. Production still requires code review/merge, an approved migration rollout, coordinated host deployment, real-host Docker reconciliation tests, and explicit operator approval.


## Repository-specific integration findings — 29 November 2026

The current implementation was traced before proposing a migration:

- `0016_astra_gpu_atomic_reservations.sql` creates `astra_gpu_reservations` and the GPU claim RPC. That claim RPC itself requeues/terminates expired `running` jobs before it selects another job.
- `0017_astra_gpu_crash_quarantine.sql` replaces `astra_sync_gpu_reservation_from_job()`. Its trigger currently marks the reservation released for any non-live-running job update; lease expiry permanently quarantines the physical device.
- `0018_astra_gpu_host_reconciliation.sql` adds `sandbox_stopped_at`, exposes candidates only after the reservation has already been released for `lease_expired`, and confirms stop based on host/GPU/reservation identity. It has no launch-intent state or nonce check.
- The same migration `0018` redefines `astra_claim_generation_job_on_gpu()` and contains another expired-job reaper update. Both claim-RPC reaper copies must be changed; fixing only the trigger is insufficient.
- `worker_api.py` authenticates worker and host-agent tokens separately. `PrivateWorkerClient.heartbeat()` currently validates only job ID + lease token. Host-agent pending/confirm APIs currently do not acquire a host-local lock or pass an intent nonce.
- `gpu_host_agent.py` currently fetches candidates, inspects all matching Docker containers (including stopped ones), then confirms. There is no shared lock with the worker launch path.
- The sandbox worker launches through its adapter; runtime/container entrypoint must be found and changed so scoped launch authorization is checked before model adapter imports/CUDA initialization.

### Required database state machine

Add columns to `astra_gpu_reservations` (exact names to be fixed in migration review):

- `launch_state`: `not_started`, `launch_pending`, `container_running`, `revoked`.
- `launch_intent_nonce`: fresh UUID for each launch attempt.
- `launch_intent_expires_at`: bounded deadline for the host agent's recovery workflow.
- `container_id` (or equivalent verified Docker identity) once known.
- `launch_state_updated_at` for audit/diagnostics.

Use a constraint so nonce/deadline are present only for an active intent, and ensure intent nonce cannot be reused. Never infer a successful launch from a worker-supplied boolean alone.

1. **Begin intent RPC:** worker-authenticated, receives job ID, lease token, reservation ID, host ID, GPU UUID and worker ID. In one transaction, lock job then reservation then device in a single documented order; verify job is running, lease token matches, lease is unexpired, cancellation is false, reservation is unreleased and belongs to that exact job/worker/device, device belongs to the configured host/GPU, and no other active intent exists. Set `launch_pending` plus new nonce/deadline. Return only the scoped intent material.
2. **Reaper changes:** both the job-expiry update in the GPU claim RPC and the reservation-sync trigger must recognize an active `launch_pending` intent and refuse to requeue/release it. The device remains unavailable. A timed-out intent is NOT automatically released by a clock; it becomes a host-reconciliation candidate.
3. **Container visibility transition:** after Docker reports the exact reservation-labelled container running, worker RPC atomically checks the same job/reservation/nonce/host/GPU and transitions `launch_pending` to `container_running`, recording the exact container ID. Idempotent retry may return success only for the same identity.
4. **Runtime authorization:** container starts in a tiny bootstrap/wait mode, not the model runtime. It calls a narrowly scoped validation endpoint with a credential bound to job, reservation, host, GPU, nonce and container identity. The endpoint permits model imports/initialization only for the matching non-revoked `container_running` intent. The credential is not the general worker or GPU-agent token. Any mismatch/unavailable control plane exits before model initialization.
5. **Host reconciliation:** while holding the shared host-local lock, host agent re-fetches the reservation and intent state, inspects all matching containers, and then calls an atomic revoke RPC with the exact nonce. Revoke succeeds only if the intent is still the same, no matching container is running, and the reservation/device/job identities still match. Only after revoke acknowledgement can the existing stopped-confirmation path mark it stopped. Existing confirmation must reject every active intent, including `launch_pending` and `container_running`.
6. **Lock ordering:** every code path must acquire host lock before making launch/reconciliation state transitions; database row locks are acquired in one consistent order inside each transaction. Do not hold database transactions open across Docker commands or network calls. The host lock spans the short intent/launch/inspect/state-transition sequence, not model inference. If the worker crashes, OS releases the lock; database intent continues to hold the GPU reservation until host reconciliation proves no running container and revokes it.

### Migration review blockers

Before authoring a production migration, inspect the full definitions of the existing trigger and claim RPCs and the database test harness. In particular, verify the exact constraints and trigger firing order on `astra_generation_jobs`, and preserve the invariant that a job with a running lease cannot be silently requeued while an intent exists. Test concurrent transactions, duplicate RPCs, cancellation, lease expiry, intent timeout, host confirmation races, and API timeouts against PostgreSQL—not only mocked Python tests.

A branch-only migration and worker/host/runtime integration were subsequently implemented and tested. The migration remains unapplied to production; the GPU agent remains disabled and generation remains blocked.

## Additional state-machine edge cases identified — 29 November 2026

The migration review also needs to preserve the job lease, not just the reservation:

- In migration 0018, the expired-job reaper updates astra_generation_jobs from running to queued (or terminal status) and clears its lease fields. That update fires the 0017 reservation-sync trigger. If only the trigger is taught to preserve a launch intent, the job may still be requeued while its reservation remains fenced. A second worker could then claim the same logical job under another reservation. Therefore the reaper UPDATE must exclude jobs whose reservation has an active launch_pending or container_running intent; the trigger must independently refuse release as defense in depth.
- Cancellation and administrative failure updates also fire the reservation-sync trigger. An active launch intent must not be silently released by those paths. Cancellation should set/retain a cancellation request, then the worker must stop before launch or stop the container; host reconciliation must prove termination before revocation/release. The DB must not equate cancel_requested=true with sandbox termination.
- Intent deadline is a recovery threshold, not an automatic release time. Expiry must leave the reservation/device unavailable. It merely makes the intent eligible for host reconciliation after the host lock is acquired and Docker is inspected.
- Worker must check the intent deadline immediately before Docker launch. If the deadline has passed, it must not launch; it exits the launch critical section and leaves the intent for host reconciliation. It must never self-revoke an ambiguous Docker launch.
- Runtime bootstrap must wait for the worker's durable container_running transition before loading model code. A container that starts while the worker is paused after Docker run must not initialize CUDA/model weights. If worker crashes before the transition, host reconciliation sees the container and refuses release until it is stopped.
- A worker paused after the container_running transition may resume inference only if scoped runtime authorization still validates the exact reservation/container identity and the job has not been cancelled/revoked. If the control plane is unavailable, fail closed before inference.
- Every RPC must be idempotent for the exact same nonce and identity, and reject nonce reuse across a different job/reservation/host/GPU. Network timeout after a successful transaction is an unknown outcome: retry the exact idempotency key; never mint a second intent until the first is resolved.
- Row-lock order must be globally documented and followed by every RPC/trigger path. Proposed order: job row, reservation row, device row. Any existing claim function that locks device before job (or vice versa) must be reconciled to avoid deadlocks; PostgreSQL concurrency tests must prove it.

These cases are required migration design constraints, not optional polish. No implementation or migration was created in this review.

## PostgreSQL and runtime test-harness findings — 29 November 2026

- A real PostgreSQL integration harness already exists in backend/model-server/test_queue_postgres.py. It applies migrations 0010 through 0020 to an isolated test database from ASTRA_TEST_DATABASE_URL and has helpers for registering test GPU devices/profiles, enqueuing jobs, and claiming jobs. New migration 0021 must be added to this ordered migration list; add transactional/concurrency tests here rather than relying only on string assertions in test_queue_migration.py.
- backend/model-server/test_queue_migration.py is a static SQL contract suite. It currently reads migration files 0010 through 0020. Extend it with explicit contract checks for launch-state constraints, worker-only begin/mark-running RPC grants, host-agent-only revoke/confirm RPC grants, both expiry paths excluding active intents, and no direct table grants.
- The trusted entrypoint at backend/model-server/astra_sandbox_entrypoint.py currently imports runtime_registry, sd35_adapter and wan21_adapter at module import time (lines 15–17), before main() and before any request validation. Therefore merely adding an authorization check inside main() would be too late to meet the pre-import requirement. The implementation must split a tiny bootstrap module with only standard-library imports from the model runtime, validate scoped launch authorization first, and only then import runtime_registry/adapters. Add a subprocess test that makes those imports fail/record a marker and proves invalid authorization exits before any import side effect.
- The optional Docker host integration fixture uses a separate test-only entrypoint; do not treat its success as evidence that production runtime authorization is enforced. Add an explicit test for the production entrypoint and keep the host fixture separate.

These direct source observations informed the implementation documented below. They do not imply production migration application or live runtime readiness.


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


## Host deployment invariants (not yet deployed)

1. Run the worker process and GPU host agent on the same Linux host and same trusted service UID.
2. Set `ASTRA_GPU_LAUNCH_LOCK_PATH` to the exact same absolute path in both processes. If either process is containerized, mount the same host directory into both containers; two private container filesystems do not provide a shared lock.
3. The lock directory must already exist, be owned by that service UID, and not be group/world writable. The lock file is created mode `0600`; symlinked paths are rejected.
4. Do not enable the GPU-agent API or run migrations until the worker, host agent, and runtime are deployed as one coordinated release and the PostgreSQL integration suite plus real-host Docker reconciliation tests pass.
5. A lock timeout, database uncertainty, Docker uncertainty, or failed stop confirmation must leave the reservation held/quarantined. Never bypass the lock to restore throughput.

These are deployment requirements only. No host directory, shared mount, service account, or environment secret has been provisioned.


## Launch-expiry preflight correction — 29 November 2026

- Worker now validates the database-issued launch-intent expiry while holding the shared host lock and before Docker execution. Missing, malformed, timezone-naive, or implausibly long expiry values fail closed and retain the reservation; an already-expired intent is aborted using the exact idempotent abort RPC before any container is started.
- The first CI attempt caught a self-recursive abort helper introduced during the retry refactor. Corrected the helper to call the worker client's abort RPC, and the prelaunch abort callback now reuses that helper.
- Added regression coverage for expired-intent abort-before-Docker and malformed-expiry quarantine, while updating fixed-time test fixtures to generate future timestamps.
- Corrected head: `564e8b3989c963d82327618ef6da0862a33e2233`. Both push run `46235634578` and PR run `46235639078` passed syntax and model-server jobs.
- Migration remains unapplied, no GPU host is deployed, and generation remains blocked.
