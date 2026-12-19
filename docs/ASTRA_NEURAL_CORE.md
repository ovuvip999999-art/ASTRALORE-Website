# ASTRA Neural Core

ASTRA Neural Core is the provider-neutral inference layer for ASTRA. ASTRA owns the routing contract and can use independently operated, OpenAI-compatible model servers without coupling application logic to one inference vendor.

## Architecture

1. ASTRA API authenticates the user and applies account/global capacity controls.
2. The existing inference queue limits concurrent work before expensive generation.
3. `ai-model-router.mjs` sends requests to the primary ASTRA-operated model endpoint.
4. If the primary endpoint fails before a response is accepted, the router tries the separately configured secondary endpoint.
5. Cloudflare Workers AI is not contacted when a private endpoint fails unless the explicit `ASTRA_ALLOW_WORKERS_AI_FALLBACK=true` flag is set. When no private endpoint is configured, the existing Workers AI binding remains available for development compatibility.
6. Streaming requests are not replayed after a stream has been accepted. Retrying a partially delivered stream could duplicate output.

## Provider configuration

Configure these as Worker environment variables/secrets in the **preview environment first**:

| Name | Type | Purpose |
|---|---|---|
| `ASTRA_LLM_API_URL` | variable | Primary OpenAI-compatible `/v1/chat/completions` HTTPS endpoint |
| `ASTRA_LLM_API_KEY` | secret | Primary endpoint credential |
| `ASTRA_LLM_MODEL` | variable | Model identifier understood by the primary server |
| `ASTRA_LLM_FALLBACK_API_URL` | variable | Independent secondary endpoint |
| `ASTRA_LLM_FALLBACK_API_KEY` | secret | Secondary endpoint credential |
| `ASTRA_LLM_FALLBACK_MODEL` | variable | Optional secondary model identifier |
| `ASTRA_ALLOW_WORKERS_AI_FALLBACK` | variable | Explicit opt-in to Workers AI after private endpoints fail; defaults off |

Never put credentials in endpoint URLs, source files, client-side code, logs, or committed configuration. Endpoints must use HTTPS. Keep primary and secondary capacity operationally independent; two URLs that route to the same overloaded machine do not provide meaningful failover.

## Hosting strategy

The inference server is a separately operated service. The current ASTRA Worker is an API/orchestration runtime, not a GPU host. Run a model server such as llama.cpp or vLLM on suitable CPU/GPU infrastructure and expose an authenticated OpenAI-compatible HTTPS endpoint.

For production scale, plan multiple inference replicas, health checks, load balancing, bounded queues, per-account fairness, request/token budgets, autoscaling, model-specific capacity pools, and metrics for latency, queue time, token throughput, error rate, and cost. Size capacity from measured peak concurrent requests and token throughput, not registered-user count alone.

## Zero-spend development and production reality

The routing code and integration tests can be developed without enabling paid billing. A free model host may be useful for experiments, but free compute is not a reliable availability or capacity guarantee. Sustained service for hundreds of thousands of users requires a measured compute budget and an operational capacity plan. Do not advertise unlimited free inference.

Do not train a foundation model from scratch as the first milestone. Start with appropriately licensed open-weight models, benchmark them on ASTRA's real reasoning, coding, tool-planning, and safety evaluations, then fine-tune only when there is enough representative data and a clear quality gap.

## Current implementation boundary

This milestone adds primary/secondary private endpoint routing, explicit Workers AI fallback opt-in, safe provider error aggregation, and a non-secret provider status helper. It does not provision GPU machines, download model weights, configure DNS/TLS, or claim that an ASTRA-owned model is already online. Those are deployment steps after the model and hosting capacity are selected.
