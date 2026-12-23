# ASTRA Nova V2 — implementation and capability-parity contract

Status: preview-only implementation foundation. No model host, model weights, credentials, paid inference, database migration, or deployment is configured by this change.

## Product decision

**Nova is a dedicated, full-fledged coding agent—not a general chat bot.** ASTRA remains the general-purpose assistant and retains its existing chat, memory, web research, voice, plugins, and connected-app capabilities.

The `nova-v2` entry in `backend/ai-model-router.mjs` is an inference-provider adapter, not the Nova product experience. It supplies a model route that the dedicated Nova coding-agent runtime can use. Do not treat the existence of this adapter as evidence that Nova is a general chat assistant or that the coding product is complete.

- Keep ASTRA's general assistant and its existing Workers AI route intact.
- Build Nova as a separate coding workspace/agent with repository understanding, planning, multi-file editing, trusted build/test execution, debugging, bounded repair, and verified delivery.
- Keep Supabase as ASTRA's system of record for existing accounts and shared persistence; add Nova-specific project/session state without breaking existing data.
- Keep model selection provider-neutral. Do not make application data or business logic owned by a model vendor.
- Do not enable paid services or assume a free hosted GPU is persistent or guaranteed.
- See `docs/NOVA-FULL-CODING-AGENT.md` for the coding-agent product contract and acceptance gates.

## Current implementation

The existing `backend/ai-model-router.mjs` already supports the legacy private endpoint path and Cloudflare Workers AI. The explicit provider selector added for Nova is opt-in:

| Setting | Behavior |
|---|---|
| `ASTRA_MODEL_PROVIDER=legacy` or unset | Preserve the pre-existing private-endpoint/Workers-AI behavior exactly. |
| `ASTRA_MODEL_PROVIDER=cloudflare-workers-ai` | Select Model 1 directly. |
| `ASTRA_MODEL_PROVIDER=nova-v2` | Select Model 2 through the private OpenAI-compatible chat-completions endpoint. |
| `ASTRA_MODEL_FALLBACK_PROVIDER=cloudflare-workers-ai` | Explicitly allow Model 1 as a pre-stream fallback when Nova is selected. |
| `ASTRA_MODEL_FALLBACK_PROVIDER=nova-v2` | Explicitly allow Nova as a pre-stream fallback when Workers AI is selected. |

Nova endpoint configuration is server-side only:

- `ASTRA_NOVA_API_URL`: HTTPS OpenAI-compatible `/v1/chat/completions` endpoint.
- `ASTRA_NOVA_API_KEY`: Worker secret; never store in source, Wrangler vars, browser code, logs, or chat.
- `ASTRA_NOVA_MODEL`: required model ID accepted by that endpoint. Nova fails closed without an explicit model ID.
- Optional profile overrides: `ASTRA_NOVA_MODEL_FAST`, `ASTRA_NOVA_MODEL_REASONING`, `ASTRA_NOVA_MODEL_CODE`, `ASTRA_NOVA_MODEL_RESEARCH`.

No endpoint or secret is configured by this repository change. An unavailable Nova route fails closed unless an operator explicitly configures the other provider as fallback. Fallback is possible only before a stream is returned; never replay a request after partial output or side effects.

## Capability-parity contract

The model provider must not own or replace the following ASTRA application capabilities. Each must be verified through the same user-facing workflow on both model routes before Nova can become a default.

