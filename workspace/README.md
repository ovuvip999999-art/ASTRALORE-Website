# ASTRA Live Workspace (isolated MVP)

A dependency-free workspace module for organizing projects, tasks and notes alongside ASTRA.

## Included
- Overview with project, open-task, completed-task and note counts
- Project creation, editing and deletion
- Task creation, editing, completion, priority, due date and project assignment
- Notes with project assignment and editing
- Cross-workspace search
- JSON backup export and validated import
- Responsive dark UI and keyboard/screen-reader-friendly native controls
- Core data normalization and Node.js regression tests

## Run locally
Serve the repository root with any static HTTP server, then open `/workspace/index.html`. For example:

```powershell
python -m http.server 5500
```

Open `http://localhost:5500/workspace/`.

Run core tests from the repository root:

```powershell
node --test workspace/workspace-core.test.js
```

## Storage and integration boundary
This isolated MVP stores data in browser `localStorage` under `astra.live-workspace.v1`. Data is device/browser-local; it does not yet sync across devices or authenticated accounts. Users can export/import a JSON backup.

The module deliberately does not modify ASTRA's existing chat, authentication, memory, Worker, Supabase schema, or navigation. Production integration should add an authenticated persistence adapter (prefer the existing Supabase user-scoped data layer), ownership/RLS policies, migration, and a deliberate navigation entry after the latest local project files have been reconciled.

## Security notes
- User-provided strings are HTML-escaped before rendering.
- Imports are parsed, shape-checked, size-limited, normalized, and require confirmation before replacing current browser data.
- No API keys, third-party runtime packages, or external service calls are required.
