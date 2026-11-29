# ASTRA GPU launch/reconciliation fencing design

Status: corrected design proposal only; not implemented or approved for production.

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

## Required control-plane/schema work

- Add explicit reservation launch state and a unique intent nonce/deadline with constraints and indexes.
- Add authenticated worker endpoint/RPC to begin launch intent; validate exact active lease + reservation + host/GPU identity in one database transaction.
- Change lease-expiry/reaper behavior so active launch intent cannot be released as an ordinary expired reservation.
- Add authenticated worker endpoint/RPC to mark the exact launch intent/container as running.
- Add host-agent endpoint/RPC to revoke an abandoned intent only after the host lock is held and Docker inspection proves no matching container exists.
- Ensure the final stopped confirmation rejects active, non-revoked launch intents and mismatched host/GPU/reservation identities.
- Define cleanup behavior for expired intent, worker crash, API timeout, duplicate requests, and idempotent retries. Unknown outcomes remain quarantined.

## Required tests before implementation is considered complete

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

Do not enable `ASTRA_GPU_AGENT_API_ENABLED`, deploy the GPU host agent, or enable generation based on this proposal. First implement the database launch-intent state machine, host-local lock in worker and agent, scoped runtime validation before model/GPU initialization, independent-process and database race tests, CI, host deployment review, and obtain explicit operator approval.
