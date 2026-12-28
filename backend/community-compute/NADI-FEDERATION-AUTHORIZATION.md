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

This milestone does not add a prompt-dispatch route, configure signing keys, or enable remote inference. The explicit consent UI and receipt issuer are implemented as a separate follow-up, but no signing key or model revision has been provisioned. It does not enable Nova community inference or change any feature flag.

Before any user prompt can be sent remotely, ASTRA must ship and test the actual consent UI/issuer, durable authorization storage, service-side Stars reservation/refund, revocation and cancellation semantics, gateway directory publication/rotation, exact model/tokenizer pinning, worker isolation, and sustained capacity tests. User dispatch remains disabled until all gates are reviewed and explicitly enabled.


## Durable Supabase authorization and service-side Stars (follow-up implementation)

The follow-up implementation adds:

- `supabase-nadi-durable-adapters.mjs`: service-role-only Supabase RPC adapters implementing the existing authorization-store contract and Stars ledger contract. The service-role credential is read only from backend environment configuration and is never included in a permit or worker request.
- `private.astra_nadi_account_refs`: maps a random opaque consent `accountRef` to one ASTRA Auth user. The trusted backend binds it through `astra_nadi_bind_account_ref`; an existing reference cannot be rebound to another user.
- `private.astra_nadi_dispatch_authorizations`: durable permit, request, model, payload digest, expiry, reservation, and settlement state. It contains the account/user linkage and stays inaccessible to browser roles.
- Service-role-only RPCs for exact Stars reservation, idempotent settlement/refund, durable create/read/consume/revoke/begin-settlement/complete-settlement operations.

The service-side Stars functions accept an opaque account reference and reservation ID, then resolve and verify the actual account from private database records. They never accept a caller-supplied user ID for reservation settlement. The authorization row is bound to the exact still-reserved Stars reservation and account before it can be persisted.

### Migration dependency and application order

`20261228_nadi_durable_authorization_stars.sql` depends on the two Nova Stars migrations currently tracked in PR #270:

1. `20261223_nova_public_inference_fair_use.sql`
2. `20261225_nova_per_account_neuron_cooldowns.sql`
3. `20261228_nadi_durable_authorization_stars.sql`

The NADI migration has **not** been applied to any Supabase project. CI uses a disposable PostgreSQL fixture matching the prerequisite schema to validate the SQL functions, access grants, reservation binding, one-time consume, idempotent settlement, cross-account rejection, and Free cooldown behavior. Before any development database application, the two Nova Stars migrations must first be present and verified on the intended isolated development branch/database.

The migration grants the private ledger tables only to the trusted service role as required for the narrowly scoped `SECURITY INVOKER` RPCs. Browser roles receive neither private-table access nor execute permission on these RPCs. Do not put `SUPABASE_SERVICE_ROLE_KEY` in frontend or worker-agent configuration.

### Remaining non-goals

This follow-up does not implement the consent UI/receipt issuer, does not provision signing keys or account-reference mappings for real users, does not deploy a gateway, and does not add or enable a Nova prompt-dispatch route. Public community prompt dispatch remains disabled. No database migration, secret provisioning, deployment, production change, or merge is part of this work.


## Signed directory to independent gateway discovery

`federated-gateway-discovery.mjs` connects the signed directory verifier to operator-hosted gateway health endpoints:

- It verifies the Ed25519 signature, expiry, duplicate entries, HTTPS origin and monotonic sequence before making any probe.
- It probes only the verified origin's fixed `GET /healthz` endpoint, with a bounded 3-second timeout contract and at most eight concurrent probes.
- It accepts only the exact benchmark-only health contract: protocol v1, ready, `dispatchEnabled: false`, and the sole capability `synthetic-benchmark`.
- Unavailable, malformed, or inference-capable health responses are excluded. An invalid or replayed directory causes zero network probes.
- The outbound `probeGateway` adapter is injected deliberately; the hosting runtime must enforce HTTPS egress policy, DNS/IP filtering, and redirect rejection. The discovery module never accepts a worker-supplied URL or callback.

This is directory verification and health discovery, **not** proof that an operator is live, trustworthy, benchmark-qualified, or able to serve inference. No independent gateway is currently enrolled or deployed, no worker has been activated, and no user prompt is sent. The result always reports `dispatchEnabled: false`.


## Explicit consent UI and signed receipt issuer (follow-up)

The consent milestone now includes:

- `consent-receipt-issuer.mjs`: trusted backend issuer using Ed25519. It requires an authenticated ASTRA user, an explicit affirmative consent flag, a pinned model ID and immutable SHA-256 model revision, and a configured signing private key.
- A stable opaque per-account reference is obtained through the service-role-only `astra_nadi_get_or_create_account_ref` RPC. The raw ASTRA user ID never appears in the receipt or any worker payload.
- The receipt binds a random request ID, random receipt ID, account reference, exact prompt SHA-256, exact model ID/revision, scope, issue time, expiry, and `explicitConsent: true`.
- Receipts expire after two minutes. The prompt digest is computed over the same canonical payload structure and fixed generation settings used by the authorization verifier.
- The ASTRA composer includes a separate review action. It displays the exact prompt, requires an unchecked-by-default affirmative checkbox, verifies the prompt has not changed, and requires a current signed-in session before requesting issuance.
- The UI explicitly says that issuing a receipt does not submit the prompt. The endpoint returns `dispatchEnabled: false` and `promptDispatched: false`. It does not call the authorization service, reserve Stars, or contact a gateway.

### Receipt issuer configuration (not provisioned)

The backend needs these environment values before the UI can issue a receipt:

- `NADI_CONSENT_SIGNING_KEY_ID`: short key identifier.
- `NADI_CONSENT_SIGNING_PRIVATE_KEY`: Ed25519 PKCS#8 PEM, or base64-encoded PEM. Keep it only in trusted backend secret storage.
- `NADI_CONSENT_MODEL_ID`: exact operator/model identifier approved for a later NADI rollout.
- `NADI_CONSENT_MODEL_REVISION`: immutable `sha256:<64 lowercase hex>` model revision.

The matching Ed25519 public key must be pinned in the later authorization-service verifier. Do not add signing private keys to Git, browser configuration, client storage, worker agents, or community gateway configuration. No key has been generated or provisioned by this PR, and the model revision is not yet registered; consequently, receipt issuance will fail closed until configuration is approved.

The UI and issuer are not a dispatch implementation. No prompt is routed to a gateway, no Stars are reserved, and public NADI prompt dispatch remains disabled.
