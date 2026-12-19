# ASTRA Groq inference adapter

ASTRA can use Groq as an optional hosted inference provider through the existing provider-neutral Neural Core. This adapter does not make Groq mandatory and does not change production configuration.

## Provider order

1. ASTRA-owned primary OpenAI-compatible endpoint (ASTRA_LLM_*).
2. ASTRA-owned secondary endpoint (ASTRA_LLM_FALLBACK_*).
3. Groq (ASTRA_GROQ_API_KEY), when configured.
4. Cloudflare Workers AI only when ASTRA_ALLOW_WORKERS_AI_FALLBACK=true is explicitly set.

Workers AI is no longer selected implicitly when it is the only configured binding. This prevents a hidden dependency on its free allocation.

## Preview configuration

Set the Groq API key as a Worker secret, never as a plain vars value, frontend variable, source-code constant, or chat message.

From the backend directory, configure the preview environment:

    wrangler.cmd secret put ASTRA_GROQ_API_KEY --env preview

Paste the key only into the Wrangler prompt. Do not paste it into GitHub, this chat, logs, or source files.

Optional model override (default: openai/gpt-oss-20b):

    [env.preview.vars]
    ASTRA_GROQ_MODEL = "openai/gpt-oss-20b"

The model override is not a secret. The adapter uses Groq's OpenAI-compatible chat-completions endpoint and supports both JSON and streaming responses.

## Limits and operational notes

- Groq free-tier limits are model- and organization-specific and can change. Read the current Groq Limits page before relying on a particular request or token allowance.
- HTTP 429 and transient 5xx/network failures count toward the provider circuit breaker. Repeated failures open that provider's circuit temporarily.
- Provider status reports configuration and circuit state only; it does not claim the provider is live or has remaining quota.
- A configured API key is required before Groq can be selected. Without it, ASTRA reports no eligible provider unless an ASTRA-owned endpoint or explicitly enabled fallback is available.
- Do not send private or sensitive user content to a provider until its data-handling terms have been reviewed.
- No paid plan, billing method, or production deployment is required by this code change.