# ASTRA GPU-aware scheduling design

**Status:** partial database implementation added in migrations 0015–0016; worker/host integration remains unimplemented and no runtime behavior has switched to GPU-aware claims.

## Why the current logical slots are not GPU reservations

The queue migration `0014_astra_worker_capacity_fairness.sql` limits the number of running jobs globally and by request origin. It does not bind a job to a physical GPU or account for that device's free VRAM.

The current worker process has one configured `ASTRA_GPU_DEVICE`, and each process claims one job at a time. However, two or more worker processes can still be configured for the same GPU. Their startup preflights can observe the same free memory before either process starts inference. A database-wide count of four jobs therefore cannot prove that four jobs fit on the available hardware.

The runtime manifest already carries `min_vram_mb`. This is a minimum admission threshold, not a reliable peak-memory estimate. Actual demand depends on model revision, image dimensions, video duration, batch size, precision, attention implementation, allocator overhead, and runtime version.

## Required invariants

1. **One active generation per physical GPU by default.** Do not enable multi-job sharing on a device until measured peak VRAM profiles and isolation tests justify it.
2. **Reserve before claim.** A worker must atomically reserve a specific GPU capacity slot and claim one compatible queued job. It must never claim first and hope the GPU is free.
3. **Reservation is device-scoped.** A reservation identifies a stable host ID and GPU UUID, not just a mutable `nvidia-smi` index.
4. **Lease and reservation lifetimes are linked.** Heartbeats extend both; lease loss, cancellation, process exit, or expiry releases the reservation. Recovery must be safe after crashes.
5. **No stale capacity claims.** A worker must revalidate its reservation immediately before launching the sandbox. A stale or missing reservation means no inference.
6. **Internal/public fairness remains separate.** Keep origin-scoped claims and public caps, but calculate physical capacity across both origins so the same GPU cannot be double-booked.
7. **Fail closed when telemetry is unavailable.** Missing GPU UUID, invalid telemetry, unknown model profile, or reservation-store failure means no job claim.
8. **Logical slot limits remain upper bounds.** They never imply dedicated GPUs or guaranteed VRAM.

## Proposed components

### A. Stable GPU inventory agent

A small host-side component periodically reads `nvidia-smi` and publishes:
- stable host identifier;
- GPU UUID and model name;
- total and currently free VRAM;
- driver/runtime compatibility;
- agent heartbeat and observation timestamp.

It must reject malformed or stale observations. GPU index is retained only as a local launch selector; UUID is the identity used for scheduling.

### B. Model execution resource profile

Extend the reviewed model/runtime profile with conservative resource requirements. The profile must be keyed by immutable model ID + revision + runtime image digest and include:
- minimum free VRAM admission threshold;
- measured peak VRAM for each supported generation profile;
- safety headroom reserved for CUDA context, allocator fragmentation, and unrelated host use;
- supported dimensions/durations and precision;
- profile evidence: hardware, driver, runtime, settings, sample count, and measurement date.

Until real measurements exist, the profile is **unbenchmarked** and cannot authorize production scheduling. The manifest's existing `min_vram_mb` remains a coarse preflight check only.

### C. Atomic database reservation and claim

Migrations 0015–0016 add the private device registry, benchmark profile registry, reservation table, job link and atomic GPU claim RPC. The schema has:
- registered GPU devices (host ID + GPU UUID, capacity and heartbeat);
- resource reservations linked to job ID, lease token, origin, device ID, reserved VRAM and expiry;
- uniqueness preventing more than one active reservation per GPU under the initial single-job policy.

The service-role-only `astra_claim_generation_job_on_gpu` RPC, protected by the same transaction-scoped advisory lock used by logical claims, currently:
1. recover expired job leases; the job trigger releases the linked reservation and indefinitely quarantines the device until host-side proof of sandbox termination;
2. lock the requested GPU device by host ID + UUID, requiring fresh telemetry, enabled state and no active reservation;
3. require an owner-reviewed/enabled model profile matching exact model revision, runtime digest, GPU model and driver, with sufficient measured VRAM;
4. lock one compatible queued job using `FOR UPDATE SKIP LOCKED`;
5. atomically create the device reservation and claim the job with a lease;
6. return the job and reservation identity together. Partial unique indexes prevent multiple active reservations for one GPU or job.

