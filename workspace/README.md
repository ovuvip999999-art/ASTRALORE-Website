# ASTRA Live Workspace

A responsive workspace for organizing projects, tasks and notes alongside ASTRA.

## Included
- Overview dashboard, project management, task priorities/completion/due dates, and notes
- Cross-workspace search
- Local-first persistence with JSON backup export/import
- Optional explicit cloud save/load using the existing ASTRA Supabase account
- Per-account cloud snapshot quota: **70 MB Free / 500 MB Premium**
- Chunked 5 MB object uploads, so a 70 MB Free snapshot does not depend on a single 70 MB object upload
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
- `free`: 70 MB per user's active workspace snapshot.
- `premium`: 500 MB per user's active workspace snapshot.

The browser never chooses its own tier. A database trigger checks the signed-in account's server-side plan when reserving and committing a snapshot. Snapshot bytes are split into 5 MB private Storage objects. This also works within Supabase Free's 50 MB per-object upload ceiling. Supabase's project-wide Storage quota still applies in addition to ASTRA's per-user quota.

The migration `astra_live_workspace_20261210` has been applied to the ASTRALORE Supabase project. It creates the private bucket, manifest/reservation tables, owner-only Storage policies, and database-side quota validation. Confirm the tables are exposed in Supabase Dashboard > Integrations > Data API if the REST API reports a schema-cache error.

Local edits remain on-device until the user explicitly selects **Save to cloud**. **Load cloud copy** asks before replacing non-empty local data. JSON export/import remains available as a portable backup. Stale cloud versions are rejected rather than silently overwritten.

## Boundaries
This remains a preview module and is not yet merged or deployed to production. The database migration is applied, but browser-level sign-in, large snapshot transfer, cloud save/load and cross-account isolation still require end-to-end testing.
