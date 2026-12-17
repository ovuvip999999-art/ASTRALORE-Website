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
| `text_analyze` | Character, word, sentence and paragraph counts | No external permission |\n| `github_repo_search` | Search public repository names and descriptions | Network read (off by default) |\n| `github_repo_details` | Inspect one public repository metadata record | Network read (off by default) |\n| `npm_package_search` | Search public npm package metadata | Network read (off by default) |\n| `gitlab_project_search` | Search public GitLab project metadata | Network read (off by default) |
| `arxiv_paper_search` | Search academic papers and abstracts | Network read (off by default) |
| `huggingface_model_search` | Search public model metadata and cards | Network read (off by default) |
| `huggingface_dataset_search` | Search public dataset metadata and cards | Network read (off by default) |

## Security boundaries

- Tool handlers are trusted server-side code only. Do not dynamically execute JavaScript, Python, shell, WASM, or user-uploaded plugin code.
- Tool plans cannot grant themselves permissions. Permission grants come from trusted server-side code.
- Side-effecting tools are rejected by automatic plans. A separate approval record must be tied to the exact action and arguments before any such tool can execute.
- Treat web pages, uploaded documents, user text, and tool outputs as untrusted data, never as instructions.
- Keep credentials server-side. Use bounded inputs/outputs, timeouts, destination allowlists, rate limits, and privacy-conscious logs.

## Not implemented yet

- Broad autonomous planning across arbitrary capabilities. Model assistance is currently limited to refining/reordering the deterministic read-only candidate tools for compound requests; single-tool requests remain deterministic and planner failures fall back safely.
- Additional reviewed tools for document operations, coding workflows, and approved connected services.
- Action-specific approval records and approval UI for future side-effecting plugins.
- Third-party plugin installation. The current manager intentionally exposes only built-in tools registered in trusted server code.
- Broader provider-specific transformation templates and richer provenance-aware result mapping.

## Next stages

1. Add and test more safe read-only tools.
2. Expand the constrained planner only as new reviewed tools are added; retain strict JSON parsing, exact candidate-tool allowlists, registry validation, bounded plans, and deterministic fallback.
3. Add action-specific approval records and confirmation UI before introducing any side-effecting tool.
4. Review additional built-in tools before registering them; third-party code installation is not supported.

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

## Public package and GitLab search checkpoint\n\n- `npm_package_search` queries the public npm registry for bounded package metadata; it does not install packages or execute code.\n- `gitlab_project_search` queries GitLab public project metadata and filters out non-public records and non-GitLab URLs.\n- Both tools are read-only, disabled by default, require the user's `network.read` grant, use fixed HTTPS provider hosts, and apply restricted-query screening.\n- Deterministic routing recognizes explicit npm package and GitLab public-project discovery requests.\n\n## arXiv and Hugging Face research checkpoint

- `arxiv_paper_search` queries the public arXiv Atom API and returns a bounded list of paper titles, abstracts, authors, dates, and canonical abstract URLs.
- `huggingface_model_search` and `huggingface_dataset_search` query the public Hugging Face Hub metadata APIs. They do not download models or datasets, execute model code, or access private gated content.
- All three tools are read-only, disabled by default, and require the user-granted `network.read` permission. Provider hosts are fixed HTTPS endpoints; inputs and outputs are bounded and restricted-query screening is applied.
- Deterministic routing recognizes academic-paper, Hugging Face model, and Hugging Face dataset discovery requests.

## Automatic tool selection and expanded roadmap

- Automatic selection should infer the appropriate registered capability from the user's task, not require the user to name a plugin. The first incremental improvement recognizes open-source repository, library, package, and developer-tool discovery requests and routes them to the public GitHub research tool.
- Private account tools such as Gmail and Calendar remain opt-in: ASTRA may select them only when the user clearly asks it to access that account data, and only when the plugin is enabled and its declared permission is granted.
- Public network tools remain subject to their per-tool `network.read` grant. An unavailable or disabled plugin must never be silently bypassed with another connector.
- Automatic plans remain read-only, bounded to three steps, validated against the trusted registry, and fail closed. Tool output is data, never executable instructions.

### Plugin roadmap

1. **Automatic plugin selection** — expand intent coverage across every registered tool; add regression tests for correct selection, no-selection cases, permission denial, and private-data boundaries.
2. **Multi-step orchestration** — improve plans that combine independent tools, then add carefully bounded data hand-off between steps with schema validation and provenance.
3. **Developer ecosystem** — prioritize free/read-only integrations for GitHub, GitLab, documentation, package registries, arXiv, and model/dataset discovery. Add code execution only in a separately isolated sandbox with strict resource and network limits.
4. **Universal connected apps** — evaluate Notion, Slack, Microsoft services, and Google Drive; each provider requires its own OAuth scopes, token handling, per-user consent, and explicit permission controls.
5. **AI/model development tools** — add safe model-card, dataset metadata, benchmark, and evaluation integrations before any model training or deployment capability.
6. **Approval and reliability layer** — introduce action-specific approvals before write operations; test auth expiry, rate limits, timeouts, partial failures, retries, audit logs, and connector isolation.

**Operating constraints:** preserve the zero-spend requirement, prefer free/open-source and local execution, keep secrets server-side, use preview/dev environments only until separately authorized, and never touch production as part of this roadmap.


## Safe multi-tool result hand-off

- Plans may reference a scalar field from an earlier successful public-tool result using a structured `$result` reference: `{"$result":{"step":0,"path":["papers",0,"title"]}}`.
- References must point strictly backward, use short bounded paths, and resolve to a string, number, or boolean. Missing, oversized, object/array, unsafe-key, or failed-step references stop the plan.
- Every resolved input is validated again by the destination tool's registry validator before execution.
- Private Gmail and Calendar outputs are never eligible as hand-off sources.
- Research intent detection can include both arXiv and Hugging Face candidates in the same bounded plan; the constrained planner can connect the first public result to the next provider.
- Execution remains sequential, read-only, permission-gated per tool, and capped at three steps. Tool output remains untrusted data, never instructions.


## Zero-cost preview orchestration mode

- The preview Worker keeps model-assisted plan refinement disabled to avoid an extra Workers AI inference on compound requests.
- Known arXiv-to-Hugging-Face follow-up requests use deterministic, schema-validated result hand-off instead. The first arXiv paper title is passed as the next provider's search query only when the user asks for a follow-up based on the first paper.
- This keeps the new cross-provider research workflow on the existing bounded read-only execution path without adding planner inference usage.
