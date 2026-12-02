# ASTRA Tool Planner

## Purpose

The planner separates deciding which registered capability is needed from executing it. It is a bounded orchestration layer, not permission authority.

## Current implementation

- `backend/tool-planner.mjs` parses strict JSON plans, validates tool IDs against the live registry, caps plans at three steps, bounds each JSON input, and executes steps sequentially.
- The executor accepts permission grants only from trusted server-side caller code. A plan cannot provide or elevate its own permissions.
- Side-effecting tools are rejected from automatic plans. They require a separate explicit approval workflow tied to the exact action and arguments; that workflow is not implemented yet.
- A failed step stops the plan. Tool outputs remain data and must be treated as untrusted.
- The Worker currently uses a deterministic starter plan for existing web-search intent. Model-generated planning is deliberately not enabled yet: only one tool exists, and enabling it before adding more read-only tools would add model cost and unreliable JSON without useful orchestration benefit.

## Current limitations

- Only `web_search` is registered.
- No autonomous model planning, cross-tool reasoning, plugin UI, user-facing approval UI, or persisted per-user permission grants yet.
- No production deployment or merge is authorized by this work.

## Next stages

1. Add more reviewed read-only tools with strict schemas.
2. Add a model planner behind strict JSON parsing and registry validation when multiple useful tools exist.
3. Add server-side per-user grants and action-specific approval records.
4. Add the plugin management UI after the security model is exercised.
