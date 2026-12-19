# ASTRA self-hosted text inference

ASTRA uses an OpenAI-compatible model API so its Worker, planner, Android project generator, and repair workflow can use a model server operated by the ASTRA project rather than binding application logic to one AI vendor.

This directory provides two serving profiles:

- **llama.cpp** for local CPU/GPU experiments and GGUF models.
- **vLLM** for a dedicated NVIDIA GPU inference pool intended for higher-throughput multi-user serving.

Neither profile includes model weights. No model is downloaded automatically, and no production endpoint is configured by these files. See `TEXT-MODEL-SELECTION.md` for the current evaluation-only model candidates.

## 1. Local llama.cpp server

Requirements: Docker Desktop/Engine and one compatible GGUF instruction/chat model. Start with the CPU profile for local compatibility checks. The server is bound to loopback only.

From PowerShell:

```powershell
Copy-Item .env.example .env
New-Item -ItemType Directory -Force models
```

After a model has been selected and its license reviewed, place its GGUF file in `models/`, edit `.env`, and set:

- `ASTRA_MODEL_FILE`: exact GGUF filename.
- `ASTRA_MODEL_ALIAS`: stable API model name (default `astra-text-model`).
- `ASTRA_LLM_API_KEY`: long random local server secret.
- `ASTRA_CONTEXT_SIZE`: context size within the model and host memory limits.
- `ASTRA_CPU_THREADS` and `ASTRA_PARALLEL_SLOTS`: conservative local concurrency settings.

Start the CPU server:

```powershell
docker compose up -d
docker compose logs -f astra-model-server
```

The endpoint is local-only at `http://127.0.0.1:8080/v1/chat/completions`. The server uses the GGUF's chat template through llama.cpp's Jinja support and exposes only the configured model alias. The official llama.cpp server documents the OpenAI-compatible chat-completions endpoint, API-key support, and parallel request slots: https://github.com/ggml-org/llama.cpp/tree/master/tools/server

## 2. Local inference verification

Set the same local API key and model alias in PowerShell:

```powershell
$env:ASTRA_LLM_API_KEY = "your-local-server-key"
$env:ASTRA_LLM_MODEL = "astra-text-model"
$env:ASTRA_LLM_API_URL = "http://127.0.0.1:8080/v1/chat/completions"
node .\smoke-test.mjs
```

The smoke test checks server health, authenticated model discovery, and one real chat-completion response. It rejects plain HTTP for non-loopback hosts.

Run a small sequential benchmark:

```powershell
$env:ASTRA_BENCHMARK_RUNS = "3"
node .\benchmark.mjs
```

The benchmark caps runs at ten, uses concurrency one, and reports average and p95 latency plus aggregate completion-token throughput when the server reports usage. This is a local baseline only; it is not a concurrent-user load test or a production capacity claim.

## 3. NVIDIA GPU local profile

