# NADI hosting architecture: provider-neutral federation

## Decision

NADI must not depend on Cloudflare Workers, Durable Objects, or any single hosted gateway provider. The Cloudflare gateway in this repository is a reference implementation only; it is **not deployed, not a production dependency, and must not be wired into Nova**.

The account owner has confirmed that the available Cloudflare account is on the Free plan and has explicitly ruled it out for public-scale ASTRA usage. Do not upgrade it or deploy the NADI gateway there.

The project remains zero-spend. No architecture may silently introduce a paid host, managed database, inference API, GPU rental, or usage-based service.

## Important capacity truth

A zero-spend architecture cannot promise unlimited public capacity. Every free hosted control plane has quotas, and volunteer compute is variable and may disappear. NADI must report measured capacity and reject or queue work safely when capacity is unavailable. The existing planning target (10,000 sessions, 1,000 simultaneous generations, 12,500 output tokens/second with headroom) is a target to prove, not a claim that the current system can meet.

## Target topology: federated, operator-hosted gateways

1. **ASTRA identity and Stars authority** stays in the existing ASTRA account/backend boundary. It authenticates users, enforces the existing per-account Stars allowance and cooldown, issues short-lived, single-use dispatch authorization, and records refunds. Never expose service-role credentials or signing keys to a browser or worker.
2. **Gateway directory** is a signed, versioned manifest of independently operated NADI gateway endpoints. The application trusts only endpoints whose directory signature verifies against a public key shipped with the application. Directory updates are signed; endpoint self-registration is never sufficient to become trusted.
3. **Federated gateway nodes** are run by independent community operators on infrastructure they control. Each node owns its worker registry, leases, queue, replay protection, and health state. Nodes expose the same versioned HTTPS protocol. No one node is required to serve the whole public population.
4. **Community worker agents** initiate outbound HTTPS polling to the gateway selected for a lease. No inbound port forwarding, arbitrary callback URL, or server-side fetch to volunteer-supplied addresses is allowed.
5. **Inference isolation** remains strict: workers receive only the minimum user-authored prompt/context explicitly approved for remote processing and a short-lived lease. They never receive ASTRA account tokens, Stars signing material, private memory, connected-app credentials, privileged tools, system/developer instructions, or unrelated conversation history.
6. **Local inference** remains the first choice when a device has a compatible model/runtime and passes quality/latency checks. Community routing is opt-in and consent-gated. No automatic paid fallback exists.

## Hosting contract (provider-neutral)

The gateway protocol is an application contract, not a Cloudflare product contract. A conforming implementation must provide:

- GET /healthz: protocol version, readiness, and bounded capacity summary; no secrets.
- authenticated worker enrollment, status, and revocation;
- signed, timestamped, nonce-protected worker polling and result submission;
- controller-signed, short-lived benchmark and inference leases;
- atomic lease claim, idempotent completion, cancellation, expiry, and replay rejection;
- durable worker credential storage encrypted at rest, with key rotation;
- bounded request/response sizes, per-worker concurrency limits, and rate limits;
- no arbitrary outbound URL fetches and no general-purpose remote shell/code execution;
- auditable operator consent and revocation;
- metrics for queue delay, success rate, p50/p95 latency, throughput, disconnects, and saturation.

Implementations may use PostgreSQL, SQLite, or another durable store, but the protocol and security tests must be shared. Storage-specific code belongs behind repository/queue interfaces. A single-process SQLite deployment is suitable for development and small operator nodes only; it is not evidence of multi-instance or public-scale capacity.

## How public dispatch can be enabled later

Public prompt dispatch remains **disabled** until all of these gates pass:

1. A real non-Cloudflare gateway implementation passes the shared protocol/security suite.
2. At least two independently operated gateway nodes are available, with signed directory entries and documented operators.
3. The existing Stars authorization/refund path can issue and consume one-time leases without exposing signing keys.
4. Explicit user consent is recorded for each remote-processing session, with clear disclosure that the operator may see the submitted prompt.
5. A real worker runtime and exact model/tokenizer revisions are pinned and license-checked.
6. Trusted benchmarks and sustained multi-node load tests demonstrate measured capacity, including failure, cancellation, worker churn, and saturation behavior.
7. The product enforces per-node admission limits and returns a clear unavailable/queue response instead of silently falling back to paid services.

A benchmark-only worker is not a production inference worker. A green CI run is not a live benchmark. A healthy endpoint is not proof of capacity.

## Implementation sequence

- **Phase A — architecture boundary (this change):** document the hosting decision and provider-neutral contract. Keep the existing Cloudflare Worker files dormant as historical/reference code; do not deploy them.
- **Phase B — shared conformance suite:** extract protocol tests so any gateway implementation must pass the same auth, replay, lease, cancellation, expiry, and isolation tests.
- **Phase C — first self-hostable gateway:** implement a portable Node.js service with injected durable repository/queue adapters. It must run locally for development and be deployable by an independent operator without Cloudflare-specific APIs.
- **Phase D — directory and authorization integration:** signed endpoint directory, short-lived dispatch authorization, Stars reservation/refund, consent, and revocation. Keep all user dispatch feature flags off.
- **Phase E — measured rollout:** enroll only explicitly approved operators; benchmark and load-test; gradually enable opt-in dispatch only after the gates above pass.

## Non-goals and prohibitions

- No Cloudflare Workers or Durable Objects in the public NADI topology.
- No Cloudflare paid-plan upgrade.
- No paid hosting or paid inference provider.
- No public dispatch from the benchmark gateway.
- No sending private memory, connected-app data, credentials, or privileged instructions to volunteer machines.
- No claim of 1,000 concurrent generations until sustained tests prove it.
- No production migration, secret provisioning, deployment, or feature-flag change as part of this architecture decision.
