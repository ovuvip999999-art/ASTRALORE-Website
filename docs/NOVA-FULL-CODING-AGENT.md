# Nova — Full-Fledged Coding Agent Product Contract

**Product direction:** Nova is a software-engineering agent, not a general-purpose chatbot with code-generation bolted on.

ASTRA is being rebuilt as an agent-first software engineering platform, with Nova as its sole inference engine and primary coding agent. Preserve existing authentication, memory, web research, voice, plugins, connected apps, storage, approvals and execution capabilities as agent tools/services. The product UI should center on projects, repositories, plans, files, tasks, approvals, progress, tests and deliverables rather than a conventional chatbot.

## Product promise

A user should be able to give Nova a software goal or an existing repository and ask it to take the task from understanding through verified implementation. Nova should work like an engineering agent:

1. Understand the task, repository, language, framework, constraints, and acceptance criteria.
2. Inspect the relevant project files and map dependencies and architecture.
3. Produce an implementation plan with explicit verification checks.
4. Edit and create multiple files in a persistent, isolated project workspace.
5. Run approved type checks, linters, tests, builds, and security checks through trusted runners.
6. Read actual diagnostics, identify root causes, and make bounded repair attempts.
7. Show diffs, test evidence, and remaining risks.
8. Deliver the working project or verified artifact. Offer Git commit, push, PR, release, or deployment only through separate explicit approvals.

A generated code snippet is not a completed coding task. A task is verified only when the required checks have actually run and passed.

## Dedicated coding-agent capabilities

- **Repository understanding:** file tree, manifests, dependency graph, symbol/reference search, relevant-file retrieval, and bounded context assembly.
- **Planning:** task decomposition, change impact, acceptance criteria, test strategy, and explicit uncertainty.
- **Multi-file editing:** create, update, and delete files with safe path validation, checkpoints, diffs, and rollback.
- **Engineering tools:** terminal/build/test operations through a trusted command catalog, not model-generated shell strings.
- **Debugging:** parse compiler/test/runtime diagnostics, trace failures to source, propose a fix, rerun the relevant checks.
- **Iteration:** bounded plan-edit-verify-repair loops with cancellation, resource limits, and honest stop conditions.
- **Project memory:** persist project-specific architecture notes, decisions, and task history with tenant isolation and user control.
- **Git workflow:** inspect branches and diffs; commits, pushes, PR creation, merges, releases, and deployments require distinct approval gates.
- **Artifact delivery:** package outputs, verify checksums and metadata, and provide a working artifact link.
- **Language/platform adapters:** add language toolchains only when an isolated runner and end-to-end tests exist. Do not advertise a language as supported merely because the model can write it.

## Existing foundations to reuse

- `backend/universal-creation-pipeline.mjs`: new-project creation, build/test/recovery/delivery orchestration.
- `backend/agent-runtime.mjs`: registered action execution, permission checks, approvals, idempotency, and bounded plans.
- `backend/node-project-service.mjs`, `backend/runr-execution-runner.mjs`, `backend/isolated-runner/`, and `backend/model-server/sandbox_*`: project validation and isolated execution foundations.
- `backend/github-agent-adapter.mjs` and `backend/github-project-commit.mjs`: GitHub integration foundations.
- `backend/ai-model-router.mjs`: Nova-only model routing. Nova is the sole inference engine; trusted ASTRA services own tools, state, permissions, and execution.

These foundations are not proof that the complete product is already integrated. Each adapter must be connected to the authenticated coding workspace and covered by end-to-end tests.

## Initial implementation slice

`backend/nova-coding-agent.mjs` introduces an adapter-driven coding loop:
- inspect a workspace;
- produce and validate a structured plan;
- create a rollback checkpoint;
- accept bounded multi-file source edits;
- run only named, allowlisted verification checks through a trusted runner;
- diagnose failed checks and retry within a hard repair bound;
- roll back if verification still fails or execution errors occur.

