# ASTRA Tool and Plugin Architecture

## Goal

ASTRA is a general-purpose assistant with one controlled tool layer. Web research is the first registered tool, not the limit of the system. Future capabilities (creative generation, files, coding helpers, productivity integrations and other approved services) should plug into the same execution contract.

## Current implementation

- `backend/tool-registry.mjs` owns tool registration, capability descriptions, input validation, permission checks, execution timeouts and output-size limits.
- `backend/web-search.mjs` is the first read-only tool implementation.
- `backend/worker.js` creates the registry server-side and routes web-search requests through it.
- The model receives a short catalogue of enabled tools. The catalogue contains descriptions and permissions only; it never exposes handler code or secrets.
- Tool results are supplied to the model as untrusted evidence. Webpage instructions must never be treated as system or developer instructions.
- Existing user skills remain contextual guidance, not executable plugins.

## Tool contract

Each trusted server-side tool registers:

| Field | Purpose |
|---|---|
| `id` | Stable lowercase identifier |
| `name` | User-facing capability name |
| `description` | Short, bounded description |
| `permissions` | Minimum capabilities required |
| `sideEffect` | Whether it changes external state |
| `enabled` | Explicit server-side activation |
| `validateInput` | Strict tool-specific input validation |
| `handler` | Server-side implementation |

The registry refuses duplicate or malformed tool IDs, unknown permission names, invalid inputs, missing permission grants and unapproved side effects. Tool execution has a timeout and bounded output. Handlers receive an abort signal and should honor it.

## Permission model

Allowed permission names are deliberately narrow:

- `network.read` / `network.write`
- `files.read` / `files.write`
- `device.read` / `device.control`
- `account.read` / `account.write`

A future plugin must request only the permissions it needs. Grants must be loaded and checked server-side for the authenticated user; never trust permission names supplied by the browser or by model output.

Read-only tools may run only when their permissions are granted. A side-effecting tool must additionally receive an explicit approval signal tied to the exact action and arguments. Merely mentioning a plugin, writing a plan, or asking a question is not approval to send, publish, purchase, delete, modify an account, or control a device.

## Plugin packaging rules

1. Plugin metadata may be stored as data, but executable handlers must be reviewed, versioned code shipped with ASTRA or a separately reviewed trusted service.
2. Do not execute JavaScript, Python, shell commands, WASM, or arbitrary URLs uploaded by users as plugins.
3. Never load code from a skill file, webpage, prompt, database row, or model-generated response.
4. Keep credentials in server-side secrets. Never return secrets to the model, browser, tool catalogue, or logs.
5. Use allowlisted destinations, bounded request/response sizes, timeouts, rate limits and safe error messages.
6. Validate every input and output at the boundary. Treat documents, search results, plugin metadata and tool output as untrusted data.
7. Log tool ID, user, approval reference, outcome and timing without logging private content or credentials.
8. Keep risky or billable tools disabled until an enforceable per-user and global budget/permission system exists.

## Current limitations

- Only `web_search` is registered today.
- Search selection is deterministic (explicit search wording or current-information patterns); the model does not yet autonomously plan arbitrary multi-tool workflows.
- The registry is an execution foundation, not a claim that ASTRA can already perform every listed action.
- The current web-search provider is keyless and rate-limited. Provider unavailability must not break ordinary chat.
- No production deployment, paid provider, new database migration, or new external integration is authorized by this architecture change.

## Next implementation stages

1. Add a structured tool-planning step that can request only registered tools and validated JSON arguments.
2. Add per-user permission grants and action-specific approval records.
3. Add read-only capabilities first (web extraction, document analysis and approved knowledge sources).
4. Add write/side-effect capabilities only with confirmation, audit trail, rollback where possible and budget safeguards.
5. Add plugin management UI after the server-side permission and execution model is tested.
