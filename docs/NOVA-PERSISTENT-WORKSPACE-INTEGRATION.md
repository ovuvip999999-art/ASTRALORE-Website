# Nova persistent workspace integration

This module binds Nova's orchestration core to application-owned persistence and a trusted execution service.

## Adapter contract

The integration requires injected services; it does not create tables, apply migrations, or assume a particular Supabase schema.

- `store.readWorkspace({ ownerId, workspaceId, signal })` returns an owner-scoped record: `{ ownerId, workspaceId, revision, files }`.
- `store.writeWorkspace({ ownerId, workspaceId, expectedRevision, files, signal })` must atomically compare the revision and return `{ ok: true, revision }`, or `{ ok: false }` on conflict.
- `store.createCheckpoint({ ownerId, workspaceId, expectedRevision, signal })` returns `{ checkpointId }`.
- `store.restoreCheckpoint({ ownerId, workspaceId, checkpointId, signal })` returns true only after a confirmed restore.
- `runner.runChecks({ ownerId, workspaceId, checks, signal })` executes fixed, trusted commands and returns one result for each requested check.
- `planTask`, `proposePatch`, and `diagnoseFailures` are model adapters. Their outputs remain subject to Nova's existing schema and path validation.

The authenticated owner ID comes only from trusted request context. It is never accepted from model output. Every persistence operation is owner-scoped. Workspace writes use revision compare-and-swap to avoid overwriting concurrent user edits. Checkpoint restore verifies owner and workspace identity.

## Safety and scope

- Model output cannot provide commands, runner configuration, credentials, or deployment authority.
- Only the fixed check names `typecheck`, `lint`, `test`, `build`, and `security` may reach the trusted runner.
- The runner must map those names to server-defined commands; do not pass model-generated command strings to a shell.
- Persisted manifests are revalidated for path traversal, hidden/protected paths, duplicate paths, file size, and total size.
- No GitHub push/commit/merge/deploy is performed.
- No Supabase schema or data is changed by this module.
- No production route is enabled. Application wiring must use the actual existing authenticated workspace store and isolated runner, then pass integration and preview tests before activation.

This is an adapter integration layer, not a claim that Nova is already live in the user interface or that the production execution service is provisioned.
