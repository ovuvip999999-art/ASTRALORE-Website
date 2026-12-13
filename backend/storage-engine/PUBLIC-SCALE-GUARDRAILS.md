# ASTRA Public-Scale Guardrails

**Status:** Active development design; not a production readiness claim.

## Goal

Prepare ASTRA for multiple accounts and bursty public traffic without treating one laptop, one storage volume, or one AI worker as unlimited infrastructure.

## Implemented in this milestone

- Authenticated `GET /storage/usage` route through the ASTRA Worker.
- Storage Node usage query is HMAC-authenticated and owner-scoped.
- Account usage reports completed bytes, active upload reservations, file count, and pending upload count without exposing file names or other users' metadata.
- Account-facing usage responses expose only a coarse global capacity state (healthy, warning, critical, or full), never exact shared capacity figures. Exact global figures remain in the operator-only authenticated storage-node health path.
- Usage is derived from the same metadata ledger used to reserve and release capacity; deleting a file releases its reservation.
- Free accounts have a 1,000,000,000-byte total quota; Premium accounts have a 10,000,000,000-byte total quota.
- The existing 70,000,000-byte Free and 500,000,000-byte Premium limits remain per-file limits.
- Native metadata reservation checks each account's total atomically, including pending uploads, before accepting a new upload.
- Workspace displays a usage meter and cleanup alerts at 80%, 90%, and 100%; the account owner chooses which files to delete.

## Alert behavior

- Account usage warning at 80%, critical at 90%, and account uploads blocked at 100%.
- Shared infrastructure capacity remains a separate global admission limit.
- The current UI refreshes usage after sign-in, successful uploads, and when the user returns to the ASTRA tab.
- No automatic deletion of user files. Cleanup suggestions direct the account owner to Workspace to choose what to remove.
- Persisted/deduplicated cross-device notifications and a largest-files cleanup list remain follow-up work.

## Public AI traffic policy to implement next

- Authenticate and apply per-account request budgets before expensive model/provider work.
- Enforce global concurrency through the existing durable generation-job queue/capacity reservation system, not an in-memory counter in a stateless Worker.
- Return retry guidance when public capacity is busy; preserve reserved capacity for internal maintenance/owner operations where configured.
- Add abuse controls for anonymous signup, repeated failures, and unusually high request rates.
- Keep AI compute budgets, storage quotas, file-size limits, and database limits separate.

## Capacity safety

- Storage admission is based on reserved bytes, not only completed bytes, so concurrent uploads cannot oversubscribe the configured ceiling.
- If capacity is full, reject new uploads with a clear retry/cleanup message. Never remove existing user files automatically.
- Expansion requires an actual provisioned disk or storage provider. Software cannot manufacture physical capacity.
- Keep production disabled until a persistent host, backup/recovery, global quota configuration, and end-to-end tests are approved.

## Capacity caveat

The native development service currently defaults to an 800,000,000-byte shared reservation ceiling. This is independent of per-account quotas and can block uploads before an account reaches its 1 GB or 10 GB allowance. A production deployment must set the global ceiling from verified persistent capacity and reserve headroom for metadata, backups, and filesystem overhead.
