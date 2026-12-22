# ASTRA Distributed Execution Architecture

## Product and scale target

ASTRA is a public AI product, not a single-user assistant. Design targets are:
- 100,000 registered users as the initial product-scale planning target.
- A growth path to 1,000,000 registered users.
- Bursty concurrent usage, including many users requesting builds at once.
- Zero-spend development and preview operation until the owner explicitly approves a funded capacity plan.

These are design targets, not a claim that the current deployment can serve these numbers. Registered users, daily active users, concurrent chats, and concurrent builds are different capacity measures. No architecture can promise 100,000 simultaneous builds on free infrastructure.

## Routing rules

1. Simple source/text artifacts are generated and validated without invoking a build runner.
2. Lightweight formatting and lint checks use trusted, bounded tools and do not require a full project runtime.
3. Compilation, package installation, unit/integration tests, and browser tests are asynchronous isolated jobs.
4. GitHub and connected apps are used only when the user explicitly asks or the task genuinely requires those accounts.
5. Deployment, repository writes, and connected-app writes always require explicit user authorization.

## Service boundaries

- **Chat/API edge:** authentication, intent routing, request validation, and status streaming. Never executes user-generated project code.
- **Admission controller:** task classification, idempotency, per-user fairness, queue backpressure, cancellation, and retry policy.
- **Durable queue:** stores job metadata and references to source artifacts. Do not put secrets or large source bundles in queue messages.
- **Scheduler:** claims jobs using expiring leases and fair scheduling. Expired leases are recovered; duplicate delivery must be safe.
- **Isolated runner pools:** separate CPU build/test and browser-test pools. Each job receives a disposable workspace, strict time/memory/process/output limits, no access to Worker secrets, and network disabled by default. Any dependency-fetch exception must be explicit, allowlisted, and isolated.
- **Artifact service:** stores outputs separately from queue metadata and returns user-scoped, short-lived download access.
- **Observability:** queue wait time, execution time, failure categories, worker saturation, retry rates, and per-user resource use. Never log credentials or source contents by default.

## Public fairness and backpressure

Initial policy defaults are deliberately conservative and configurable:
- At most 3 pending execution jobs per user.
- At most 1 active execution job per user.
- At most 1,000 pending jobs globally before admission backpressure.
- At most 20 active jobs globally as the agreed queue-capacity target; actual simultaneous execution is still bounded by verified live runner slots.
- At most 1 active browser-test job globally.

These are admission-policy defaults, not a capacity guarantee or a production rollout setting. A deployment must set queue-enabled and runner-ready only after a durable queue and real isolated runner fleet are operational. When the queue is disabled or no runner is ready, build/test requests fail closed with a clear status; they must never silently execute in the Worker.

When an isolated provider is ready but all of its execution slots are occupied, the scheduler must leave admitted jobs in `queued` state. The configured global queue ceiling is 20 active jobs; when all 20 active slots are occupied, additional admitted work waits in the pending queue and users receive the queue-wait message. 20 active queue slots are a configured target, not proof of 20 provisioned runner slots. Capacity saturation is not a job failure: the dispatcher must release the current lease and return temporary provider responses (HTTP 408, 409, 425, and 429) to queued state without consuming a build retry; use a short capacity backoff and lease-token-scoped update. Genuine transient execution failures (including eligible 5xx responses) continue through the bounded retry policy and lease recovery. The owner-scoped status API returns a user-facing queue message, and the chat UI tells the user that the job is safely queued and will start automatically when capacity becomes available. The UI must not present a full runner pool as a failed build or ask the user to submit a duplicate job.

Queue admission limits are separate from active-runner concurrency. If the bounded pending queue itself reaches its configured limit, ASTRA may reject new admission with a clear capacity/backpressure response; it must not mislabel that condition as a compilation failure. Do not promise a fixed wait time or queue position unless the scheduler can calculate it accurately.

## Scaling path

### Phase 0 — safe foundation (current PR scope)
- Define task lanes and explicit fail-closed readiness gates.
- Add unit tests for fairness limits and backpressure decisions.
- Document service boundaries and public-scale capacity assumptions.
- Keep execution queue disabled by default.

