# ASTRA community inference consent contract

## Status and boundary

This is a server-side consent foundation and payload contract only. It does not add a user-facing consent dialog, enroll workers, create a scheduler, connect the model router, or dispatch any user prompt. Do not enable community inference until the UI, trusted API adapter, and end-to-end tests are implemented and reviewed.

The contract is intentionally separate from PR #223 and PR #224. It can be reviewed independently before those experimental branches are reconciled.

## Required user-facing disclosure

Before any prompt or selected context leaves the device, show a distinct, per-request confirmation. The UI must name the destination (the community worker / volunteer-operated machine), explain that the operator may inspect plaintext while processing it, and list exactly what will be sent.

Suggested disclosure:

> **Send this request to a community worker?**
>
> The selected community worker is operated by a volunteer, not by ASTRA. Its operator may be able to read the text sent to it. This request will send the messages and any context you explicitly select, plus the selected model and generation settings. It will not send your account or session identity, private memories by default, connected-app data, uploaded files, credentials, internal instructions, or tool permissions. Community workers cannot run ASTRA tools.
>
> This approval applies only to this exact request, model, destination, conversation, and selected context. If any of those change, ASTRA must ask again. Approval does not authorize retention, training, analytics, or any other use.

The action must be an affirmative user choice, not a default-on toggle, prechecked box, or inferred consent. A user must be able to cancel. A separate revoke control should invalidate any still-unconsumed receipt.

## Receipt purpose separation

The chat consent preview issues receipts with the database purpose `community-consent-preview`. The inference consume function accepts only `community-inference` receipts. The preview RPC itself can issue only the preview purpose; its older untyped signature is removed by the additive purpose-separation migration. A preview receipt is therefore not dispatch authorization, cannot be consumed by the inference path, and cannot be upgraded by changing a browser field. A future real-dispatch consent flow must use a separately reviewed issuance path that explicitly creates `community-inference` receipts.

## Receipt lifecycle

1. The trusted API authenticates the caller with Supabase Auth and validates the active session. Do not trust a decoded-but-unverified JWT or browser-supplied user/session identifiers.
2. The UI displays the disclosure and sends an explicit affirmative action for the exact prompt, destination worker, model revision, conversation and selected context.
3. The server sanitizes messages and selected context, calculates SHA-256 digests over canonical JSON, and calls `public.astra_community_issue_consent` through a trusted service-role adapter.
4. The database stores only account/session/conversation/destination/model binding metadata, version, timestamps and digests. It never stores prompt or context plaintext.
5. Immediately before creating a worker payload, the server recomputes all digests and calls `public.astra_community_consume_consent`. The database atomically checks the complete binding, expiry and revocation state and marks the receipt consumed exactly once.
6. Only the object returned by `consumeCommunityConsentReceipt` can be passed to `createSanitizedCommunityPayload`. A browser cannot forge the internal verified-object marker by sending `verified: true`.
7. If the receipt is expired, revoked, already consumed, belongs to another user/session, or any prompt/context/model/destination field changed, fail closed and ask for fresh consent.
8. Revocation calls `public.astra_community_revoke_consent`. It invalidates unconsumed receipts. A request already sent to a volunteer worker cannot be recalled; the UI must not imply otherwise.

Receipts expire within ten minutes and are single-use. A new request or retry requires a new explicit consent receipt.

## Sanitized payload allowlist

Only these fields cross the worker boundary:

- request ID;
- destination worker ID;
- model ID and exact model revision;
- bounded plain-text messages authored by the user only, with role `user`;
- bounded plain-text context items that the user explicitly selected;
- bounded generation settings;
- receipt reference and fixed privacy declarations.

System, developer, assistant, tool and function roles are rejected. Only user-authored message text is sent; do not automatically include assistant history or tool output. Message properties other than `role` and `content` are discarded, including tool calls and function calls. The payload contains no user ID, session ID, private memory object, connected-app result, uploaded file, credential, tool definition, tool token, or tool-execution permission.

The selected context strings are content the user has explicitly chosen to share. Do not populate this field automatically from private memory, connected apps, files, project secrets, or prior conversation history.

## Database adapter contract

The companion migration defines three public-schema RPC entry points, restricted to service_role. A server-only adapter must map the camelCase fields passed by `consent.mjs` to these named SQL parameters:

