# ASTRA Nova-only inference architecture

ASTRA and Nova now use one inference provider: the Nova OpenAI-compatible endpoint. Cloudflare Workers AI is removed from the runtime architecture and is not an allowed fallback.

- Provider selection is fixed to `nova-v2`; legacy and Workers AI provider selections fail closed.
- All ASTRA model calls, including existing general assistant, research, planning, project generation and Nova coding-agent stages, use the same Nova adapter.
- Task profiles may select `ASTRA_NOVA_MODEL_FAST`, `ASTRA_NOVA_MODEL_REASONING`, `ASTRA_NOVA_MODEL_CODE`, or `ASTRA_NOVA_MODEL_RESEARCH`; otherwise `ASTRA_NOVA_MODEL` is used.
- The server-side endpoint and key are configured only as preview secrets/settings. No endpoint, key, model host or capacity is fabricated by source code.
- If Nova is not configured, requests fail closed with an actionable configuration error. There is no silent fallback to another provider.
- Existing ASTRA application capabilities remain separate from the model provider: authentication, memory, web research, voice, plugins, connected apps, storage, approvals and execution are not replaced by inference.

Required preview configuration:
- `ASTRA_NOVA_API_URL`: HTTPS OpenAI-compatible `/v1/chat/completions` endpoint.
- `ASTRA_NOVA_API_KEY`: server-side Worker secret.
- `ASTRA_NOVA_MODEL`: exact model identifier accepted by the endpoint.
- Optional task-specific model IDs as listed above.

The code change does not provision a model host or guarantee free compute. Before activation, the operator must verify the host's zero-cost terms, model licence, privacy, concurrency, rate limits and sustained throughput. No paid service, billing fallback or production deployment is permitted.

Nova's coding-agent product is distinct from the inference adapter. The coding-agent acceptance criteria remain in `docs/NOVA-FULL-CODING-AGENT.md`. A coding task is complete only after real isolated build/test checks pass. CI runners are test infrastructure, not public inference or execution capacity.
