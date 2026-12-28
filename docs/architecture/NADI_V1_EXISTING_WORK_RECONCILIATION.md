# NADI v1.0 — Existing Work Reconciliation

- **Status:** Audit findings; no merge or migration authorization
- **Date:** 2026-12-28
- **Architecture ADR:** [NOVA_INFERENCE_ARCHITECTURE_DECISION.md](NOVA_INFERENCE_ARCHITECTURE_DECISION.md)
- **Repository:** `ovuvip999999-art/ASTRALORE-Website`

## Executive conclusion

Existing community-compute work is useful groundwork, but it is not yet a deployable or integrated NADI inference service. Reuse the capacity proof, protocol helpers and durable job-table design after targeted security and lifecycle corrections. Do not merge the current PR chain as-is and do not apply its migration to any shared or production Supabase project.

## 1. Pull request status and dependency chain

| PR | Current status observed | Base → head | Audit disposition |
|---|---|---|---|
| #221 Capacity proof | Closed, merged | Historical merged work | Reuse benchmark/capacity calculator as planning tooling only |
| #223 Worker protocol | Open, non-draft, not merged; GitHub reported mergeable=false | `preview/astra-neural-core-integration-2026-12-20` → `feature/astra-community-worker-protocol-v2` | Do not merge yet; reconcile base, review protocol and separate optional AI Horde adapter |
| #224 Durable control plane | Open, non-draft, not merged; GitHub reported mergeable=true | `feature/astra-community-worker-protocol-v2` → `feature/astra-community-worker-durable-control-plane` | Depends on #223 branch; do not merge independently or apply migration |

The PRs are not a clean linear chain into `main`. PR #223 targets a preview integration branch, and PR #224 targets PR #223's feature branch. Before integration, create a reviewed integration plan against the intended current base and inspect the full branch ancestry and CI status. This audit did not merge, rebase, retarget or close any PR.

## 2. Reusable work

### PR #221 — capacity proof

Files include:
- `backend/community-compute/capacity.mjs`
- `backend/community-compute/benchmark.mjs`
- `backend/community-compute/plan-capacity.mjs`
- `backend/community-compute.test.mjs`
- `backend/community-compute/README.md`

Reuse:
- Explicitly bounded benchmark against a local endpoint by default.
- Remote benchmark requires explicit opt-in and HTTPS.
- Synthetic prompts; response text and API key are not written to result artifacts.
- Worker sizing considers both generation slots and aggregate throughput.
- Calculator refuses unreliable or too-slow benchmark evidence.
- Documentation correctly labels 10k sessions / 1k generations / 12.5k output tokens/sec as planning targets, not achieved capacity.

Limitations:
- Benchmark uses non-streaming completion-token usage divided by end-to-end latency; it is not true decode-speed or streaming-SLA evidence.
- Fleet sizing assumes independent workers and approximately linear scaling.
- It does not validate scheduler, control-plane, network, correlated worker loss or 1k concurrent stream behavior.

Disposition: keep as offline planning/benchmark tooling. Add a separate streaming benchmark and multi-worker sustained load test before using results for capacity claims.

### PR #223 — worker protocol

Files include:
- `backend/community-compute/worker-protocol.mjs`
- `backend/community-compute/worker-protocol.test.mjs`
- `backend/community-compute/WORKER-PROTOCOL.md`

Reusable concepts:
- Strict normalization of worker metadata.
- Explicit operator approval and fresh-heartbeat eligibility.
- Controller-issued benchmark proof contract with expiry.
- Candidate ranking by available slots and measured performance.
- Bounded, allowlisted inference lease payload.
- HMAC-SHA256 message signing, timestamp checks and nonce consume-once contract.
- Documentation correctly states that in-memory nonce storage is not production-safe and durable lease claims are required.

