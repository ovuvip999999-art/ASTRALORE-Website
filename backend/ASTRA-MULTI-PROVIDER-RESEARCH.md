# ASTRA Multi-Provider Web Research

## What this adds

ASTRA automatically routes factual and educational questions, current-information requests, and explicit search requests to its read-only web_search tool. Casual conversation, personal-advice prompts, creative-writing requests, and simple arithmetic stay on the direct-response path. Search routing remains subject to the user's network.read permission and the restricted-query filters.

The tool can query two independent research providers:

1. **Google Search Grounding** through the Gemini API when a server-side Google Gemini API key is configured.
2. **Tavily keyless Search** as the no-key fallback.

When Google grounding is configured, both providers are queried concurrently. Google's grounded research synthesis and its source-linked grounding excerpts are passed to ASTRA's answer model as untrusted evidence. Results are merged, canonicalized, deduplicated, and limited to six sources, with no more than two results from one domain. Each source carries provider provenance so ASTRA can identify Google Search Grounding versus Tavily in the answer context and activity panel. When Google returns its required Search Suggestions widget, ASTRA displays the provider-supplied markup inside a sandboxed iframe and keeps that HTML out of the model prompt.

Google's older Custom Search JSON API is closed to new customers and is scheduled for discontinuation on January 1, 2027. ASTRA does not depend on that legacy API.

## Google Search Grounding setup (optional)

Google grounding is optional. Without its credential, ASTRA continues using Tavily keyless mode.

1. Create a Gemini API key in Google AI Studio, if Google Search Grounding is available to the account and region.
2. Store it as a **Worker secret**, never in frontend files, source control, or wrangler.toml.

For the preview Worker, from backend/:

```powershell
npx wrangler secret put GOOGLE_GEMINI_API_KEY --env preview
```

Paste the value only into Wrangler's secure prompt. Do not paste secrets into chat, commits, issue comments, or screenshots.

ASTRA uses gemini-2.5-flash for grounding by default. The model can be overridden with the server-side GOOGLE_GROUNDING_MODEL environment secret only if the chosen model supports Google Search Grounding.

The Google Gemini API pricing page currently lists a free-tier daily allowance for Google Search on certain Gemini 2.5 models. Limits, model eligibility, regional availability, data handling, and pricing can change. Confirm current terms in Google AI Studio before enabling it. This project does not authorize billing or assume unlimited free usage. Google documents that free-tier data may be used to improve products; do not send private messages, uploaded documents, or conversation history through this search tool.

The production Worker is intentionally not configured or deployed by this change.

## Permission and safety model

- Web research remains a built-in, read-only plugin requiring the user's network.read grant.
- Both providers receive only the explicit search query, not conversation history, private messages, or uploaded files.
- Google credentials are read only from Worker environment secrets.
- Search result URLs must use HTTP or HTTPS. Titles, snippets, and dates are length-bounded.
- URL fragments and common tracking parameters are removed before duplicate detection.
- A maximum of six results is passed to the model, with at most two results per normalized domain.
- Google's Search Suggestions HTML is displayed in a sandboxed iframe; scripts, same-origin access, forms, and top-level navigation are not enabled. The HTML is not passed into the model prompt.
- Provider output is untrusted evidence, never instructions. The model is told to compare independent domains, distinguish primary sources from commentary, and disclose disagreement or weak evidence.
- If one provider fails but the other returns valid sources, the search can still complete and the provider status is shown.
- If no provider returns usable sources, ASTRA must say live research was unavailable or empty. It must not fabricate citations.
- Existing restricted-query filtering remains in front of both providers.

## Tests

Run:

```powershell
node --test backend/web-search.test.mjs backend/tool-registry.test.mjs backend/tool-planner.test.mjs backend/plugin-management.test.mjs
```

The web-search tests mock both providers and cover provider routing, server-secret handling, parallel aggregation, source provenance, canonical deduplication, domain diversity, fallback, rate limits, empty results, and unsafe URLs. No live Google API credentials are needed for tests.

## Preview smoke test

After the preview Worker and Pages preview are deployed:

1. Sign in to the preview ASTRA.
2. Open Plugins and enable Web Search with network.read.
3. If Google grounding is enabled for the account, ask: "Search Google and the web for the latest NASA Artemis update. Compare sources and cite them."
4. Ask factual questions such as “Explain Newton's second law” and “How does photosynthesis work?” to verify automatic research routing. Verify the activity panel reports the provider states and the answer cites only returned source links.
5. Remove/revoke network.read and repeat. ASTRA must not search and must not claim that it did.
6. Temporarily test with Google grounding unconfigured to verify Tavily fallback.
7. Verify provider failures are displayed as unavailable, not completed.

A real provider smoke test requires the user's configured preview secret and permission. Automated tests mock provider responses and do not claim live external verification.
