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
- At most 2 active jobs globally until real runner capacity is provisioned.
- At most 1 active browser-test job globally.

These are admission-policy defaults, not a capacity guarantee or a production rollout setting. A deployment must set queue-enabled and runner-ready only after a durable queue and real isolated runner fleet are operational. When the queue is disabled or no runner is ready, build/test requests fail closed with a clear status; they must never silently execute in the Worker.

## Scaling path

### Phase 0 — safe foundation (current PR scope)
- Define task lanes and explicit fail-closed readiness gates.
- Add unit tests for fairness limits and backpressure decisions.
- Document service boundaries and public-scale capacity assumptions.
- Keep execution queue disabled by default.

### Phase 1 — durable admission and scheduling (implementation drafted)
- Add a generic Supabase-backed execution job table for build, test, and browser-test metadata; keep large source bundles in artifact storage and store only references in queue payloads.
- Enforce per-user idempotency, pending/global admission bounds, fair claims, expiring leases, heartbeat, lease recovery, cancellation, and bounded retries in database RPCs.
- Keep user-facing reads owner-scoped; all queue mutations use the server-only service role.
- The migration is committed for review but has NOT been applied to any database. Validate it against the separate preview database before enabling the feature.
- This generic queue is a separate execution lane; existing AI inference and APK queues remain unchanged until a separately reviewed consolidation plan.

### Phase 2 — isolated runner provider
- Evaluate a self-hosted ephemeral runner fleet and a provider-neutral runner adapter.
- GitHub Actions may be used for CI and early internal experiments, not as the permanent public execution plane.
- Do not execute generated code in Cloudflare Workers or a shared long-lived process.
- Do not provision paid Cloudflare Containers or other paid compute without explicit budget approval.

### Phase 3 — horizontal capacity
- Scale stateless API and scheduler instances independently from runner pools.
- Add autoscaling based on queue age and resource-class saturation, not registered-user count alone.
- Add regional pools only when measured latency and demand justify them.
- Introduce quotas and plan entitlements only after transparent product policy and capacity funding exist.

## Free-tier and cost truth

Free tiers are useful for development, CI, and low-volume previews, but they are not a contractual capacity plan for a public service with lakhs of users. At high usage, compute, storage, egress, database connections, observability, and abuse prevention all have costs. The safe zero-spend posture is to keep expensive execution disabled, serve lightweight requests within verified limits, and apply backpressure rather than incur surprise charges.

## Current implementation boundary

The first implementation adds only a tested admission-policy module. It does not create a durable execution queue, provision runner machines, install build tools, or enable public builds. Those steps require separate database migration, runner security review, measured capacity, and preview validation. The policy defaults to disabled and not-ready so no request can accidentally start arbitrary code execution.
