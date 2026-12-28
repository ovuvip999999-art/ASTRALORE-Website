# NADI federation, consent and Stars authorization (implementation contract)

## What is implemented

- `federated-directory.mjs` verifies Ed25519-signed, short-lived gateway directory envelopes against pinned public keys.
- Directory updates require an atomic, strictly increasing per-key sequence. Expired, replayed, duplicate, malformed and non-HTTPS entries are rejected.
- The only advertised gateway capability in protocol v1 is `synthetic-benchmark`. The directory cannot authorize user inference.
- `dispatch-authorization.mjs` verifies an Ed25519-signed, explicit-consent receipt, binds it to the exact request, model revision and canonical payload SHA-256, reserves Stars, issues a short-lived one-time permit, and settles or refunds the reservation.
- The remote payload validator accepts only user/assistant messages and bounded generation settings. It rejects system messages, tool calls, unknown fields and oversized payloads.
- `supabase-stars-ledger.mjs` adapts the existing `astra_reserve_nova_credits` and `astra_settle_nova_credits` RPCs. It keeps the authenticated user's bearer token inside the ASTRA backend adapter; it is never part of a worker payload.
- Stars estimation follows the existing policy of approximately 10 estimated tokens per Star. The quote is computed by a backend-owned callback, never accepted from a browser or volunteer worker.

## Trust and consent receipt contract

ASTRA's trusted consent issuer signs this envelope using Ed25519:

\`\`\`json
{
  "keyId": "astra-consent-v1",
  "payload": {
    "version": 1,
    "receiptId": "consent-receipt-0001",
    "accountRef": "opaque-account-reference",
    "requestId": "request-nadi-0001",
    "modelId": "operator/model-name",
    "modelRevision": "sha256:<64-lowercase-hex-digest>",
    "payloadSha256": "<64-lowercase-hex-digest>",
    "scope": "nadi-community-inference",
    "issuedAt": 1798000000000,
    "expiresAt": 1798000180000,
    "explicitConsent": true
  },
  "signature": "<base64url-ed25519-signature>"
}
\`\`\`

The issuer must create the receipt only after a clear, affirmative user action explaining that the exact submitted prompt/context will be processed by an independently operated community worker. A generic privacy-policy acceptance, pre-checked box, or implicit continuation is not consent. The receipt is request-, model-, revision- and payload-specific and short-lived. An unconsumed permit can be revoked and its reservation released; revocation after one-time consumption requires a separately implemented worker cancellation protocol.

`accountRef` is an opaque backend-only account reference. It is not copied into the dispatch permit or sent to a community worker. The signing private key stays in ASTRA's trusted backend; only pinned public keys are used by verifiers.

## Stars ledger dependency

The RPC adapter expects the Nova Stars ledger functions and schema from the separate Nova preview work (migration files `20261223_nova_public_inference_fair_use.sql` and `20261225_nova_per_account_neuron_cooldowns.sql`, currently tracked in PR #270). Those migrations are not included or applied by this NADI PR. Do not call the adapter in a deployment until the Stars ledger is merged, applied to the intended development database, and integration-tested there.

## Authorization service adapter requirements

`createNadiDispatchAuthorizationService` requires:

1. `authorizationStore` with durable, atomic `create`, `get`, `getByRequestId`, `consume`, `beginSettlement`, and `completeSettlement` operations. `consume` must atomically enforce one-time use, expiry and exact payload bindings. `revoke` must atomically revoke only an unconsumed permit and move it to a refundable settlement state. `beginSettlement` must make settlement idempotent and reject conflicting charge amounts.
2. A Stars ledger adapter whose reserve and settle operations are idempotent. Partial reservations are immediately settled at zero and rejected. Refund/settlement is considered successful only when the ledger confirms it.
3. A backend-owned `quoteStars` callback. Never accept a Stars amount from a browser, directory entry, or worker.
4. A pinned Ed25519 consent signing key. Key rotation must be an explicit trust-root update.

The supplied Supabase adapter uses the authenticated user's existing Stars RPCs and is suitable only while the trusted backend retains that request's authenticated session. It reserves the maximum estimated prompt-plus-output budget and settles against backend-estimated actual usage; never trust worker-reported token counts or charge amounts. It is **not yet a durable background-settlement adapter**. A production asynchronous implementation still needs a service-role-only settlement RPC or another server-side ledger adapter plus a durable Supabase authorization-store implementation. Do not persist user bearer tokens to solve this.

## Deliberate non-goals / rollout gate

This milestone does not add a prompt-dispatch route, connect the signed directory to the benchmark gateway, create a consent UI, issue real consent receipts, configure signing keys, or provision a durable Supabase authorization store. It does not enable Nova community inference or change any feature flag.

Before any user prompt can be sent remotely, ASTRA must ship and test the actual consent UI/issuer, durable authorization storage, service-side Stars reservation/refund, revocation and cancellation semantics, gateway directory publication/rotation, exact model/tokenizer pinning, worker isolation, and sustained capacity tests. User dispatch remains disabled until all gates are reviewed and explicitly enabled.