### Phase 1 — durable admission and scheduling (implemented in preview development DB)
- Add a generic Supabase-backed build/test/browser-test queue with per-user idempotency, configurable admission limits, fair claims, expiring leases, heartbeat, lease recovery, cancellation, and bounded retries.
- Store source manifests in a private Supabase Storage bucket; keep only artifact IDs and integrity metadata in queue rows.
- Add authenticated Worker endpoints for private source upload, job submission, owner-scoped status, and cancellation.
- Add a gated dispatcher protocol with short-lived signed source URLs and authenticated runner heartbeat/completion/failure callbacks.
- Package successful Node build/test workspaces as bounded ZIP outputs, upload using a one-time signed Storage upload token, persist integrity metadata in the job result, and issue owner-scoped short-lived download URLs from the Worker.
- Apply the additive migration to the separate `astralore-dev` project and verify table creation, RLS, and migration history. Production remains unchanged.
- Queue admission and runner dispatch require separate explicit flags; both remain disabled until a real isolated runner has been installed and tested.

### Phase 2 — isolated runner provider (first adapter implemented; deployment not complete)
- Add a separate Linux runner service under `backend/isolated-runner/`; it is not imported by the Cloudflare Worker.
- The service accepts only authenticated Node 22 `build`/`test` jobs, validates the exact callback host/path and Supabase signed-artifact host, checks source byte length and SHA-256, revalidates source paths and project manifests, and rejects projects with external dependencies in this offline first lane.
- The runner requires a locally available digest-pinned image and a registered Docker `runsc` runtime before it starts. Each job runs with gVisor, no network, read-only container root, non-root UID, dropped capabilities, no-new-privileges, default Docker seccomp, CPU/memory/PID/file-descriptor limits, bounded runtime/logs, and a per-job tmpfs workspace. The container receives no API, Supabase, or runner secrets.
- The HTTP service acknowledges accepted jobs immediately, applies per-process concurrency limits and duplicate-job protection, heartbeats the queue lease, packages successful output as a ZIP (5 MB maximum), uploads it with a one-time signed token to a private output bucket, and sends bounded completion/failure metadata to the existing callback endpoint.
- Queue admission rejects web/static and browser-test tasks until matching isolated lanes exist. The existing queue and dispatch flags remain disabled.
- This PR adds the runner source, image recipe, deployment/security notes, and mocked security-contract tests. It does not provision a Linux host, build/publish the image, install gVisor, run a real generated project, or validate high-volume concurrency.
- GitHub Actions remains CI only, not the permanent public execution plane. Do not execute generated code in Cloudflare Workers or a shared long-lived process. Do not provision paid compute without explicit budget approval.

### Phase 2a — agent and chat integration (preview implementation; feature gates remain off)
- Add a deterministic execution-intent router. Ordinary chat, single-file/local artifact creation, static website generation, and requests without an explicit build/test action stay on their existing direct paths.
- For a generated Node project, the chat UI presents a separate user approval action. Only that click submits the exact project files, original task intent, and an idempotency key to the authenticated `/agent/execution-submit` endpoint.
- The API validates the intent, Node 22 project manifest, supported task script, dependency-free offline lane, and source limits before private upload and durable queue admission.
- Build and test are distinct queue tasks. A successful build exposes a separate test action; the UI polls the owner-scoped job endpoint and displays the private ZIP download link and SHA-256 metadata.
- The Node generator emits only the runner-supported `src/index.js`, `node --check src/index.js` build script, and `node --test` test script. No user dependency installation or network access is allowed in this lane.
- The UI does not invoke GitHub or a connected app for this workflow. It does not execute source in the Worker. The submission endpoint returns unavailable without uploading source while either execution feature gate is off.
- This is integration code, not a live execution service: no persistent runner host is provisioned, and end-to-end queue-to-runner completion remains unverified.

### Phase 3 — horizontal capacity
- Scale stateless API and scheduler instances independently from runner pools.
- Add autoscaling based on queue age and resource-class saturation, not registered-user count alone.
- Add regional pools only when measured latency and demand justify them.
- Introduce quotas and plan entitlements only after transparent product policy and capacity funding exist.

