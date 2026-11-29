# ASTRA GPU launch/reconciliation fencing design

Status: design only; not implemented or approved for production.

Date: 29 November 2026

## Problem

The host agent currently asks the control plane for expired reservations, lists every Docker container carrying each reservation label, and confirms a reservation stopped when no matching container is running. That scan is not atomic with a worker's Docker launch.

A worker can be paused after it has claimed a reservation but before it invokes Docker. The lease may expire; the host agent can observe no container and confirm the reservation; then the paused worker can resume and launch a container carrying the already-reconciled reservation ID. Container labels and a complete `docker ps --all` scan do not prevent this race.

## Required invariant

For one physical GPU host, **no sandbox launch may cross a successful reservation-reconciliation boundary**:

- If launch wins the host-side fence, reconciliation must wait and then observe the created container.
- If reconciliation wins the fence, a stale worker must be unable to launch using the expired/reconciled reservation.
- If the host cannot prove which side won, it must fail closed: do not launch and do not clear quarantine.

## Proposed implementation: one host-local interprocess fence

Use one trusted, host-local OS file lock shared by the GPU worker process and GPU host agent. It must be on a local filesystem (not NFS or an object mount), have administrator-controlled ownership/permissions, reject symlinks, and be configured to the exact same path by both processes. On the supported Linux GPU host, use an advisory exclusive lock with process-crash release semantics.

### Worker launch critical section

1. Worker receives the claimed job, lease token, and GPU reservation ID.
2. Immediately before Docker launch, acquire the shared host fence.
3. While holding the fence, call the authenticated control-plane heartbeat/lease-validation operation using the exact job ID and lease token. Treat timeout, malformed response, cancellation, or lease conflict as denial.
4. Only if the lease remains valid, start Docker with the job and reservation labels.
5. While still holding the fence, wait for bounded Docker inspection to prove that the exact labelled container exists and is running. A Docker CLI process starting is not proof that a container was created.
6. If launch or inspection is ambiguous, terminate the Docker client, force-remove the named container, and require confirmed removal. If cleanup cannot be confirmed, keep the GPU reservation quarantined and do not proceed.
7. Release the fence only after the container is confirmed visible/running or confirmed absent and cleaned up. Normal generation then proceeds outside the fence; the running container will be visible to reconciliation.

The adapter must not accept a caller-supplied arbitrary authorization result. It must use the trusted worker client and exact lease credentials associated with the claimed job.

### Host-agent reconciliation critical section

1. Fetch candidate reservations from the control plane.
2. For each candidate, acquire the same host-local fence.
3. While holding it, re-fetch/revalidate that exact reservation is still eligible for reconciliation; do not rely only on an earlier stale candidate list.
4. List all matching Docker containers, including stopped ones; inspect each container state.
5. If any matching container is running, do not confirm.
6. If every matching container is proven stopped/absent, submit confirmation while still holding the fence.
7. Release the fence only after the control plane accepts or rejects confirmation. Any Docker/API error fails closed.

This ordering ensures a worker that was paused before acquiring the fence cannot launch after a successful confirmation: after it resumes and acquires the fence, its lease validation must be rejected. A worker that already owns the fence must finish making its container visible before reconciliation can inspect the host.

## Required tests before implementation is considered complete

- Two-process lock test: worker launch holds the fence; reconciliation blocks until the container becomes visible.
- Reverse-order test: reconciliation confirms while holding the fence; a stale worker subsequently acquires it, lease validation rejects, and Docker is never invoked.
- Pause-before-lock race: expire and reconcile the reservation, then resume the worker; no Docker launch.
- Pause-after-lock race: reconciliation cannot confirm while the worker owns the fence; if lease validation or Docker launch fails, no false confirmation is possible.
- Docker launch ambiguity: timeout/inspection error keeps the reservation quarantined and forces cleanup.
- Process crash while holding the lock: OS releases the lock; next host-agent pass inspects all labelled containers before any release.
- Lock misconfiguration, symlink, permissions failure, or unsupported filesystem: both worker launch and reconciliation fail closed.
- Existing active lease launches normally; existing running container prevents reconciliation.
- Test with independent processes, not only threads or mocked lock objects.

## Operational constraints

- Worker and host agent must run on the same physical host and share the same local lock file. A remote worker, multiple Docker daemons, rootless Docker context mismatch, or a second host cannot share this guarantee; those configurations must be rejected.
- The lock file path and ownership must be provisioned by the administrator. The application must not silently fall back to a per-process lock or a different default path.
- Locking serializes launch against reconciliation; it does not replace lease validation, Docker state inspection, container cleanup verification, job completion lease checks, or the existing generation hard stop.
- This is a host-local fencing layer, not a substitute for production moderation, licensing review, zero-cost usage protection, or operator approval.
- No migration, production configuration, secret, host agent, GPU, model download, or inference is authorized by this design document.

## Acceptance gate

Do not enable `ASTRA_GPU_AGENT_API_ENABLED`, deploy the GPU host agent, or enable generation based on this document. First implement the same-lock protocol in worker and host agent, add the independent-process race tests above, run CI, review host deployment assumptions, and obtain explicit operator approval.
