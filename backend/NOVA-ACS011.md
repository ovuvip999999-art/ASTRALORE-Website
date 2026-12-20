# NOVA ACS-011 integration in ASTRA preview

This change adds explicit NOVA commands to the normal authenticated ASTRA chat route.

## Commands
- `NOVA: sum_squares [1,2,3]`
- `NOVA: prime_count 10000`
- `NOVA: status`
- `NOVA: help`

NOVA commands pass through ASTRA's existing authentication and request-capacity checks. The original NOVA Python/SQLite/threading implementation and its benchmark results are not modified. Cloudflare Workers cannot directly import that Python controller, so `nova-acs011.js` is a JavaScript/D1 compatibility port of its direct/session/persistent selection policy, recurrence probes, admission checks, deterministic verification and diagnostics. ASTRA's generative AI responses are never cached.

The preview-only D1 binding is `NOVA_DB`; schema creation is lazy. Cheap work intentionally bypasses cache/history, medium-cost work uses isolate-local session reuse, and sufficiently expensive recurring work can use persistent D1 storage. Isolate-local session state may disappear when Cloudflare recycles an isolate.

## Preview deploy
From the backend directory, run `npx wrangler deploy --env preview`. Do not deploy the default production Worker for this change.

## Tests
Run `node --test backend/nova-acs011.test.mjs`. These validate command parsing only; live D1/Worker integration still requires a preview smoke test.