### Phase 2c — automatic RunR tenant provisioning (implemented in preview branch; not live)
- Provision one isolated RunR tenant per ASTRA account just in time after the user explicitly approves their first supported build/test request; do not create idle tenants for every signup.
- Use a deterministic account-scoped slug, private mapping reservation, short provisioning lease, and recovery lookup to avoid duplicate tenants after concurrent requests or interrupted provisioning.
- Assign a configured platform region with explicit finite CPU/memory quotas and apply finite per-tenant sandbox quotas, including a monthly sandbox-seconds ceiling and no warm pool.
- Keep platform credentials in the ASTRA Worker only. Do not send tenant-management credentials or tenant IDs to the browser or sandbox.
- Keep the mapping inactive until tenant creation, region assignment, and quota configuration all succeed. Fail closed on pending billing acceptance, missing region configuration, or failed quota setup.
- This is preview code with mocked tests. The additive migration, RunR platform, region, secrets, live lifecycle, isolation, quota, and load validation remain outstanding.

## Current implementation and measured boundary

The generic queue, private source-artifact metadata, authenticated API routes, signed-source dispatch protocol, and runner callback endpoints are implemented in the development branch. The database migration has been applied only to the separate `astralore-dev` Supabase project. CI covers mocked API/dispatcher/callback contracts; no real build has been executed by this system yet.

Starter limits are intentionally bounded: 1,000 outstanding jobs, 3 pending jobs per user, 1 active job per user, 20 active jobs globally, and 1 active browser job. The global 20-job queue ceiling is configured separately from provider compute capacity; actual simultaneous execution cannot exceed the number of verified runner slots. The claim/admission path uses a database advisory lock for correctness, so this is a starter scheduler, not a high-throughput global queue. No load test has established requests-per-second or concurrent-user capacity.

A Cloudflare scheduled invocation is only a preview dispatcher hook, not the permanent public scheduler. For large public traffic, shard the scheduler/queue control plane, measure database connection and lock contention, and autoscale independent isolated runner pools. The 100K/1M registered-user targets remain architecture goals, not validated capacity.

## Free-tier and cost truth

Free tiers are useful for development, CI, and low-volume previews, but they are not a contractual capacity plan for a public service with lakhs of users. At high usage, compute, storage, egress, database connections, observability, and abuse prevention all have costs. The safe zero-spend posture is to keep expensive execution disabled, serve lightweight requests within verified limits, and apply backpressure rather than incur surprise charges.

## Current implementation boundary

The first implementation adds only a tested admission-policy module. It does not create a durable execution queue, provision runner machines, install build tools, or enable public builds. Those steps require separate database migration, runner security review, measured capacity, and preview validation. The policy defaults to disabled and not-ready so no request can accidentally start arbitrary code execution.

### Phase 2b — RunR provider and bridge (implemented in preview branch; not live)
- Add a RunR Sandbox API client. Every sandbox operation requires a trusted X-Tenant-ID; tenant IDs are resolved only from the private astra_runr_tenant_map table using the backend service role. Clients cannot submit or override tenant IDs.
- Add a tenant-mapping migration with RLS enabled and all access revoked from anon and authenticated. The service role is the only permitted database principal.
- Apply a conservative sandbox profile: Node.js 22, network none, read_only_root true, sandbox_class auto (RunR chooses the strongest installed allowed class), 64 PIDs, 500m CPU, 512 MiB memory, 256 MiB disk, and a 10-minute TTL. Reject runc, custom network access, and caller-supplied sandbox configuration.
- Add a separate RunR bridge worker that validates the existing runner job envelope, verifies signed source size and SHA-256, creates a tenant-scoped sandbox, executes the allowlisted dependency-free build/test command, collects safe workspace files, packages a bounded ZIP, uploads it with ASTRA's one-time private-storage token, sends authenticated callbacks/heartbeats, and deletes the sandbox.
- Add mocked client, dispatcher-routing, and bridge lifecycle tests. These validate API contracts, not a live RunR deployment.
- RunR is self-hosted. A persistent Kubernetes cluster, RunR control plane, isolated runtime installation, platform API credentials, region capacity, tenant provisioning and per-tenant quota assignment are still required. No free hosted RunR endpoint is assumed.
- Tenant rows remain provisioning until an operator has created the corresponding RunR tenant, assigned a permitted region and applied finite sandbox quotas. The dispatcher fails closed for missing/inactive mappings.
- The provider is opt-in through ASTRA_EXECUTION_PROVIDER=runr. The active provider is unchanged unless explicitly configured; execution flags remain disabled. No infrastructure is provisioned and production is untouched.
- See backend/RUNR-EXECUTION-BRIDGE.md for deployment and activation requirements.