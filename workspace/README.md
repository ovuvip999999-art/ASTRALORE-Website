# ASTRA Live Workspace

A responsive workspace for organizing projects, tasks and notes alongside ASTRA.

## Included
- Overview dashboard, project management, task priorities/completion/due dates, and notes
- Cross-workspace search
- Local-first persistence and JSON backup export/import
- Optional explicit cloud save/load using the existing ASTRA Supabase account
- User-scoped PostgreSQL row-level security and optimistic concurrency checks
- No service-role key or new runtime package in the browser

## Run locally
Serve the repository root and open `/workspace/`:

```powershell
python -m http.server 5500
```

Run regression tests from the repository root:

```powershell
node --test workspace/workspace-core.test.js
node --check workspace/workspace-cloud-store.js
node --check workspace/workspace-cloud.js
```

## Local and cloud storage
Local changes are saved to this browser immediately. Cloud operations are explicit:
- **Save to cloud** creates or updates the signed-in user's private workspace.
- **Load cloud copy** asks before replacing non-empty local data.
- If the cloud version changed since it was last checked, saving is blocked until the latest version is loaded.
- JSON export/import remains available as a portable backup.

Cloud storage requires the signed-in ASTRA Supabase account and the migration `backend/migrations/20261210_astra_live_workspace.sql`. Apply the migration in the ASTRALORE Supabase SQL Editor, then confirm `public.astra_live_workspaces` is exposed in Supabase Dashboard > Integrations > Data API. Until the migration is applied, local workspace and JSON backup continue to work.

The table stores one workspace document per authenticated user. PostgreSQL RLS restricts reads and writes to `auth.uid() = user_id`; a database trigger checks ownership, collection shape/counts and the storage-size limit. The browser uses only the existing Supabase URL and publishable/anon key. Never add a service-role key to client code.

## Boundaries
This remains a draft preview module. It is not merged or deployed to production, and it does not yet add a link to ASTRA's main chat navigation. Browser rendering and authenticated cloud sync still require manual end-to-end testing after the database migration is applied.
