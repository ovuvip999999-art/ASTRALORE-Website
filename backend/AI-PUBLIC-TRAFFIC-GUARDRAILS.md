# ASTRA public AI traffic guardrails

## Request budgets

The authenticated AI Worker calls the Postgres RPC `astra_consume_ai_request_capacity`
before processing AI and queue API actions. The SQL function uses atomic upserts in a
private counter table and derives the account from `auth.uid()`; callers cannot choose
another account ID.

Initial fixed-window budgets:
- 20 requests per account per minute.
- 400 requests per account per UTC day.
- 300 requests globally per minute.

Exceeded budgets return HTTP 429 with a bounded retry interval. The Worker fails closed
with HTTP 503 if the durable limiter is missing, unavailable, or returns an invalid result.
This prevents an unmetered fallback during a database outage.

## Scope and limitations

These are request-rate budgets, not a hard concurrent-inference semaphore. They reduce
abusive bursts and protect the shared AI endpoint, but do not guarantee a maximum number
of simultaneously running model calls. A true global concurrency cap requires a durable
lease/semaphore service or managed queue with lifecycle-safe release and expiry. It must
be provisioned and tested before public launch.

The migration must be applied to the Supabase project before AI requests will pass this
new gate. No Supabase migration is applied by this pull request, and no production
deployment or paid resource is created.

## Validation

Run `node --test backend/ai-request-guard.test.mjs` and the existing Worker tests.
