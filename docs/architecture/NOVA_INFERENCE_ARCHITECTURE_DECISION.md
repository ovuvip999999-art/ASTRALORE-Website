# Nova Adaptive Distributed Inference (NADI) v1.0
## Architecture Decision Record

- **Status:** Accepted architecture direction; implementation not authorized by this document
- **Date:** 2026-12-28
- **Repository:** `ovuvip999999-art/ASTRALORE-Website`
- **Decision scope:** Nova chat inference architecture
- **Decision owner:** Garvit

## 1. Decision summary

Nova will use a **local-first, distributed, capacity-aware inference architecture** with one orchestration layer and multiple eligible compute sources:

1. **User-device inference** when the device, runtime, model and measured performance satisfy the selected quality and responsiveness profile.
2. **Community-contributed inference workers** as an opt-in remote capacity pool.
3. **ASTRA-controlled inference capacity** as an optional pool when genuinely available and operationally affordable.

The user sees one consistent Nova chat experience. The orchestrator chooses only from eligible capacity and reports unavailable capacity honestly. Nova must not silently route to a paid provider or an undisclosed third party.

This decision does not claim that unlimited, equally fast or equally accurate inference can be delivered on every device at zero operating cost. It establishes broad device access as a design goal, subject to actual compute capacity.

## 2. Goals and non-goals

### Goals

- Free public access without compulsory BYOK.
- No dependency on paid AI APIs.
- No shared provider credentials or privileged secrets in browser code.
- Broad support across Android, iOS, Windows, macOS and Linux, subject to tested runtime support.
- Fast first-token delivery, smooth streaming and useful answer quality.
- Explicit, informed consent before private chat content is processed remotely.
- Privacy boundaries between inference workers and account data, memories, connected apps and privileged tools.
- Capacity-aware scheduling, bounded queues, timeouts, cancellation and honest failure states.
- Preserve existing authentication, Stars, project/workspace and coding-agent systems unless a separately reviewed change is approved.
- Maintain a ₹0 operating-spend target for the current project; do not imply that compute, bandwidth, electricity or operations are intrinsically free.

### Non-goals

- Guaranteeing identical speed or quality on every device.
- Guaranteeing unlimited concurrent public inference with no compute supply.
- Treating volunteer capacity as guaranteed or always online.
- Sending account credentials, connected-app tokens, private memory stores or privileged tool permissions to community workers.
- Enabling a paid provider or hidden hosted fallback.
- Automatically merging experimental branches, applying database migrations or changing production resources.

## 3. Architectural shape

```text
Nova clients (web / PWA / supported native clients)
                 |
                 v
       Trusted Nova API boundary
                 |
                 v
       Inference Orchestrator
       - identity and policy checks
       - consent verification
       - Stars reservation / settlement
       - model and runtime eligibility
       - capacity selection and queueing
       - timeout / cancellation / recovery
                 |
       +---------+-----------+
       |         |           |
       v         v           v
   Local      Community    ASTRA-controlled
   runtime   worker pool   capacity pool
       |         |           |
       +---------+-----------+
                 |
                 v
       Validated response stream
                 |
                 v
             Nova chat UI
```

The diagram is logical. It does not prescribe that all routing or generation must run in one physical service.

## 4. Routing policy

The orchestrator evaluates each request in this order:

1. Authenticate the user and apply existing account and abuse controls.
2. Determine whether the request requires privileged tools, connected-app data or private memory. Those capabilities remain within trusted Nova services.
3. Check local runtime availability and a device/model compatibility profile. Do not infer compatibility from a single browser capability flag alone.
4. Use local inference when a supported model/runtime has passed quality, memory, stability and latency acceptance tests for that device class.
5. If local inference is unavailable or unsuitable, check the user's explicit remote-processing consent.
6. If consent is present, select an eligible community worker or ASTRA-controlled worker according to policy, capacity, model version and health.
7. If no eligible capacity exists, use a bounded queue with a visible status, or return a clear capacity-unavailable response.
8. Stream only validated output. Handle cancellation, worker loss, timeout and duplicate delivery safely.

