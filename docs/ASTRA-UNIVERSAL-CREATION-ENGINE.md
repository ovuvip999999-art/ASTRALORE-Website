# ASTRA Universal Creation & Execution Engine

**Project owner and creator: Garvit**

This document is the product source of truth for ASTRA's universal software-creation capability. Future implementation, planning, code review, and roadmap decisions must preserve this goal. Do not replace it with a generic chatbot roadmap or a code-generator-only interpretation.

## Product promise

A user should be able to say:

> Build me an Android fitness app with login, user profiles, workout tracking, progress charts and cloud storage. Send me the APK download link.

ASTRA should understand the request, plan the architecture, create the project, configure authorized integrations, build it in an isolated environment, test it, recover from failures where possible, and deliver a real verified APK download link.

The intended experience is:

1. User describes the product in natural language.
2. ASTRA creates the project with the requested features.
3. ASTRA builds and validates it.
4. ASTRA fixes build/test failures where possible and retries.
5. ASTRA returns the actual artifact with a working download link and an honest verification report.

The deliverable is a finished product artifact, not merely source code, a tutorial, a mockup, or instructions for the user to finish the build.

## The eight-stage pipeline

Every supported project must flow through these stages:

1. **Understand** — convert the natural-language request into structured requirements, constraints, acceptance criteria, and unresolved questions.
2. **Plan** — choose platform, architecture, languages, frameworks, data model, APIs, services, and build/test strategy.
3. **Create** — generate the complete project structure and source files.
4. **Integrate** — configure databases, authentication, APIs, cloud storage, and connected services only with the user's authorization and required credentials.
5. **Execute** — build in an isolated, resource-limited environment. Never execute untrusted generated source in the ASTRA API worker.
6. **Test** — run automated tests and relevant functional checks. Compilation alone is not proof that the app works.
7. **Recover** — inspect diagnostics, make bounded fixes, and retry within configured limits. Stop safely and explain unresolved failures.
8. **Deliver** — package the actual output, verify artifact existence and metadata, and provide a real downloadable link.

## Platform coverage

The engine should expand through explicit, testable adapters:

| Target | Intended output | Current known foundation |
| --- | --- | --- |
| Static website | ZIP containing the website | Static source generation and validation |
| Node.js application | Built project artifact | Isolated GitHub Actions Node runner |
| Android application | APK artifact | Isolated Gradle Android debug runner |
| Windows desktop application | Windows x64 build artifact | Isolated .NET Windows runner |
| APIs and databases | Working service/schema plus tests | To be connected to the universal pipeline |
| Additional platforms | Platform-specific verified artifacts | Add adapters incrementally |

A platform is not supported end-to-end merely because its name appears in a registry. Support must be backed by a connected generation path, isolated build adapter, tests, artifact verification, and delivery path.

## Non-negotiable acceptance criteria

A project is considered complete only when all applicable conditions are true:

- Requirements and acceptance criteria are explicit.
- The generated file manifest is validated for safe paths, duplicates, size limits, and allowed project structure.
- All external integrations have explicit user authorization; credentials are never invented or exposed to the model.
- Side-effecting actions and repository writes are approval-gated.
- Generated code runs only in an isolated build environment, not inside the API worker.
- The correct platform workflow is selected.
- Build status and logs are retrieved from the actual runner.
- Tests run; their scope and limitations are reported accurately.
- Failed builds are diagnosed and retried only within bounded recovery limits.
- The final artifact exists, is non-empty, has verified metadata/checksum where available, and can be downloaded.
- The final response distinguishes source generated, build completed, tests passed, and artifact verified. Never claim a stage succeeded without evidence.

## Safety, cost, and release boundaries

- Prefer free-tier and zero-spend infrastructure. Do not introduce paid services or paid usage by default.
- Keep project creation and build execution on development/preview branches until explicitly approved.
- Never merge to production or deploy production without Garvit's explicit authorization.
- Use isolated, short-lived runners with least privilege, time/resource limits, and no unnecessary production secrets.
- Do not silently overwrite existing repository files.
- Ask before consequential external actions, paid services, publishing, deployment, or changes to user data.
- If a platform or requested feature is not yet supported, say so plainly and offer the closest supported deliverable without pretending it is complete.

## Engineering principle

**One AI brain. One universal memory. One planner. One creation engine. One dynamic tool ecosystem. One execution system.**

ASTRA should combine its reasoning, memory, research, connected apps, tools, project generation, isolated execution, testing, recovery, and artifact delivery into one coherent workflow. Do not split the user experience into disconnected generators that leave the user to assemble or finish the result.

## Current implementation notes

- The universal creation pipeline and static-project source generation exist as foundations.
- The atomic GitHub project-file commit helper exists on the current development PR branch; it must be wired into an approval-gated user workflow before being treated as an end-user capability.
- Isolated Node.js, Android, and Windows build workflows exist.
- Android requests now have a source-generation proposal, strict manifest validation, signed per-user build approval, feature-branch commit, isolated Gradle build dispatch, build-status polling, APK signature verification, and an authenticated APK extraction/download route. This path still requires live verification in ASTRA with a connected GitHub account and an actual generated project.
- Android cloud services are scaffolding-only until the user authorizes and supplies their own service project credentials; ASTRA must never reuse its own Supabase service-role credentials inside a generated app.
- Node.js and Windows target adapters have build workflows but are not yet wired to complete generation/approval/artifact-delivery paths.
- The target resolver selects platform targets; a registry entry alone does not count as end-to-end support.
- The current static website path is not equivalent to the full universal creation promise.
- Keep this document updated when real end-to-end capabilities are implemented and verified. Do not mark roadmap items complete based only on code being added.
