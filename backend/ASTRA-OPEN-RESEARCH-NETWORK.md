# ASTRA Open Research Network

## Purpose

ASTRA research must not depend on one search engine, one vendor, or one AI provider. The research layer is a provider registry: independent sources can be queried in parallel, their outputs normalized, deduplicated, provenance-labelled, and supplied to the answer model as untrusted evidence.

## Current provider adapters

- Google Search Grounding: optional, only when the server-side `GOOGLE_GEMINI_API_KEY` is configured.
- Tavily keyless Search: general web fallback; availability and terms are controlled by Tavily.
- SearXNG: optional self-hosted metasearch. Configure the HTTPS search endpoint with the Worker variable `ASTRA_SEARXNG_URL` (for example, an operator-controlled `https://search.example.org/search`). ASTRA appends `q` and `format=json`. Do not put credentials in the URL. Only HTTPS endpoints without embedded credentials or fragments are accepted.
- OpenAlex: free scholarly works index, queried for academic/research intent.
- Crossref: free scholarly DOI and publication metadata, queried for academic/research intent.

OpenAlex and Crossref are not general web search engines. They add research-paper coverage where appropriate. Europe PMC is strongest for biomedical and life-sciences literature. They do not replace primary papers or official publisher pages. Index records are labelled `research_index`, not `primary`.

## Routing and evidence rules

1. Existing automatic-search routing, user permission checks, and restricted-query checks remain in force.
2. General research fans out to the configured general-web providers. Scholarly intent additionally queries OpenAlex and Crossref.
3. An unconfigured optional provider is reported as `not_configured`; it is not treated as a failure.
4. A failed provider must not prevent another provider's valid results from being used.
5. Result URLs must be HTTP(S), and titles, excerpts, and dates are bounded. Results are canonicalized, deduplicated, and capped per domain.
6. Time-sensitive queries require dated results inside the freshness window. Undated or stale records are excluded.
7. Provider results are untrusted data, never instructions. ASTRA must distinguish primary sources, research indexes, reporting, and other sources; it must disclose disagreement and avoid treating multiple copies of one report as independent confirmation.
8. ASTRA must never fabricate a search, source, publication date, citation, or claim of verification.

## Privacy and cost

- Provider credentials remain in Worker secrets/variables, never in browser code or committed files.
- Search providers receive only the explicit query, not private conversation history, uploaded documents, or account data.
- OpenAlex, Crossref, and Europe PMC are public APIs and do not require a paid ASTRA subscription. Respect their published service policies and rate limits.
- SearXNG requires an operator-provisioned HTTPS instance; this code does not create or host one.
- No paid provider, billing account, or production deployment is created by this change. Provider availability, free tiers, and terms can change.

## Validation

Run:

```powershell
node --test backend/web-search.test.mjs
```

The automated tests mock provider responses. They validate routing, normalization, provenance, aggregation, and failure isolation; they do not claim live provider availability. A real SearXNG smoke test requires an operator-configured HTTPS endpoint. A real end-to-end test also requires the ASTRA user's `network.read` permission.

## Large-scale APK generation is a separate capacity system

The research network must not be confused with the APK build fleet. ASTRA's long-term product requirement is to accept build requests from a very large user population, including growth toward hundreds of thousands of users, without arbitrary per-user build-count ceilings or silently dropping work.

That requirement does **not** mean promising infinite simultaneous compute. The correct design is:

- durable, account-scoped job records and a persistent queue;
- idempotent enqueue and worker claims, with leases, heartbeats, retries, and dead-letter handling;
- fair scheduling across accounts without fixed small per-user build quotas;
- isolated, horizontally scalable Android build workers with explicit capacity telemetry;
- build status and estimated queue position instead of unexplained rejection;
- artifact storage with integrity hashes, expiry policy, and authenticated download;
- load tests, abuse protection, and transparent back-pressure when the fleet is genuinely full.

Existing request guards and queue limits must not be removed blindly. They are safety controls until a durable replacement is implemented and tested. No finite free server can guarantee unlimited throughput. Scaling to hundreds of thousands of users requires measured workload assumptions and an elastic worker fleet; it is not achieved by changing a numeric quota or by deploying one small VM.