Gaps before production:
- No actual worker daemon, enrollment API, outbound worker connection, durable nonce adapter, benchmark challenge issuer/verifier or scheduler dispatch integration is delivered by this PR.
- `createCommunityInferenceLease` checks a consent object with granted/scope/receipt ID, but durable receipt authenticity, ownership, content binding, expiry and revocation must be verified by a trusted backend before calling it.
- The protocol helper permits `system` messages. Internal Nova system/developer instructions must not be sent to untrusted workers. The production community payload should be restricted to explicitly consented user-provided content and only the minimum context required; internal system/developer/tool messages must remain server-side.
- HMAC helpers alone do not establish worker identity until key provisioning, secure storage, rotation, revocation and durable replay protection are implemented.
- A worker's claimed metadata and benchmark proof object must be produced/verified by trusted control-plane code, never accepted as self-attested worker claims.

Disposition: reuse the protocol concepts and tests, but tighten message-role policy and implement the missing trusted enrollment, proof, key and dispatch lifecycle.

### AI Horde adapter included in PR #223

Files include:
- `backend/community-compute/ai-horde-adapter.mjs`
- `backend/community-compute/ai-horde-adapter.test.mjs`
- `backend/community-compute/AI-HORDE-ADAPTER.md`

Strengths:
- Uses the documented anonymous shared key; caller-supplied keys are ignored.
- Bounded request sizes and timeouts.
- Requires a backend-verified consent marker by contract.
- Forwards only whitelisted user/assistant text.
- Rejects tool calls and does not grant ASTRA tool execution.
- Documents variable worker availability and privacy limitations.
- Mocked tests do not send real prompts or spend kudos.

Important distinction:
- AI Horde is an external volunteer network, not the same thing as ASTRA's own enrolled community-worker fleet.
- It introduces an external service dependency and its own availability, queueing, privacy, policy and operational terms.
- Its current adapter is not connected to the live Nova model router and does not provide a durable consent workflow.

Disposition: treat as a separate optional community-provider adapter candidate. Do not make it the default remote route or equate its availability with ASTRA-controlled community capacity. Any future use needs separate provider review, explicit user disclosure/consent, data-minimization review and live synthetic preview validation. No real user traffic is authorized by this reconciliation.

### PR #224 — durable control plane

Files include:
- `backend/migrations/20261223_astra_community_worker_control_plane.sql`
- `backend/community-compute/control-plane-migration.test.mjs`
- `backend/community-compute/control-plane-postgres.integration.sql`

Reusable concepts:
- Private-schema worker, nonce and inference-job tables.
- RLS enabled and direct table privileges revoked.
- Security-definer RPCs with empty search_path.
- Pending-by-default enrollment and explicit operator approval/revocation.
- Atomic nonce consumption.
- Strictly bounded payload schema.
- Row-locking/skip-locked job claims, concurrency caps and lease-token fencing.
- One-time result retrieval and bounded cleanup.
- Disposable PostgreSQL integration workflow that creates Supabase-compatible roles and exercises the migration.

Gaps and required corrections:
1. **Consent is not durable or verified by this migration.** The queue table stores a syntactically validated receipt ID, but the enqueue RPC does not look up a consent record, verify the user, scope, exact content/context digest, destination, expiry or revocation. Add a trusted consent store and server-side verification before enqueue. A receipt ID by itself is not proof of consent.
2. **Message role mismatch.** The SQL currently permits `system`, `user` and `assistant` messages, while the external AI Horde adapter rejects system messages. For the ASTRA-owned community worker path, internal system/developer/tool instructions must never cross the trust boundary. Enforce a narrowly defined, sanitized payload contract consistently in TypeScript and SQL.
3. **Worker authentication is not implemented by the SQL migration.** The migration exposes worker-oriented RPCs to the service role, but there is no HTTP enrollment/heartbeat/claim/result API in these changed files that verifies HMAC signatures, atomically consumes nonces and maps a worker identity to those RPC calls. Do not expose service-role credentials to workers.
4. **No worker runtime or dispatcher.** The migration stores jobs and leases but does not deliver jobs to an outbound worker process, stream tokens back to a user, cancel a running generation, or integrate with Nova's inference orchestrator.
5. **Lease lifecycle needs additional tests.** Verify expiry/reclaim, worker revocation during an active lease, cancellation, job expiry, retry ceilings, duplicate request IDs, result size/schema, and exactly-once Stars settlement. Ensure requeued jobs cannot loop forever on a permanently failing worker.
6. **Security-definer review.** Review function ownership, schema privileges, default privileges, execute grants, search_path, object qualification and service-role RPC access on a real disposable Supabase-compatible environment before any migration approval.
7. **Migration idempotency and rollback.** Validate repeated application, upgrade from the actual current schema, and a tested rollback/forward-repair strategy. The existing CI integration is valuable but does not prove compatibility with the user's live Supabase project.