On a Linux host with a compatible NVIDIA driver and NVIDIA Container Toolkit, set the model and key in `.env`, then run:

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
```

The GPU profile has a separate context, thread, parallel-slot, and GPU-layer configuration. Measure actual free VRAM before increasing context or parallel slots. A configured GPU-layer count is not proof that the selected model fits.

## 4. Higher-throughput GPU pool with vLLM

For dedicated NVIDIA GPU hosts, `docker-compose.vllm.yml` provides a separate OpenAI-compatible vLLM profile. It requires:

- A reviewed vLLM image pinned by immutable digest in `ASTRA_VLLM_IMAGE`.
- A reviewed model repository in `ASTRA_VLLM_MODEL` and immutable commit in `ASTRA_VLLM_MODEL_REVISION`.
- An approved NVIDIA GPU host with sufficient VRAM.
- `ASTRA_LLM_API_KEY` and a stable `ASTRA_MODEL_ALIAS`.

It binds to loopback port 8081 by default. Do not expose this port publicly. Put it behind authenticated TLS, network restrictions, rate limits, and monitoring before connecting a remote Worker. Important: vLLM API-key authentication protects its `/v1`, `/v2`, `/inference`, and `/cohere` routes, but other routes such as `/invocations` can expose inference without that API-key check. The reverse proxy must use an explicit path allowlist for the ASTRA-required `/v1/chat/completions` and `/v1/models` routes, and deny `/invocations` plus every unneeded route. Keep the service bound to loopback until this is enforced.

vLLM publishes an OpenAI-compatible server and official container deployment documentation: https://docs.vllm.ai/en/latest/deployment/docker/

Do not run the llama.cpp and vLLM profiles on the same host/port at once. They are alternative serving backends, not two mandatory services.

## 5. Connect ASTRA Preview only after local verification

A Cloudflare Worker cannot reach your laptop's loopback address. A remote model host needs a private network path and authenticated HTTPS reverse proxy. Only after the endpoint passes health, model-discovery, inference, security, and load checks, configure the **Preview Worker**:

- Variable `ASTRA_LLM_API_URL`: HTTPS URL ending in `/v1/chat/completions`.
- Variable `ASTRA_LLM_MODEL`: the exact served alias.
- Secret `ASTRA_LLM_API_KEY`: the same bearer token configured on the model server.

The router tries the primary private endpoint first and an independently configured private secondary endpoint next. Workers AI is not silently used after private endpoint failures; enabling that fallback requires the explicit `ASTRA_ALLOW_WORKERS_AI_FALLBACK=true` flag. Keep it off if the goal is to test ASTRA-owned inference.

## 6. Model selection and capacity

No production text model is selected by this scaffold. Before choosing weights, compare:

- Commercial and redistribution license terms.
- Reasoning, code generation, structured JSON, tool-call reliability, and multilingual quality.
- Model size, quantization, context memory, cold-start time, tokens/second, and concurrent throughput.
- Model-template compatibility with the chosen serving engine.
- Prompt privacy, retention, and security requirements.

ASTRA's current development laptop (Ryzen 7 3700U, 16 GB RAM, no discrete GPU) is not a production inference host. Previous local 4B-model testing was too slow for the intended experience. Do not make this laptop the always-on server or attempt high concurrency on it.

For lakhs of registered users, capacity must be calculated from peak simultaneous requests, prompt/output token distributions, latency objectives, and measured tokens/second per GPU. Use multiple replicas, a load balancer, bounded durable queues, per-account fairness, admission limits, autoscaling, and independent health checks. A large registration count alone does not specify GPU capacity.

## Security and operating rules

- Never commit `.env`, model weights, access tokens, or private prompts.
- Never expose the raw model-server port to the public internet.
- Use HTTPS for remote endpoints; the ASTRA Worker router rejects non-HTTPS private endpoints.
- Keep the model cache and model files read-only to inference containers where practical.
- Disable request-body logging; never log bearer tokens or private prompts.
- Apply per-user quotas, global capacity limits, bounded queues, request timeouts, cancellation, and model-specific concurrency caps.
- Do not enable production or remove ASTRA's existing fail-closed gates until the real model host, network path, model license, capacity, and end-to-end tests have been reviewed.

## Current status

The serving configuration and test tools are code foundations. They do not provision a GPU, download weights, create a public endpoint, configure Preview secrets, or mean an ASTRA-owned model is already online. The first live milestone is one local authenticated inference request; the next is connecting a separately hosted endpoint to Preview without touching production.


## Provider circuit breaker

The Neural Core router now opens a short, per-Worker-isolate circuit after two
consecutive transient failures (HTTP 429, HTTP 5xx, or network/unknown failures)
for a private provider. While open, that isolate skips the provider for 30
seconds and can continue to the separately configured secondary endpoint.
A successful response resets that provider's failure state. Authentication and
other ordinary 4xx errors do not trip the circuit because they require
configuration or operator action.

This in-memory breaker is deliberately a fast local protection layer, not a
global health registry: Cloudflare may run multiple isolates and their breaker
state is not shared or durable. Keep the existing Postgres-backed global
capacity limiter and inference queue as the cross-request admission controls.
No prompt or response content is stored by the breaker.


## Authenticated Neural Core diagnostics

The preview Worker exposes `GET /ai/diagnostics` for signed-in users. Send the
normal ASTRA session bearer token in the `Authorization` header. The response
contains provider configuration and local circuit state, configured capacity
limits, and whether the Supabase-backed queue/limiter are configured. It does
not expose provider URLs, API keys, prompts, or responses.

This endpoint is a configuration diagnostic, not a synthetic inference test:
the queue and capacity sections intentionally report `configured-not-probed`
rather than claiming the database is healthy. Provider circuit state is local
to one Worker isolate and is not a global health signal. Capacity denials and
queue failures also return stable machine-readable error codes so the client
can distinguish account/global limits from missing configuration, RPC failure,
and queue saturation.
