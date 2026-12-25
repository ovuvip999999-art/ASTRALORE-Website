# Nova inference provider: AI by TryFlama

Status: **adapter compatibility tested; live provider activation pending terms clarification and a real preview secret**.

## Provider preset

AI by TryFlama exposes an OpenAI-compatible Chat Completions API and supports server-side bearer authentication.

- Base URL: `https://ai.tryflama.com/v1`
- Chat completions URL: `https://ai.tryflama.com/v1/chat/completions`
- Suggested initial model to evaluate: `deepseek-v4.1-flash-1017`
- Nova fallback slot: `ASTRA_NOVA_FALLBACK_1_*`

Nova's ordered fallback adapter already supports this protocol. No provider-specific runtime dependency or browser-side key is needed.

## Preview configuration (only after provider eligibility is confirmed)

Set these on the **preview Worker only**:

- `ASTRA_NOVA_FALLBACK_1_API_URL=https://ai.tryflama.com/v1/chat/completions`
- `ASTRA_NOVA_FALLBACK_1_MODEL=deepseek-v4.1-flash-1017`
- `ASTRA_NOVA_FALLBACK_1_API_KEY` as a Cloudflare Worker secret

Never commit the API key, place it in Pages/browser variables, or send it in chat. Do not configure production as part of this work.

## Terms and availability gate

The provider's published English legal PDF says the API is free, permits integration into an application, and allows use from age 13 with guardian supervision/consent below 18. However, its newer online Terms of Service page states that users must have reached the minimum legal age to enter a binding contract. These statements are not fully aligned.

Before creating or activating an account/key, obtain written clarification from TryFlama about which eligibility rule governs, and confirm that the proposed public Nova integration is permitted. The service also provides no uptime, capacity, or continuity guarantee and may change models or limits.

## Validation still required

The automated test added with this preset uses a mocked OpenAI-compatible response. It validates URL, bearer header, model selection, and fallback routing only. It is **not** a live API test. Before treating the provider as active, run preview-only tests for successful inference, streaming, tool calls, rate limits, upstream outage, failover, Stars refund behavior, and secret/log redaction.