Disposition: retain as a migration candidate only. Do not apply to development or production Supabase until all blockers are addressed and the exact migration is reviewed against the current database schema.

## 3. NADI gaps not covered by these PRs

The current community-compute PRs do not yet implement:
- A unified inference orchestrator that selects local/community/ASTRA capacity.
- A reliable end-to-end Nova chat request path to an actual generation engine for devices without local GPU support.
- A device capability and measured local-model eligibility registry.
- Durable, user-visible consent UX and revocation.
- Secure outbound worker daemon and key lifecycle.
- Streaming dispatch/result transport and cancellation.
- Quality evaluation and model-version promotion policy across all compute pools.
- Fair scheduling, abuse controls and global capacity admission.
- End-to-end observability for queue wait, time-to-first-token, tokens/sec, p50/p95, failure rate and cost.
- Cross-device test coverage and public-scale load validation.

## 4. Recommended implementation sequence

No implementation is performed by this reconciliation document. Proposed order:

1. **Branch and baseline reconciliation:** identify the intended integration base, current mainline inference interfaces, Stars settlement contract and CI workflows. Resolve #223's non-mergeable state before any integration.
2. **Consent contract first:** design a durable consent receipt with user/session binding, destination/purpose, exact content or context digest, scope, timestamp, expiry and revocation. Trusted backend verifies it; clients cannot self-assert verification.
3. **Community payload contract:** remove internal system/developer/tool context from worker payloads; align TypeScript, SQL and provider adapters; test data-leakage boundaries.
4. **Control-plane security:** implement and test authenticated worker enrollment, key provisioning/rotation/revocation, signed heartbeats, nonce replay protection and service-role-only RPC access.
5. **Worker runtime and dispatcher:** outbound worker connection, model allowlist, benchmark challenge, durable lease claim, streaming output, cancellation and bounded retries.
6. **Orchestrator adapter:** integrate community capacity behind the existing trusted Nova API without changing default production routing; use a controlled preview adapter first.
7. **Stars idempotency and end-to-end tests:** prove queueing, worker loss, retry and cancellation do not double-charge and failures release reservations according to the existing Stars contract.
8. **Measured validation:** synthetic preview tests, then explicitly consented non-sensitive human tests, then multi-worker load and cross-device tests. No public rollout until gates pass.

## 5. Explicit boundaries

This audit and document do not:
- merge, close, rebase or retarget PR #223 or #224;
- apply the community control-plane migration to any Supabase project;
- create worker credentials or enroll workers;
- send any user prompt to AI Horde or a volunteer;
- alter Nova production routing, Stars policy or account behavior;
- enable paid infrastructure or provider fallback.

## Final disposition

**Reuse:** PR #221 capacity tooling; PR #223 protocol design/helpers after consent and message-boundary corrections; PR #224 private-schema/lease design after consent, worker-authentication, lifecycle and migration review.

**Do not promote yet:** the current PR chain as a production community inference service.

**Immediate next engineering task:** define and test the durable consent receipt and sanitized community payload contract before exposing any job-enqueue path. This is the earliest security boundary and should precede worker enrollment or real prompt dispatch.
