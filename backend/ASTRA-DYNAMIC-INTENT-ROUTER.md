# ASTRA Dynamic Intent Router

## Purpose
Select the smallest suitable workflow for each user request. ASTRA must not force ordinary conversation, research, code help, or data analysis through the full application-generation pipeline.

## Routes
- `chat`: direct response; no agents or tools by default.
- `research`: research agents and read-only source discovery.
- `code_help`: coding and testing agents for a bounded code task.
- `software_project`: project architecture, UI, coding, build and test workflow.
- `android_apk`: full Android project, isolated Gradle build, tests and artifact delivery.
- `connected_app`: registered connector actions with per-action permissions and explicit approval for consequential operations.
- `data_analysis`: document/data readers and analysis.
- `image_creation`: creative provider workflow.

## Safety contract
This module is a deterministic first-pass classifier only. It does not execute tools, connect accounts, grant permissions, approve side effects, or claim that a requested capability is available. Callers must check the live provider/tool registry and fail closed when required capabilities are missing. Model-assisted planning may refine a route but may not add permissions or unregistered tools.

## Scaling contract
Large project and APK workflows are asynchronous jobs. They must use durable queues, isolated workers, status tracking, retries and verified artifacts. Queueing does not create compute capacity; worker fleet size and throughput must be load-tested independently.

## Validation
Run `node --test backend/intent-router.test.mjs`.
