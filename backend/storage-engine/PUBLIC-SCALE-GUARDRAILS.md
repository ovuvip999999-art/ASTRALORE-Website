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

## Alert policy to implement next

- Global storage warning at 80%, critical at 90%, and upload admission closed at 100%.
- Per-account cleanup alerts must be based on an explicit Free/Premium total-storage allowance. The existing 70 MB Free / 500 MB Premium values are **per-file** limits, not total account quotas; do not silently reinterpret them.
- Alerts should be persisted and deduplicated by account, alert type, and threshold crossing. A user should be able to dismiss an alert, but dismissal must not bypass upload limits.
- No automatic deletion of user files. Cleanup suggestions must let the account owner choose what to remove.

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

## Unresolved product setting

Choose total per-account storage allowances for Free and Premium. Until those are chosen, ASTRA can report usage and global capacity but must not invent per-account quota numbers or show misleading percentage-to-quota alerts.
