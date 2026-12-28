# NADI benchmark transport and tokenizer adapters

## Status

This change adds backend-only adapter modules. It does not deploy a gateway, create worker credentials, enroll workers, run a real benchmark, enable dispatch, or connect Nova chat. A trusted gateway origin and per-worker HMAC secret resolver must be configured by an operator before any real benchmark can run.

## Authenticated worker transport

`createAuthenticatedWorkerTransport` accepts only trusted backend configuration:

- `gatewayUrl`: one HTTPS origin configured by the operator. It must not contain credentials, a path, query, fragment, localhost name, or IP literal.
- `getWorkerSecret(workerId)`: resolves a worker-specific HMAC secret from a server-side secret store. It is never read from worker metadata or request JSON.
- `consumeResponseNonce(nonce, expiresAt)`: a durable atomic insert-if-absent operation. It must reject a nonce that has already been consumed and must fail closed when the store is unavailable.
- `fetchImpl`: server-side fetch only; no browser/client transport.

Every request is sent to the fixed `/v1/benchmark` route. Worker IDs and model IDs are data in the signed body, never URL hosts or paths. Redirects are rejected. Requests carry a SHA-256 HMAC over canonical JSON, a fresh nonce, trusted timestamp, exact model revision and one synthetic benchmark challenge. Responses must carry a valid HMAC, a fresh durable nonce and exact worker/model/challenge bindings. Response bodies are capped at 8 KiB; output text is capped at 4 KiB. The caller's abort signal is combined with a bounded transport timeout.

The gateway/worker must verify request signatures with the matching per-worker secret and persist request nonces atomically before executing a challenge. It must sign responses using the same worker secret and a new response nonce. This repository module verifies responses; it does not implement or deploy the remote gateway.

The gateway origin is privileged deployment configuration. Do not expose a user-controlled setting for it. A misconfigured trusted gateway can still be unsafe; keep it on an operator-controlled public HTTPS host and restrict its network egress to the intended worker fleet.

## Exact-revision tokenizer adapter

`createExactRevisionTokenizerAdapter` requires a backend-owned registry keyed by `modelId@modelRevision`. Each entry declares both the model SHA-256 revision and tokenizer artifact SHA-256 revision, and supplies a trusted tokenizer implementation with `encode(text)`. Token counts are the encoded token-array length. Unknown model revisions, invalid tokenizer outputs and missing implementations are rejected; there is no character-count, whitespace-count or worker-reported fallback.

No model or tokenizer artifact is bundled by this change. Before adding a registry entry, verify the tokenizer artifact against its declared digest and verify that it is the tokenizer shipped for that exact model revision. A tokenizer implementation must be loaded from a trusted, pinned backend dependency or immutable artifact—not from a worker or request.

## Security and rollout boundary

- No arbitrary worker URL, URL redirect, worker-reported latency or worker-reported token count is accepted.
- HMAC secrets remain server-side and must be unique per worker.
- Response replay protection depends on the injected durable nonce store; in-memory stores are not production-safe.
- This protocol is authenticated transport, not hardware attestation. A malicious operator controlling a worker can still fabricate inference output.
- No secrets, database migrations, database writes, worker enrollment, dispatch, Nova integration or production settings are included.

## Adapter composition

`createNadiTrustedBenchmarkAdapters` composes the fixed-gateway transport and exact-revision tokenizer registry into the adapter shape consumed by `runTrustedCommunityWorkerBenchmark`. The durable recorder remains a required backend callback and must call the private service-role benchmark RPC. It returns true only for an explicit boolean true; any other response fails closed. This composition is testable without contacting a real worker or database.
