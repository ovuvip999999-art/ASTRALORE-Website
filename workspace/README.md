# ASTRA Live Workspace

A responsive workspace for organizing projects, tasks and notes alongside ASTRA.

## Included
- Overview dashboard, project management, task priorities/completion/due dates, and notes
- Cross-workspace search
- Local-first persistence with JSON backup export/import
- Optional explicit cloud save/load using the existing ASTRA Supabase account
- Per-account cloud snapshot quota: **70 MiB Free / 500 MiB Premium**
- Chunked 5 MiB object uploads, so a 70 MiB Free snapshot does not depend on a single 70 MiB object upload
- PostgreSQL RLS, subscription-aware database enforcement and optimistic concurrency checks
- No service-role key or new runtime package in the browser

## Run locally
Serve the repository root and open `/workspace/`:

```powershell
python -m http.server 5500
```

Run regression tests from the repository root:

```powershell
node --test workspace/workspace-core.test.js workspace/workspace-cloud-store.test.js
node --check workspace/workspace-cloud-store.js
node --check workspace/workspace-cloud.js
```

## Cloud storage and quotas
Cloud storage uses the existing `astra_user_plans` table as the authoritative entitlement source:
- `free`: 70 MiB per user's active workspace snapshot.
- `premium`: 500 MiB per user's active workspace snapshot.

The browser never chooses its own tier. A database trigger checks the signed-in account's server-side plan when reserving and committing a snapshot. Snapshot bytes are split into 5 MiB private Storage objects. This also works within Supabase Free's 50 MB per-object upload ceiling. Supabase's project-wide Storage quota still applies in addition to ASTRA's per-user quota.

Apply `backend/migrations/20261210_astra_live_workspace.sql` in the ASTRALORE Supabase SQL Editor before enabling cloud sync. The migration creates the private bucket, manifest/reservation tables, owner-only Storage policies, and database-side quota validation. Confirm the tables are exposed in Supabase Dashboard > Integrations > Data API.

Local edits remain on-device until the user explicitly selects **Save to cloud**. **Load cloud copy** asks before replacing non-empty local data. JSON export/import remains available as a portable backup. Stale cloud versions are rejected rather than silently overwritten.

## Boundaries
This remains a draft preview module. It is not merged or deployed to production. Browser-level sign-in, large snapshot transfer, cloud save/load and cross-account isolation still require end-to-end testing after the migration is applied.
