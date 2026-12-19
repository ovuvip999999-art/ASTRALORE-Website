# ASTRA durable APK build queue

## What this change does

Approved Android project source is still committed to a dedicated ASTRA feature branch. Instead of dispatching GitHub Actions inside the user's HTTP request, ASTRA now records a durable row in `astra_apk_build_jobs` and returns a queued job ID. A Cloudflare Cron Trigger on the isolated preview Worker claims queued jobs and dispatches the fixed Android workflow.

The queue provides:

- durable acceptance before dispatch;
- per-account idempotency tied to the signed approval nonce and exact source commit;
- atomic dispatcher leases, so concurrent cron invocations do not claim the same row;
- recovery of an accepted GitHub dispatch if the dispatch acknowledgement was lost;
- bounded exponential retry for transient dispatch errors;
- round-robin-style ordering by each account's most recent dispatch, so one account's backlog does not always go first;
- authenticated owner-scoped status lookup and durable terminal status updates;
- the same queue path for first builds and ASTRA repair rebuilds.

There is no fixed per-user build-count ceiling or fixed global queue-row cap in this queue. This is not an unlimited-compute promise: execution throughput remains limited by the configured runner provider.

## Required preview setup

1. Review and apply `backend/migrations/20261219_astra_durable_apk_build_queue.sql` to the **development/preview Supabase project only**.
2. Confirm the preview Worker has `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and the server-only `SUPABASE_SERVICE_ROLE_KEY` secret.
3. Deploy the development branch to the isolated preview Worker to activate its one-minute Cron Trigger.
4. Keep production secrets, production Worker and production database untouched until a separate production approval and migration review.

The queue fails closed if private storage configuration is absent. No migration is applied automatically by this code change.

## Current execution adapter and scale boundary

The first dispatcher adapter uses the existing fixed `astra-android-build.yml` GitHub Actions workflow. GitHub Actions is a convenient isolated build runner for development and early validation, but GitHub-hosted runner concurrency, API limits, artifact retention, and plan limits mean this adapter is **not** a proven production fleet for hundreds of thousands of users.

A production-scale deployment still needs a separately provisioned horizontal Android build-worker fleet (or an equivalent runner provider), autoscaling based on queue age/depth and measured build time, artifact storage independent of short-lived CI artifacts, and real load tests. The durable queue is the admission/scheduling foundation; it does not create compute capacity by itself.

## Validation

Run:

```powershell
node --test backend/apk-build-queue.test.mjs backend/github-build-runner.test.mjs
```

CI should also run the Worker syntax and existing universal-creation tests. Mocked tests verify queue client contracts; they do not prove live Supabase migration application, GitHub runner capacity, or APK throughput.