The model never supplies shell commands, runner credentials, user identity, permissions, or deployment authority. This first slice is a reusable core; it is not yet a complete user-facing coding product and is not wired to live workspace or runner adapters.

## Security and trust boundaries

- Never execute model output directly in the ASTRA API Worker.
- Model output is untrusted data. Validate plans, paths, patch sizes, tool IDs, and check names.
- The model cannot choose arbitrary shell commands, environment variables, network access, credentials, or runner images.
- Run generated code only in a short-lived, isolated, resource-limited environment with no network by default.
- Dependency installation requires an explicit, controlled package policy; do not open unrestricted egress to make builds pass.
- Keep tenant/workspace ownership enforced by the server, not by model-generated arguments.
- Workspace edits may occur only in the user's isolated working copy. Git writes, external side effects, publishing, and deployment require separate explicit approvals.
- Use checkpoints and rollback. Never report a failed or unverified build as successful.
- Keep user data and repository contents out of volunteer inference payloads unless a separate, informed opt-in and privacy design explicitly permits it.

## Zero-spend and release constraints

- No paid APIs, paid hosting, subscriptions, credits, or automatic paid fallbacks.
- Keep development on preview branches and preserve ASTRA's existing platform capabilities while redesigning the UI as an agent workspace.
- Do not merge or deploy to production without the owner's explicit authorization.
- Public multi-user availability and high concurrency must be measured; CI runners are not production capacity.

## Acceptance gates for a complete Nova coding product

1. Authenticated coding workspace with durable project/session state and strict tenant isolation.
2. Repository import and indexing with bounded, permission-aware context retrieval.
3. Reliable multi-file edits, diffs, checkpoint/restore, and cancellation.
4. Trusted command catalog and isolated execution adapters with tested resource/network limits.
5. Build/test/debug/repair loop with bounded retries and real diagnostic evidence.
6. Project-level memory and resumable tasks.
7. Safe GitHub workflows with explicit approvals for external writes.
8. Verified artifacts and accurate completion reports.
9. Browser end-to-end tests for the full user journey, plus adversarial tests for prompt injection, path traversal, secrets, tenant isolation, and runner escape attempts.
10. Capacity and reliability evidence for the intended public workload before enabling public execution.

No individual foundation PR should claim these gates are complete until the full end-to-end product has passed them.


## First ASTRA integration slice (PR #226)

The first end-to-end integration is being developed on the preview branch:

- ASTRA's existing AI page has a unified mode switch: ASTRA general agent / Nova coding agent.
- Nova workspace creation and coding requests are authenticated Worker routes under `/agent/nova/*`.
- Workspace source and checkpoints are stored in `astra_nova_workspaces` and `astra_nova_workspace_checkpoints`, scoped to the verified Supabase user.
- Writes use a revision compare-and-swap. Checkpoint retention is capped at 20 per workspace.
- Nova uses the Nova-only ASTRA model router for structured plans, patches and failure diagnoses.
- Build and test checks are submitted to ASTRA's existing isolated execution queue. The first integrated runner lane is Node 22, offline, dependency-free, and uses the existing gVisor/RunR infrastructure.
- On failed verification, Nova attempts bounded repair; if it cannot verify the result, it restores the checkpoint.
- Verified files are returned to the existing project artifact panel. Nova does not push, commit, merge or deploy.

### Preview activation gates

The migration `backend/migrations/20261223_astra_nova_workspaces.sql` is part of the code review and must be explicitly applied to the DEV Supabase project before live workspace requests can succeed. It has not been applied automatically.

The existing isolated execution queue must also be configured and marked ready. If it is unavailable, Nova refuses to represent code as tested and rolls back unverified edits.

This slice is not yet a universal multi-language coding platform. Expanding supported toolchains, persistent repository indexing, richer file navigation, streaming task events and public multi-tenant capacity proof remain subsequent engineering work.