| Capability | Owner | Nova acceptance requirement |
|---|---|---|
| ASTRA system/developer instructions and personality | ASTRA application | Same instruction assembly and policy enforcement. |
| Conversation history and context selection | ASTRA application + Supabase | Same history, ordering, truncation rules, and account isolation. |
| Reasoning/task profiles | ASTRA router + model | Profile routing works; quality is benchmarked, not assumed equal. |
| Long and multi-file code generation | ASTRA response-streaming layer + model | Continuation contract, no duplicated chunks, complete files, and existing size/pass bounds remain effective. |
| Automatic web research and citations | ASTRA web-search tool | Same permission checks, source filtering, evidence context, and citation formatting. |
| Memory extraction and retrieval | ASTRA + Supabase | Same extraction policy, storage, retrieval, and user ownership. |
| Tool planning and execution | ASTRA tool registry/planner | Same registered tools, permission checks, approvals, validation, and execution. |
| Plugins | ASTRA plugin registry | Same plugin catalog, preferences, permissions, and result handling. |
| Connected apps | ASTRA OAuth/API adapters | Same OAuth ownership, read/write approvals, and account isolation. |
| Streaming | ASTRA response handler + provider | Compatible SSE deltas and finish reasons; cancellation and idle timeout still work. |
| Response formatting and structured output | ASTRA output layer + provider | Preserve JSON/response-format constraints and verify charts, tables, code blocks, and other supported formats. |
| Voice | Existing browser/native voice layer + ASTRA chat | Same text response path; verify voice input/output independently by supported device. |
| Documents and attachments | ASTRA document services | Same document context and access controls; never send unrelated private files to a provider. |
| Authentication and tenant isolation | ASTRA + Supabase | Same authenticated user and ownership checks; model provider receives no authority to access another user's data. |
| Error handling and fallback | ASTRA router | Safe normalized errors; explicit pre-stream fallback only; no silent paid-provider switch. |

### Important distinction: tool calling

ASTRA's registered tools are planned, permission-checked, and executed by ASTRA. The adapter now preserves OpenAI-compatible request fields and structured response metadata, including returned `tool_calls`. That transport preservation alone does not authorize a model to execute tools. End-to-end native model tool-call handling must be separately tested and must continue to pass through ASTRA's registry, permission, and approval checks.

### Important distinction: model quality

Capability parity means the same ASTRA workflows and application features remain available. It does not guarantee identical reasoning quality, factual accuracy, speed, or code quality across different foundation models. Those require an identical benchmark and human review.

## Model selection is still pending

Qwen3 family and gpt-oss-20b remain evaluation candidates, not approved deployment choices. Select an exact model ID only after checking its specific release's license, supported context length, tool/JSON behavior, hardware requirements, and benchmark results. The adapter deliberately makes the model ID configurable.

## Required test gates

1. Router unit tests: provider selection, legacy behavior, request-field preservation, structured response preservation, safe status, and explicit fallback.
2. Adapter contract tests: non-streaming JSON, OpenAI-compatible SSE, finish reasons, cancellation, timeouts, malformed payloads, and provider error normalization.
3. ASTRA regression tests: normal chat, reasoning, automatic research, citations, memory, tool planning, plugins, connected apps, long answers, multi-file code generation, documents, and response formatting.
4. Account-isolation tests: identical prompts from separate test accounts must never share conversation, memory, file, or connected-app context.
5. Side-effect tests: provider failure must not replay writes, approvals, tool execution, or partially streamed output.
6. Preview smoke tests with a genuinely configured, owner-approved Nova endpoint. Mock tests alone do not prove model quality, real inference, or public capacity.

Nova is not eligible to become the default until all applicable tests pass and the owner approves the preview switch.

## Zero-spend and deployment boundary

- Do not download large model weights, launch GPU jobs, or call a paid inference API as part of this code-only foundation.
- Do not configure billing or paid hosting.
- Do not apply Supabase migrations or alter Supabase data.
- Do not deploy the production Worker or Pages site.
- Do not enable Nova in preview until a real endpoint exists, its license and host are reviewed, and the preview owner approves the configuration.
- 10,000 online sessions and 1,000 concurrent generations remain architecture targets, not measured capacity or guarantees.

## Current milestone result

This foundation adds an explicit Nova V2 route and preserves the legacy route as the default. It does not train a foundation model, provision a server, install weights, or prove model parity. The next milestone is the full adapter/stream contract and ASTRA regression suite, followed by model benchmarking on an approved zero-cost test environment.