No route may silently fall back to a paid API, an undisclosed provider or remote processing without consent.

### Local route

- Local inference is the default.
- Model downloads must be disclosed, size-labelled and user-controlled where appropriate.
- Do not automatically download a large model or start resource-intensive inference without clear user action.
- Runtime selection may include WebGPU, WebAssembly or platform-native runtimes, but each is only eligible after real-device validation.
- A weak device must not be forced to run a model that causes repeated tab crashes, device unresponsiveness or unacceptable latency.

### Remote route

- Remote processing is disabled until the user gives explicit, informed consent.
- Consent must explain that the submitted prompt/content leaves the device and is processed by a community or ASTRA-controlled worker.
- Consent must be revocable and its scope visible in settings and at the point of use.
- If consent is absent or revoked, do not dispatch the request remotely.
- Consent to inference does not imply consent to data retention, model training, telemetry sharing or public disclosure.

## 5. Privacy and security boundaries

### Community worker input

A community worker receives only the minimum request payload needed to generate the answer, such as:
- the user-authored prompt explicitly submitted for that request;
- the minimum conversation context the user has explicitly chosen to include;
- an approved model identifier and bounded generation parameters;
- a non-identifying job identifier and expiry metadata.

Before remote dispatch, Nova must clearly show what content is being sent. Sensitive-content detection may warn or block, but must not be presented as a guarantee that all secrets can be identified.

### Never send to community workers

- Passwords, session cookies, access tokens, API keys or account credentials.
- Supabase service-role keys or any other privileged backend secret.
- Private memory stores or unrelated conversation history.
- Gmail, Calendar or other connected-app credentials, raw connector tokens or unrestricted connected-app data.
- Project secrets, repository credentials or private files not explicitly selected for that request.
- Permission to invoke privileged coding tools, database mutations, account actions or other trusted backend operations.

Tool execution remains behind the trusted Nova API. A worker-generated tool request is untrusted model output; it must not execute directly. Trusted services must independently authorize every tool action.

### Worker trust

- Worker enrollment requires explicit operator approval.
- Authenticate workers and sign/verify job leases and results.
- Use short-lived job leases, replay protection, bounded payloads and rate limits.
- Record worker identity, model/runtime version and job lifecycle for security auditing without retaining prompt content unnecessarily.
- Treat worker output as untrusted. Transport integrity and worker identity do not prove answer correctness.
- Define retention, deletion, incident response and volunteer operator obligations before public launch.

## 6. Community worker control plane

The existing community-compute work may be reused after code-level review. The following are required capabilities, not claims that they are already production-ready:

- Worker registration and explicit operator approval.
- Worker health/heartbeat and capability declarations.
- Model/runtime allowlists and version verification.
- Benchmark evidence for advertised throughput.
- Signed job leases with expiry and replay protection.
- Bounded queues, concurrency limits and cancellation.
- One-time result retrieval and duplicate-result protection.
- Worker suspension, revocation and incident handling.
- Capacity accounting based on measured successful throughput, not connected-worker count.

A volunteer worker may disconnect, be malicious, return low-quality output or become overloaded. The scheduler must account for these failure modes. Replicated execution or independent verification may be evaluated for high-risk tasks, but is not assumed to be free.

## 7. ASTRA-controlled capacity

ASTRA-controlled open-weight inference is an optional capacity source, not a guaranteed fallback. It may be enabled only when:
- the operator has explicitly provisioned and approved the capacity;
- actual hosting, electricity, bandwidth and maintenance costs are understood;
- privacy, model licensing and security requirements are met;
- capacity and availability are measured;
- no paid provider dependency or hidden cost is introduced.

