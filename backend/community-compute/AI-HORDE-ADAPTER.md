# AI Horde community inference adapter

## Purpose and status

The ASTRA adapter provides an optional, zero-cash-cost community inference source using the AI Horde OpenAI-compatible chat front.

- Base URL: https://oai.aihorde.net/v1
- Authentication: the shared anonymous key only (0000000000); caller-provided API keys are ignored.
- The adapter is preview-only and is not connected to ASTRA's production model router.
- It does not make AI Horde a guaranteed-capacity source. Online models, worker availability, queue priority and anonymous request limits fluctuate.

Official provider documentation:
- OpenAI-compatible chat front: https://haidra-org.github.io/AI-Horde/how-to/send_chat_completions/
- Native text generation: https://haidra-org.github.io/AI-Horde/how-to/send_text_generation_requests/

## Cost and queue protections

Every request:
- uses the anonymous key, never a user's key or an ASTRA provider secret;
- sets the Horde max_kudos estimate to 1, so a larger estimated request is rejected before queueing;
- uses availability_mode fail_fast, rather than waiting indefinitely;
- does not automatically retry a request that may already have been accepted;
- maps rate limits and unavailable workers to bounded ASTRA error codes.

This is zero-cash-cost integration, not an unlimited API. Anonymous requests share one low-priority account and may receive 429 TooManyPrompts or no-worker errors. The adapter never falls back to a paid key or paid API.

## Worker selection

The adapter first reads the live /models catalogue and sends a request only when at least one requested model is listed with one or more workers. It restricts jobs to workers marked trusted and validated and requests strict OpenAI conformance.

These filters do not guarantee uptime, a particular GPU, model quality, or confidentiality. A model can disappear between discovery and request admission. The provider may still reject a request if no eligible worker remains.

## Privacy boundary

AI Horde is a volunteer-operated network. A volunteer worker processes plaintext messages and may be able to inspect the content it receives. Trusted/validated worker filters are not end-to-end encryption and do not make the volunteer operator equivalent to ASTRA's trusted backend.

The adapter therefore:
- requires a backend-verified, explicit consent receipt with scope community-inference on every call;
- forwards only whitelisted plain-text user and assistant messages;
- rejects system, developer, and tool roles so ASTRA's internal system instructions and tool output are not sent by this path;
- strips all unrecognized message properties;
- never forwards user/account IDs, private memory objects, uploaded files, connected-app data, API keys, Supabase tokens, or tool credentials;
- does not pass tool definitions or authorize worker-generated tool calls;
- does not send images or other modalities through this adapter.

If a user deliberately includes private information in the exact message text they consent to share, that text will be sent to the volunteer worker. Consent must be specific to the content and destination, not a blanket setting.

The consent.verified flag is an internal backend contract, not proof that a browser client may self-assert. The eventual caller must verify a durable consent receipt in ASTRA's trusted backend before invoking this module. This PR does not create that consent store or user-facing consent dialog.

## Response handling

The adapter preserves the OpenAI-compatible JSON/SSE shape, but it does not blindly pass through worker control data:
- non-streaming responses containing unexpected tool calls are rejected;
- streaming frames containing tool calls or upstream error bodies are replaced with a bounded ASTRA error event;
- the stream ends after that error, and the caller must discard any partial text;
- malformed or oversized SSE frames are rejected;
- rendered content remains untrusted and must pass ASTRA's existing safety/content checks.

ASTRA's caller must never execute tool calls from this community-only path and must not automatically replay a stream after output has started.

The adapter does not itself execute ASTRA research, memory retrieval, plugins, connected apps, or any other tools.

## Validation and rollout gates

The automated tests use mocked responses only; they do not spend kudos or submit prompts to AI Horde.

Before any real preview request:
1. Verify the live model catalogue shows the selected candidate and at least one online worker.
2. Verify the request is within the anonymous no-kudos allowance.
3. Use only synthetic, non-sensitive test text with explicit test consent.
4. Confirm the server secret store is not involved and no paid key is present.
5. Confirm logs contain no prompt text, consent receipt, or provider credentials.

Before public use, add the durable consent receipt workflow, quota/abuse safeguards, request cancellation/timeout ownership, multi-user fair scheduling, privacy notices and load tests. AI Horde must remain an optional fallback/community lane, not the sole capacity guarantee.

## Current scope

- No production routing change.
- No Worker secret or API key added.
- No database migration or persistent consent store.
- No user data is sent to AI Horde by this change.
- No automatic retries or paid fallback.
- No claim that 10,000 sessions or 1,000 concurrent generations are supported.
