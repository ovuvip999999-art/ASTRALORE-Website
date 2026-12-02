# ASTRA Multi-Provider Web Research

## What this adds

ASTRA's read-only web_search tool can query two independent providers:

1. **Google Programmable Search (Custom Search JSON API)** when both server-side secrets are configured.
2. **Tavily keyless Search** as the no-key fallback.

When Google is configured, both providers are queried concurrently. Results are merged, canonicalized, deduplicated, and limited to six sources, with no more than two results from one domain. Each source carries provider provenance so the answer and activity panel can distinguish Google from Tavily.

This is a multi-provider search capability, not a guarantee that every search will return results. Provider quotas, network failures, and provider availability still apply. The Worker reports those states instead of claiming a search succeeded.

## Google setup (optional)

Google CSE is optional. Without its credentials, ASTRA continues using Tavily keyless mode.

1. Create/configure a Programmable Search Engine and obtain its Search engine ID (cx).
2. Enable the Custom Search JSON API for the associated Google Cloud project and obtain an API key.
3. Store both values as **Worker secrets**, never in frontend files, source control, or wrangler.toml.

For the preview Worker, from backend/:

```powershell
npx wrangler secret put GOOGLE_CSE_API_KEY --env preview
npx wrangler secret put GOOGLE_CSE_CX --env preview
```

Paste the values only into Wrangler's secure prompt. Do not paste secrets into chat, commits, issue comments, or screenshots.

The production Worker is intentionally not configured or deployed by this change. Do not run the commands without --env preview unless production configuration has been explicitly authorized.

Google's API quota and billing terms are controlled by Google and can change. Verify the current terms in the Google Cloud console before enabling the provider. This project does not assume that Google search is unlimited or permanently free.

## Permission and safety model

- Web research remains a built-in, read-only plugin requiring the user's network.read grant.
- Both providers receive only the explicit search query, not conversation history, private messages, or uploaded files.
- API credentials are read only from Worker environment secrets.
- Search result URLs must use HTTP or HTTPS. Titles, snippets, and dates are length-bounded.
- URL fragments and common tracking parameters are removed before duplicate detection.
- A maximum of six results is passed to the model, with at most two results per normalized domain.
- Provider output is untrusted evidence, never instructions. The model is told to compare independent domains, distinguish primary sources from commentary, and disclose disagreement or weak evidence.
- If one provider fails but the other returns valid sources, the search can still complete and the provider status is shown.
- If no provider returns usable sources, ASTRA must say live research was unavailable or empty. It must not fabricate citations.
- Existing restricted-query filtering remains in front of both providers.

## Tests

Run:

```powershell
node --test backend/web-search.test.mjs backend/tool-registry.test.mjs backend/tool-planner.test.mjs backend/plugin-management.test.mjs
```

The web-search tests mock both providers and cover provider routing, secret handling, parallel aggregation, source provenance, canonical deduplication, domain diversity, fallback, rate limits, empty results, and unsafe URLs. No live Google API credentials are needed for tests.

## Preview smoke test

After the preview Worker and Pages preview are deployed:

1. Sign in to the preview ASTRA.
2. Open Plugins and enable Web Search with network.read.
3. Ask: "Search Google and the web for the latest NASA Artemis update. Compare sources and cite them."
4. With Google secrets configured, verify the activity panel reports both Google and Tavily provider states and the answer cites only returned source links.
5. Remove/revoke network.read and repeat. ASTRA must not search and must not claim that it did.
6. Temporarily test with Google unconfigured to verify Tavily fallback.
7. Verify provider failures are displayed as unavailable, not completed.

A real provider smoke test requires the user's configured preview secrets and permission. Automated tests mock provider responses and do not claim live external verification.