The RPC must preserve `request_origin` filtering and existing internal/public fairness. Public jobs cannot consume internal-reserved logical capacity. Internal jobs may use otherwise-idle public capacity, but neither origin can bypass physical GPU reservation.

### D. Worker lifecycle (partially integrated in source)

- Implemented: worker startup requires a configured host ID + stable GPU UUID. The API server binds each origin token to expected host/GPU environment values; request JSON cannot override that binding. A trusted publisher to register/heartbeat inventory is still missing.
- Implemented: worker API calls the GPU-bound claim RPC for exactly one job and returns the reservation ID. The client and runner validate the reservation ID before inference.
- The worker confirms the reservation token and fresh heartbeat before launching Docker.
- Existing sandbox launch still uses the configured numeric GPU index. UUID-to-index verification is still required. Sandbox containers now receive Docker labels containing job ID and reservation ID for future host reconciliation.
- Existing worker heartbeat renews the job lease; the database trigger extends the linked GPU reservation in the same transaction.
- Database job transitions release reservations on terminal/retry paths. Expired leases permanently quarantine the device; a trusted reconciliation agent must prove the labeled sandbox is stopped before quarantine can be cleared.
- A worker process remains single-job. Multi-job GPU sharing is a later, separately benchmarked design.

## Important design risks to resolve before worker integration

- **Telemetry is not a reservation:** free VRAM can change after sampling. The atomic reservation table prevents ASTRA workers from double-booking each other, but cannot prevent unrelated host processes from consuming VRAM. The host must be dedicated or have an enforced operational policy; the worker should recheck free VRAM immediately before launch.
- **Database/host split-brain:** a host can lose database connectivity while a container is running. Lease loss must cancel the container; reservation expiry alone must never allow another worker to start. A trusted host agent must prove all containers for the reservation are stopped before clearing quarantine.
- **Crash recovery:** a database lease can expire while a container survives. The host agent needs a local process/container inventory and cleanup/reconciliation loop before advertising the GPU as available again.
- **Stale agent:** device inventory heartbeats need a short expiry and fail-closed behavior.
- **Measurement uncertainty:** do not use `min_vram_mb` as a peak estimate or assume image/video profiles are interchangeable.
- **No real host in current CI:** database tests can prove atomic reservation logic, but only an authorized GPU host can validate telemetry, UUID mapping, CUDA memory behavior, and container cleanup.

## Implementation sequence

1. Add pure Python types/validation for GPU inventory and immutable execution profiles; test malformed, stale, duplicate and under-capacity inputs without GPU access.
2. Add the new database migration and PostgreSQL integration tests for atomic reservation, origin fairness, contention, expiry, and crash/quarantine states.
3. Next: add the worker API/client contract for GPU-bound claims and a host-side inventory/lease/reconciliation agent; keep all generation flags off. The legacy logical-only claim RPC must be disabled/removed in the same migration that switches all worker callers to GPU-bound claims; until then, worker API remains disabled by default.
4. Add mocked lifecycle tests proving no sandbox starts without a live matching reservation and that lease loss terminates the container before the device is re-advertised.
5. Run CI; only then arrange an authorized real-GPU smoke test. Do not raise concurrency above one job per GPU until measured evidence supports it.

## Current gate

Migrations 0015–0017 now contain source-only inventory, atomic reservation and indefinite crash-quarantine logic. None has been applied to Supabase. Worker API/client integration is present in source but not fully end-to-end. The trusted host inventory/reconciliation agent now exists as a one-shot source implementation with mocked tests, but it has not run against real Docker/NVIDIA hardware. UUID-to-local-index verification remains missing; no GPU host, model weights or moderation classifier are provisioned, and no generation is enabled. Keep public/internal queue flags off and do not merge or deploy without explicit owner approval.
