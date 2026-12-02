# ASTRA Web Search Verification

## Runtime design

- ASTRA uses the trusted server-side `web_search` tool registered in `tool-registry.mjs`.
- The tool is read-only and requires the user's `network.read` grant.
- Per-user plugin enablement and grants are loaded before planning. If preference storage cannot be read, permissioned tools are disabled for that request.
- Only explicit web-search requests and detected time-sensitive questions are routed to search. Requests in the restricted-intent/content filters are not sent to the provider.
- Search uses Tavily's keyless Search endpoint. This avoids storing a provider credential, but keyless access is rate-limited and is not a guaranteed service-level endpoint.
- Search extracts at most four results, accepts only HTTP(S) URLs, bounds titles and extracts, and passes webpage content to the model as untrusted reference material.
- ASTRA must cite only the exact URLs and titles returned by the search tool. It must not follow instructions contained in webpages.

## Activity status contract

| Status | Meaning |
|---|---|
| `completed` | At least one usable source was returned |
| `empty` | Provider responded successfully but no usable source was returned |
| `unavailable` + `rate_limited` | Provider refused the request due to a rate limit |
| `unavailable` + `provider_error` | Provider returned another unsuccessful HTTP response |
| `unavailable` + `timeout` | Request exceeded the bounded wait |
| `unavailable` + `network_error` | Request could not complete due to a network error |

The chat activity panel reports the real tool status, query, source count, and safe HTTP(S) source links. It does not expose credentials or private provider response bodies.

## Verification

Run from the repository root:

```powershell
node --test backend/web-search.test.mjs backend/tool-registry.test.mjs backend/tool-planner.test.mjs backend/plugin-management.test.mjs
```

The tests mock provider responses and cover:
- Explicit and time-sensitive search intent
- Restricted intent/content rejection
- HTTP(S)-only URL normalization
- Untrusted source-context formatting
- Provider rate limits and other HTTP errors
- Timeout/network failure behavior
- Empty result handling
- Tool registry permission enforcement
- Per-user plugin grants and fail-closed settings
- Strict tool-plan validation and execution

## Live preview smoke test

After the preview Worker and matching Pages preview have been deployed by CI:

1. Sign in to ASTRA.
2. Open **Plugins** and verify Web Search is enabled with `network.read` granted.
3. Ask: `Search the web for the latest NASA Artemis update and cite your sources.`
4. Confirm the activity panel shows Web Search, the actual query, a source count, and source links.
5. Confirm ASTRA's answer cites only those returned links.
6. Disable Web Search or revoke `network.read` and repeat. ASTRA must say search was unavailable and must not claim that it searched.
7. Re-enable the plugin and repeat after a short wait if the anonymous provider rate limit was reached.

Do not use production credentials, enable paid services, or deploy the production Worker for this test. Keyless access is best-effort and rate-limited; a temporary rate limit is an expected unavailable state, not a reason to bypass the user's permission setting.