- `insertReceipt(row)` -> `astra_community_issue_consent`: `userId`, `sessionId`, `conversationId`, `destinationWorkerId`, `modelId`, `modelRevision`, `payloadDigest`, `contextDigest`, `bindingDigest`, `consentVersion`, `expiresAt`. Return the UUID receipt ID.
- `consumeReceipt(row)` -> `astra_community_consume_consent`: all the same binding fields plus `receiptId` and `requestId`. Return true only when the atomic update consumed exactly one matching receipt.
- `revokeReceipt(row)` -> `astra_community_revoke_consent`: `receiptId`, `userId`, `sessionId`. Return true only when the caller-owned receipt was revoked.

Keep this adapter server-only. Do not expose service-role credentials, direct private-schema access, or receipt-issuance RPCs to browser code. The SQL migration deliberately grants no direct table access to any role.


## Dedicated consent-preview Worker

A minimal isolated Worker entrypoint is available at `backend/community-consent-preview-worker.js`, with its separate configuration at `backend/wrangler.consent-preview.toml`. It exposes only the three consent endpoints and has no AI, D1, queue, storage, cron, or shared API bindings. Its configured Supabase URL and publishable key point to `astralore-dev`. The allowed browser origin must be explicitly set as `ASTRA_CONSENT_ALLOWED_ORIGIN` at deployment time.

The dedicated Worker has not been deployed. Its service-role key is intentionally absent from source and Wrangler variables. Do not enable the consent UI until the isolated Worker is deployed with a development-only service-role secret, the three consent migrations are verified in that same development project, and a reviewed worker/model identity is configured. Do not copy secrets from the shared preview Worker. Community dispatch remains disabled.

## Preview activation prerequisites

The chat page calls the Worker endpoints `GET /community-consent/status`, `POST /community-consent/issue`, and `POST /community-consent/revoke`. The Worker first verifies the bearer token with Supabase Auth `/auth/v1/user` (the server-side `getUser` check that detects revoked sessions), then validates the JWT `sub`, `session_id`, `aud`, `exp`, and configured project issuer before accepting consent operations. Decoded claims are never treated as authentication by themselves.

The consent UI remains unavailable until all of the following are configured in the isolated preview environment:

- Apply the migration to the dedicated development Supabase project only, after review.
- Set the server-only secret `SUPABASE_SERVICE_ROLE_KEY` on the preview Worker. Never place it in Pages variables or browser code.
- Set `ASTRA_COMMUNITY_CONSENT_MIGRATION_READY=true` only after the migration is confirmed applied.
- Set `NADI_COMMUNITY_WORKER_ID`, `NADI_COMMUNITY_MODEL_ID`, and `NADI_COMMUNITY_MODEL_REVISION` to a reviewed, registered worker/model identity.

The original consent-receipts, purpose-separation, and revocation-hardening migrations have been applied only to the isolated `astralore-dev` Supabase project. The shared preview Worker has a service-role secret in its live secret inventory; its value and project association have not been verified, so it must not be reused or copied for consent preview. The dedicated consent-preview Worker has no service-role secret configured and has not been deployed. Even after the consent preview becomes available, `communityDispatchEnabled` remains false. A separate dispatcher review and activation are required before any prompt can leave ASTRA for a community worker.

## Implementation limitations and next gate

The branch now includes a server-only Supabase RPC adapter, an authenticated Worker API, JWT session-ID binding (decoded only after the bearer token has been verified against Supabase Auth), and an ASTRA chat consent-preview dialog. The dialog requires an unchecked affirmative checkbox and submits only the current user-authored prompt plus the active cloud conversation ID. It never sends assistant history, private memories, connected-app data, attachments, or tools. The API ignores browser-supplied user/session/destination/model identity and derives identity from the verified session and destination/model from server configuration.

The preview receipt is digest-only and expires within ten minutes. The API uses bounded streaming JSON parsing, requires JSON content type and an object body, rejects oversized bodies, sets no-store response headers, and distinguishes invalid input from storage unavailability. Receipt creation derives user/session/destination/model only from verified server context. Revocation is authenticated and bound to the same user and session; the database now revokes only matching, unexpired, unused preview receipts and does not reveal whether another account owns a receipt. The original consent-receipts, purpose-separation, and revocation-hardening migrations are applied only to `astralore-dev`; no preview secrets have been added, and no worker dispatch is wired to Nova chat. The purpose-separation migration was verified against the dev database: preview issuance succeeds, inference-purpose issuance through the preview RPC is rejected, and preview receipts cannot be consumed by the inference RPC.
