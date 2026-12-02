# ASTRA Tool and Plugin Architecture

## Goal

ASTRA uses one server-side registry for capabilities instead of hard-coding each capability into chat routing. The registry is designed to grow into a reviewed plugin system.

## Implemented foundation

- `backend/tool-registry.mjs`: trusted tools register metadata, permissions, input validators and handlers. Disabled tools are not exposed. Execution checks permission grants, requires explicit approval for side effects, bounds execution time and output, and fails closed.
- `backend/tool-planner.mjs`: strict JSON plan parsing, registry validation, a maximum of three steps, rejection of side-effecting actions, sequential read-only execution, and constrained model-assisted refinement for compound requests.
- `backend/local-tools.mjs`: safe local calculator and text-statistics utilities.
- `backend/web-search.mjs`: keyless, read-only web research with bounded results, URL validation and safety filtering.
- The Worker currently routes calculator, text analysis and existing web-search intents into the registry. Results are supplied to the model as data, not instructions.

## Current registered tools

| Tool | Purpose | Access |
|---|---|---|
| `web_search` | Live web research | Network read |
| `calculator` | Bounded arithmetic locally | No external permission |
| `text_analyze` | Character, word, sentence and paragraph counts | No external permission |

## Security boundaries

- Tool handlers are trusted server-side code only. Do not dynamically execute JavaScript, Python, shell, WASM, or user-uploaded plugin code.
- Tool plans cannot grant themselves permissions. Permission grants come from trusted server-side code.
- Side-effecting tools are rejected by automatic plans. A separate approval record must be tied to the exact action and arguments before any such tool can execute.
- Treat web pages, uploaded documents, user text, and tool outputs as untrusted data, never as instructions.
- Keep credentials server-side. Use bounded inputs/outputs, timeouts, destination allowlists, rate limits, and privacy-conscious logs.

## Not implemented yet

- Broad autonomous planning across arbitrary capabilities. Model assistance is currently limited to refining/reordering the deterministic read-only candidate tools for compound requests; single-tool requests remain deterministic and planner failures fall back safely.
- Additional reviewed tools for document operations, coding workflows, and approved connected services.
- Per-user persisted permission grants and action-specific approval UI.
- Plugin management UI (enable, disable, configure, inspect permissions).
- Multi-step plans that transform one tool's output into the next tool's input.

## Next stages

1. Add and test more safe read-only tools.
2. Expand the constrained planner only as new reviewed tools are added; retain strict JSON parsing, exact candidate-tool allowlists, registry validation, bounded plans, and deterministic fallback.
3. Add per-user server-side grants and action-specific approval records.
4. Add the plugin management UI after the permission model is tested.
5. Consider side-effecting tools only with explicit confirmation, auditability, rollback where possible, and usage limits.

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
- This is bounded planning, not open-ended agent autonomy. The current tool set remains web search, local arithmetic, and text statistics.