If no ASTRA capacity is available, the orchestrator must continue with other eligible sources or report capacity unavailability.

## 8. Stars and account integration

- Preserve the existing public-facing unit name **Stars**.
- Preserve current account-level allowances and cooldown policy unless separately reviewed and approved.
- Stars reservation and settlement remain in trusted backend services.
- Reserve before accepted generation; settle according to the existing policy only after a request reaches the defined success condition.
- On infrastructure failure, timeout before successful generation, cancellation or worker loss, release/refund the reservation according to the established settlement rules.
- Do not charge twice for retries or duplicate worker results.
- Keep per-account quota separate from global worker capacity and abuse controls.
- Do not represent Stars as a payment to volunteer workers unless a separately approved, legally and operationally reviewed incentive design is adopted.

## 9. Logical API boundaries

These are proposed service contracts, not existing endpoint claims. Exact routes, schemas and authentication mechanisms must be reconciled with the repository before implementation.

| Logical operation | Responsibility |
|---|---|
| `POST /inference/eligibility` | Return eligible local/remote route metadata without dispatching prompt content |
| `POST /inference/jobs` | Authorize, reserve Stars, verify consent and create a bounded inference job |
| `GET /inference/jobs/{jobId}` | Return job state and stream/poll progress through an authenticated user channel |
| `POST /inference/jobs/{jobId}/cancel` | Cancel a user's active job and release resources safely |
| `POST /workers/register` | Submit a worker for operator approval |
| `POST /workers/heartbeat` | Update worker health and capacity |
| `POST /workers/jobs/claim` | Claim a job through a short-lived authenticated lease |
| `POST /workers/jobs/{jobId}/result` | Submit a bounded result for validation and one-time settlement |

Worker endpoints must use worker-specific authentication and must not accept user session credentials as worker authorization. The actual implementation may use different paths or transport (for example, WebSocket/SSE) if the same security and lifecycle contracts are met.

## 10. Reliability and capacity policy

- Apply bounded queues and per-user/per-worker concurrency limits.
- Use explicit deadlines for queue wait, model load and generation.
- Support cancellation and propagate it to local runtimes and remote workers where possible.
- Retry only when safe; use idempotency keys and job leases to prevent duplicate settlement.
- Track queue wait, time to first token, generation tokens/sec, completion rate, timeout rate, worker disconnect rate and quality score.
- Report p50 and p95 by device class, runtime, model and worker pool.
- Do not claim capacity based on registered or connected workers alone.
- During shortages, show queue state or a clear unavailable response; never fabricate a model answer.

## 11. Model and runtime policy

No model or runtime is selected as universally best by this ADR.

Candidate runtimes include the existing WebLLM/WebGPU and ONNX Runtime Web/WASM work, plus other browser or platform-native runtimes that pass the same test suite. ExecuTorch WebGPU and LiteRT.js may be investigated as candidates, not assumed to be compatible or faster on all hardware.

Every model/runtime combination must be evaluated for:
- license and redistribution terms;
- instruction following, factuality, arithmetic, logic and uncertainty handling;
- first-token latency and sustained tokens/sec;
- cold-load size and cache behavior;
- peak memory, including worker/native/WASM memory where measurable;
- device temperature/stability and UI responsiveness;
- streaming correctness, cancellation and recovery;
- security and prompt/data handling.

Existing experiments are evidence only. A model must not become a production default solely because it loads or produces fluent text.

## 12. Acceptance criteria

A release candidate must pass all applicable criteria:

### Functional
- A real end-to-end request reaches an eligible engine and its generated answer appears in Nova chat.
- Streaming, cancellation, timeout and retry behavior work.
- No mock response is counted as proof of inference.

### Quality
- A versioned evaluation suite covers factual science, arithmetic, exact instruction following, logical reasoning and uncertainty handling, plus broader domain tests.
- Quality thresholds are defined before evaluating a candidate.
- Critical arithmetic/logic failures and fabricated certainty block promotion.
- Responses are evaluated across repeated runs, not a single example.

