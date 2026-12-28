# NADI trusted benchmark controller core

## Status

The controller core is implemented as a server-side library with an explicit trusted-adapter boundary. It is not yet connected to worker enrollment, a live worker transport, a deployed controller Worker, or inference dispatch. The module is intentionally not imported by the Nova chat route.

## Measurement flow

1. The caller must load an already operator-approved worker and its exact declared model revision from the private control-plane store.
2. The controller creates 100 independent challenges using cryptographically secure random nonces and randomized arithmetic values.
3. A trusted server-side `runInference` adapter sends each challenge to the selected worker/model. The adapter is injected by backend code; it must never come from request JSON, worker metadata, or a user-controlled URL.
4. The controller measures elapsed wall-clock time around each adapter call. It validates the exact JSON response and the challenge nonce/answer.
5. A trusted server-side `countTokens` adapter counts the returned output using the tokenizer for the exact model revision. Worker-reported token counts are not accepted.
6. The controller computes success rate, aggregate output throughput and p10 per-request throughput itself.
7. Only results meeting 99% success and p10 >= 10 tokens/second are passed to the service-role-only benchmark RPC. The database independently checks worker approval, model revision, concurrency, timestamps and thresholds.

The durable database remains the final eligibility gate. A failed challenge or missing trusted adapter does not create a benchmark record.

## Trusted adapter contract

`runInference({ workerId, modelId, modelRevision, challengeId, challenge, signal })`

- Must use an authenticated, fixed worker transport implemented by trusted backend code.
- Must not accept arbitrary endpoint URLs from workers or users.
- Must return the raw generated text; it must not supply latency, token counts, success rates or eligibility flags.
- Must enforce cancellation and a bounded request timeout.
- Must not pass user prompts, ASTRA memories, connected-app data, credentials or tools to the worker.

`countTokens(text, modelId, modelRevision)`

- Must use a trusted tokenizer pinned to the exact model revision.
- Must reject unknown model revisions; do not fall back to character or whitespace estimates.

`recordBenchmark(rpcArguments)`

- Must call `private.astra_community_record_worker_benchmark` using a backend-held Supabase service-role credential.
- The credential must never be exposed to a browser, worker agent, benchmark target or repository.
- Must return true only when the database RPC returns true.

## Important trust limitation

This is a controller-measured operational benchmark, not cryptographic proof that a remote machine physically executed a particular model. A malicious worker operator can fabricate model output, even when challenges are unpredictable. The challenge makes simple replay and stale-artifact submission harder, but cannot establish remote hardware attestation. Treat benchmark results as a screening signal, retain operator approval and periodic rechecks, and never describe a volunteer worker as cryptographically trusted.

The existing benchmark database schema records controller-computed throughput. The controller deliberately does not accept worker-submitted timing or token-count fields.

## Current rollout boundary

- No worker registration or enrollment endpoint is added.
- No worker is enrolled or approved by this code.
- No benchmark is run against a real worker.
- No Nova chat route imports this module.
- No inference job is enqueued and no prompt is dispatched.
- No deployment, secret, or production setting is changed.

## Next integration gate

Implement a fixed, authenticated outbound worker transport and exact-revision tokenizer adapter. Add tests for worker authentication, request replay, timeout/cancellation, wrong model revision, malformed output, and database rejection. Only then should a dedicated preview controller Worker be wired to this library.
