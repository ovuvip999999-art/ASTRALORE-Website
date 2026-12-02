# ASTRA Website Studio — Multi-project cloud workspace

## What this milestone adds
- Multiple independent local projects in IndexedDB. Creating a new project preserves existing local projects.
- A project picker for projects stored on this device and projects stored in the user's Supabase account.
- Manual Cloud Save, cloud project open, and cloud project delete.
- Cloud reads/writes use the signed-in Supabase browser session and publishable key. PostgreSQL RLS enforces ownership; the browser never receives a service-role key.
- The database trigger independently validates manifest shape, entry file, file count, path safety, extensions, duplicate paths, per-file size, and total file size.
- Static checks inspect the HTML entry and local CSS/JS references without executing generated code.

## Enable cloud projects
Cloud storage remains unavailable until the migration is applied to the ASTRALORE Supabase project.

1. Open the ASTRALORE Supabase SQL Editor.
2. Apply the complete SQL from `backend/migrations/20261203_astra_website_projects.sql`.
3. In Supabase Dashboard > Integrations > Data API, confirm `public.astra_website_projects` is exposed. New tables may not be exposed automatically.
4. Open Website Studio on the same site/browser profile used for ASTRA sign-in.
5. Sign in to ASTRA, create a project, and press **Save to cloud**.
6. Reload Website Studio and choose the project from the **Cloud** group. Verify another signed-in account cannot see it.

The migration explicitly grants only authenticated CRUD and applies separate owner-scoped SELECT, INSERT, UPDATE, and DELETE RLS policies. A trigger checks that the row owner matches `auth.uid()` and validates project content again inside Postgres.

## Local project behavior
- Local projects autosave to IndexedDB and remain available in the same browser profile.
- The previous single-project IndexedDB record is restored and migrated into the multi-project format.
- Cloud projects opened in the editor are cached as local projects.
- Cloud Save is explicit; ordinary typing does not send every keystroke to the cloud.
- Delete is an explicit action with confirmation.

## Static diagnostics and execution boundary
The **Run static checks** action validates the project manifest, checks local script and stylesheet references, and flags constructs that deserve manual review. It does not run JavaScript, compile packages, install dependencies, execute shell commands, or claim to be a full security audit.

The existing preview still runs inside its restrictive sandboxed iframe. It is not a complete isolation boundary against browser vulnerabilities. Arbitrary model-generated build/test commands are not run in the Cloudflare Worker. A true build runner needs a separate disposable, resource-limited environment with network and filesystem controls; that runtime is not provisioned by this change.

## Verification checklist
- Apply migration to a non-production/test database first where possible.
- Run Supabase security issues/advisors and verify RLS on the new table.
- Confirm authenticated user A can create/list/update/delete their own projects.
- Confirm authenticated user B cannot select, update, or delete user A's project.
- Confirm anon requests cannot read or write projects.
- In Website Studio, create two local projects, refresh, and open each.
- Save one project to cloud, refresh, reopen it, and verify its files.
- Run static checks and preview; confirm diagnostics never execute project code.

No migration was applied to the hosted database, no Worker was deployed, and no production branch was changed as part of this PR.
