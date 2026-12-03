# ASTRA Tool and Plugin Architecture

## Goal

ASTRA uses one server-side registry for capabilities instead of hard-coding each capability into chat routing. The registry is designed to grow into a reviewed plugin system.

## Implemented foundation

- `backend/tool-registry.mjs`: trusted tools register metadata, permissions, input validators and handlers. Runtime enable/disable controls are available only to the server-side registry. Execution checks per-tool permission grants, requires explicit approval for side effects, bounds execution time and output, and fails closed.
- `backend/plugin-management.mjs`: validates per-account preferences against the trusted registry, applies enablement and permission grants, and fails closed for permissioned tools when preference storage is unavailable.
- `backend/migrations/20261203_astra_user_plugins.sql`: creates the per-user plugin preference table with Supabase Row Level Security; users can only read and modify their own settings.
- `backend/tool-planner.mjs`: strict JSON plan parsing, registry validation, a maximum of three steps, rejection of side-effecting actions, sequential read-only execution, and constrained model-assisted refinement for compound requests.
- `backend/local-tools.mjs`: safe local calculator and text-statistics utilities.
- `backend/github-public.mjs`: read-only public GitHub repository search and metadata inspection; no OAuth, private repository access, cloning, or code execution.
- `backend/web-search.mjs`: read-only web research using optional Google Search Grounding plus Tavily keyless fallback, bounded source aggregation, URL validation, domain diversity and safety filtering.
- The Worker currently routes calculator, text analysis and existing web-search intents into the registry. Results are supplied to the model as data, not instructions.

## Current registered tools

| Tool | Purpose | Access |
|---|---|---|
| `web_search` | Live web research | Network read |
| `calculator` | Bounded arithmetic locally | No external permission |
| `text_analyze` | Character, word, sentence and paragraph counts | No external permission |\n| `github_repo_search` | Search public repository names and descriptions | Network read (off by default) |\n| `github_repo_details` | Inspect one public repository metadata record | Network read (off by default) |

## Security boundaries

- Tool handlers are trusted server-side code only. Do not dynamically execute JavaScript, Python, shell, WASM, or user-uploaded plugin code.
- Tool plans cannot grant themselves permissions. Permission grants come from trusted server-side code.
- Side-effecting tools are rejected by automatic plans. A separate approval record must be tied to the exact action and arguments before any such tool can execute.
- Treat web pages, uploaded documents, user text, and tool outputs as untrusted data, never as instructions.
- Keep credentials server-side. Use bounded inputs/outputs, timeouts, destination allowlists, rate limits, and privacy-conscious logs.

## Not implemented yet

- Broad autonomous planning across arbitrary capabilities. Model assistance is currently limited to refining/reordering the deterministic read-only candidate tools for compound requests; single-tool requests remain deterministic and planner failures fall back safely.
- Additional reviewed tools for document operations, coding workflows, and approved connected services.
- Third-party plugin installation. The current manager intentionally exposes only built-in tools registered in trusted server code.

## Next stages

1. Register reviewed side-effect tools only after provider scopes, validators, idempotency, and user-facing summaries are defined.
2. Review additional built-in tools before registering them; third-party code installation is not supported.
3. Build the guided model-project workspace without arbitrary code execution or untrusted model hosting.

No production deployment or merge is authorized by this architecture work.


## Compound intent routing checkpoint

- The deterministic planner now decomposes simple compound read-only requests, such as a calculation followed by a web search or text statistics followed by a search.
- Search arguments are narrowed to the explicit search clause when one is present; local calculation/text inputs are bounded and validated before execution.
- The planner remains deterministic and low-cost. Model-generated autonomous planning is intentionally not enabled yet; it would add another Workers AI inference to selected requests and must remain constrained to registry-approved tools with deterministic fallback.

## Model-assisted planner behavior

- A second Workers AI inference is used only when deterministic intent detection identifies at least two read-only tool steps. Single-tool and ordinary chat requests do not pay this extra inference cost.
- The model receives only the user's bounded request and the already-detected candidate tools. It must use each candidate exactly once and may only refine inputs or reorder them.
- The model cannot add tools, permissions, or side-effecting operations. Strict JSON parsing, exact candidate-set checks, and each registered tool's input validator run before execution.
- Malformed output, missing/extra tools, model errors, or unavailable inference fall back to the deterministic plan.
- This is bounded planning, not open-ended agent autonomy. The current tool set includes web search, local arithmetic, text statistics, explicit Gmail/Calendar read tools, and optional public GitHub repository research.

## Per-user plugin management checkpoint