### Device coverage
- Test representative low-, mid- and high-capability devices across Android, iOS, Windows, macOS and Linux.
- Record exact device, browser/app, OS, runtime, model and memory profile.
- If a device cannot run local inference, verify the consent-based remote route.
- If neither route is available, verify a clear and non-misleading capacity response.

### Performance and reliability
- Measure cold model load, warm first-token latency, generation speed, queue wait, completion rate and p50/p95 latency.
- Verify no repeated page hangs, crashes or uncontrolled memory growth.
- Test worker disconnects, malformed results, duplicate submissions and capacity exhaustion.

### Security and privacy
- Verify no remote dispatch without recorded explicit consent.
- Verify consent revocation prevents future remote dispatch.
- Verify worker payloads contain no credentials, private memory stores, connector tokens or privileged tool permissions.
- Verify every privileged tool action is independently authorized by trusted backend code.

### Cost and public claims
- Measure actual infrastructure and bandwidth costs.
- Publish capacity limitations honestly.
- Do not claim unlimited free inference or guaranteed identical performance across devices.

## 13. Implementation sequence

1. **Repository reconciliation:** inspect current mainline code and existing community-compute PRs; identify reusable components and conflicts. No merges or migrations as part of the audit.
2. **Contract and threat-model design:** define consent states, worker trust, job lifecycle, Stars idempotency, payload schemas and failure semantics.
3. **Orchestrator foundation:** implement route eligibility and a single trusted request lifecycle behind tests; initially use controlled test adapters.
4. **Local inference adapter:** promote only a model/runtime combination that passes the acceptance suite on named device classes.
5. **Community control plane:** implement registration, approval, heartbeat, leasing, cancellation and result delivery; test with synthetic workers first.
6. **Community inference runtime:** run real open-weight inference on explicitly approved volunteer hardware and verify throughput/quality.
7. **ASTRA capacity adapter:** add only if genuinely available and approved.
8. **Cross-device and load validation:** test representative devices and measured concurrency before public rollout.

Each stage requires isolated changes, automated tests and preview verification. Production changes, database migrations, PR merges and paid infrastructure require separate explicit approval.

## 14. Existing work and boundaries

The following work is potential reuse, subject to fresh inspection of current branch contents and status:
- PR #265: WebGPU/WebLLM local inference experiment.
- PRs #266–#269: WASM/local model experiments; retain as experimental evidence.
- PR #221: community capacity proof/calculator groundwork.
- PRs #223–#224: community worker protocol and durable control-plane groundwork.

This ADR does not merge, rebase, close or modify those PRs, apply migrations, change production configuration or enable a remote provider.

## 15. Risks and unresolved decisions

The following must be resolved during detailed design, before the corresponding implementation stage:
- Exact consent UX, scope, expiry and revocation behavior.
- Whether consent is per request, per conversation or a user preference plus per-request confirmation for sensitive content.
- Worker operator terms, jurisdiction, data retention and incident response.
- Model licensing and distribution/caching strategy for each selected model.
- Quality thresholds and representative device test matrix.
- Queue limits, fair scheduling and abuse controls.
- Whether any ASTRA-controlled capacity can be provided without violating the zero-spend constraint.
- Whether existing Stars semantics require changes for queued, cancelled or partially streamed jobs.

## 16. Decision and change control

**Accepted direction:** NADI v1.0 — local-first, distributed, capacity-aware inference with explicit-consent remote processing.

The architecture is frozen as the direction for subsequent research and detailed design. It may be revisited only when implementation evidence, security review, legal constraints, model/runtime limitations or measured capacity demonstrate a fundamental flaw. A newly released model or runtime alone is not sufficient reason to change direction.

This document authorizes architecture documentation only. It does not authorize implementation, merges, migrations, production changes, paid services or public launch.
