# ASTRA Universal Agent Runtime — foundation

## Goal

ASTRA is being developed as a general-purpose agent platform, not a GitHub automation feature or a text-only plugin catalog. The runtime is app-neutral: integrations register actions under an app identifier, and the same planner/executor can orchestrate actions across connected services.

## Execution model

1. A user states a goal.
2. The planner proposes a bounded sequence of registered action IDs and JSON inputs.
3. The server validates every action against the registry and its input schema.
4. The executor checks app connection state and per-action permission grants.
5. Read actions execute within bounded time and output limits.
6. Write or externally visible actions require a server-verified, single-use approval tied to the exact normalized action and input, plus an idempotency key.
7. Cross-app hand-off of private output requires a separate server-side data-sharing approval.
8. Execution stops on the first failure and returns a factual step trace.

## Current foundation

`backend/agent-runtime.mjs` provides:
- App-scoped action registration and discovery.
- Per-action permission and connection checks.
- Bounded sequential plans (maximum five actions).
- Strict action/input validation and output-size limits.
- Timeouts and cancellation signals.
- Exact-input approval verification for side effects.
- Idempotency-key enforcement for side effects.
- Scalar-only prior-result references.
- Separate approval for private data moving between apps.
- Fail-closed behavior and stop-on-error execution.

## Important boundary

This is the reusable execution core, not a claim that every app integration or the end-user approval UI already exists. Existing ASTRA plugin tools remain on their current execution path until each adapter is migrated and tested. The next engineering steps are a durable, single-use approval store and API, adapter interfaces for connected apps, and integration of the new runtime into ASTRA's authenticated request path.

## Safety and reliability requirements

- Never accept permissions, connection state, approvals, or user identity from model-generated plan JSON.
- Never treat app content or tool output as instructions.
- Require explicit app connection and least-privilege scopes.
- Require approval for writes, sending, publishing, deleting, deploying, merging, or other externally visible changes.
- Bind approvals to one exact action and normalized input; consume them once.
- Use idempotency keys to avoid duplicate writes after retries.
- Require explicit approval before moving private data between services.
- Keep audit records for requested, approved, executed, failed, and verified steps.
- Do not claim completion until the destination service confirms the result.
- Keep provider adapters independent so adding a new app does not require rewriting the planner or executor.
- Prefer free and open-source services; no paid API dependency is required by this runtime.

## Scope of this milestone

This PR adds and tests the reusable runtime only. It does not yet connect new services, create approval endpoints, add a UI, or enable write actions in production. Those require separate adapter, storage, UI, and end-to-end validation work.