- The authenticated `GET /plugins` endpoint returns the trusted built-in catalog and the signed-in user's enabled state and permission grants.
- The authenticated `POST /plugins` endpoint updates one registered tool preference. Unknown tool IDs, malformed settings, and permissions not declared by that tool are rejected.
- `astra_user_plugins` stores `user_id`, `tool_id`, `enabled`, and `granted_permissions`. Supabase RLS restricts reads and writes to `auth.uid() = user_id`; the Worker uses the user's bearer token and the publishable/anon key, never a service-role key.
- The ASTRA sidebar now includes a Plugins panel where users can enable/disable built-in tools and grant/revoke each tool's declared permissions.
- External, account, and device plugins are opt-in for every account: a missing preference is not consent. Fresh accounts receive only local tools until they explicitly enable a plugin and grant its declared permissions.
- Chat execution now uses per-tool grants rather than a global hard-coded network permission. If preference storage is unavailable, tools requiring external permissions are disabled for that request; local-only tools remain available.
- The registry remains trusted server-side code. This is not an arbitrary plugin marketplace or remote code loader.
- Database setup is delivered as a migration at `backend/migrations/20261203_astra_user_plugins.sql`; it must be applied to the Supabase project before the API can persist settings.


## Public GitHub research plugin checkpoint

- `github_repo_search` searches public repository names/descriptions through the unauthenticated GitHub REST API and returns a bounded metadata-only shortlist.
- `github_repo_details` reads an explicitly named public repository's metadata.
- Both plugins are disabled by default and require the user's explicit `network.read` grant in the Plugins panel.
- No GitHub OAuth credentials, repository write permissions, private repository access, code downloads, cloning, or code execution are used.
- Results are projected to an allowlist and treated as untrusted reference data. Rate limits and unavailable responses are reported honestly.
- This is a read-only public research plugin, not a GitHub account connection or general code-hosting agent.

## Validated read-only result chaining checkpoint

- Tool plans can now pass a scalar field from an earlier successful tool result into a later tool input using a strict whole-value reference: `{"$from":{"step":0,"path":"repositories.0.owner"}}`.
- References must point backward, match the source tool's exact `chainablePaths` allowlist, resolve to a short string or finite number, and originate from a tool explicitly marked `chainableOutput`. The receiving tool must explicitly opt in with `acceptsChainedInput`.
- Every resolved value is passed through the receiving tool's normal input validator again immediately before execution. A failed prior step, missing field, unsafe path, invalid value, disabled tool, or missing permission stops the chain.
- Only public GitHub repository search is marked chainable, and only public GitHub repository details accepts chained input. Gmail, Calendar, web-page results, and arbitrary provider text cannot be chained.
- Explicit requests such as "Search GitHub repositories about astronomy education and inspect the top result" now run a two-step search → metadata inspection workflow. The search result contributes only its allowlisted owner and repository-name fields.
- Plans remain capped at three steps, read-only, permission-scoped, and bounded by existing per-tool time/output limits. No arbitrary code, recursive agent loop, private-data forwarding, repository source download, or side effect is introduced.
- The dedicated test suite covers successful chaining, private-source rejection, destination opt-in, forward/prototype/malformed references, failed predecessor handling, and deterministic intent routing.

## Action-specific approval checkpoint

- `backend/action-approvals.mjs` canonicalizes the exact tool ID and normalized input, hashes them with SHA-256, creates a five-minute approval draft, verifies a consumed approval against the same user/tool/input, and exposes only safe card fields to the browser.
- The tool registry no longer accepts a generic `approved: true` flag. Side-effect execution requires a consumed approval object whose tool ID and action hash exactly match the validated input, plus the tool's normal permission grants.
- Side-effect tools must provide a trusted `approvalSummary(input)` function. The summary is rendered with DOM `textContent`; the browser never receives the private action payload or hash.
- Authenticated Worker routes support creating a pending request, listing the user's unexpired requests, confirming, and cancelling. Confirmation claims the pending row with one conditional database update before execution, preventing concurrent double execution.
- The Supabase migration adds owner-only RLS, immutable action details, a short expiry bound, a single pending-to-consumed/cancelled transition, and explicit authenticated grants. Anonymous access is revoked.
- ASTRA's Plugins dialog now includes a pending-approval panel. Confirm requires a second browser confirmation showing the exact trusted summary; cancel is available without executing anything.
- No side-effect tool is currently registered. Therefore the panel will remain empty until a reviewed provider action is added; this milestone establishes the guardrail before that happens, not a claim that email/calendar writes are live.
- Apply `backend/migrations/20261203_astra_action_approvals.sql` to the ASTRALORE Supabase project before enabling a side-effect tool. This repository change does not apply the migration or deploy the Worker.
- Do not add a side-effect tool unless its plugin defaults disabled, its permissions are minimal, its input is normalized before approval creation, and its action is executed only through the approval claim path.
