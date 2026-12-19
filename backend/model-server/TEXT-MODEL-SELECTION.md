# ASTRA text model selection — evaluation only

Status: no production model selected. No weights downloaded. No provider account, GPU host, or paid service configured.

## What ASTRA needs

The primary model must be evaluated on the actual workloads ASTRA routes through Neural Core:

1. General conversation and instruction following.
2. Multi-step reasoning and deterministic planning.
3. Repository-level coding, debugging, and code repair.
4. Reliable JSON output for the connected-app planner.
5. Tool-use discipline: selecting only registered tools and respecting approval boundaries.
6. Long-context handling for repository files and conversation context.
7. Latency and throughput under realistic concurrent requests.

A public benchmark score alone is not enough. The selected model must pass ASTRA's own fixed evaluation set and human review.

## Leading candidates to evaluate

### Candidate A — Qwen3.8-27B

- Official repository: https://huggingface.co/Qwen/Qwen3.8-27B
- Official model page lists Apache-2.0 and a 55.6 GB repository at the time this review was made.
- Official model card lists vLLM compatibility.
- This is the first candidate to evaluate for general reasoning and coding quality, subject to actual tool-call and repository-task tests.
- The repository size is a storage indicator, not a measured GPU memory requirement. Quantization, context length, KV cache, batching, and serving engine all change memory use.

### Candidate B — Qwen3.6-35B-A3B

- Official repository: https://huggingface.co/Qwen/Qwen3.6-35B-A3B
- Official model page lists Apache-2.0 and vLLM compatibility.
- Its model card specifically highlights agentic coding. It reports 35B total parameters with approximately 3B activated per token; all model weights still need to be available to the serving system, so the active-parameter figure must not be mistaken for the full memory requirement.
- The official repository is approximately 71.9 GB at the time of this review.
- Evaluate as a specialist alternative for ASTRA's repository-level engineering tasks.

## Serving decision

- **Local compatibility / developer experiment:** llama.cpp with a GGUF model. Use one parallel slot on the current laptop and do not treat it as production capacity.
- **Dedicated GPU serving:** vLLM with an immutable container image and immutable model revision. It provides an OpenAI-compatible server and is designed for GPU inference workloads.
- **ASTRA application contract:** remain provider-neutral through `ASTRA_LLM_API_URL`, `ASTRA_LLM_MODEL`, and the secret `ASTRA_LLM_API_KEY`.

Official serving references:
- llama.cpp server: https://github.com/ggml-org/llama.cpp/tree/master/tools/server
- vLLM Docker deployment: https://docs.vllm.ai/en/latest/deployment/docker/

## Evaluation protocol

Run the same prompts, model revision, context length, quantization, generation settings, and hardware profile for every candidate. Record:

- Exact model repository and immutable revision.
- Exact quantization and artifact checksum (if GGUF).
- Serving engine and immutable image digest.
- GPU model, VRAM, host RAM, and concurrency.
- Cold-start time, time to first token if measured, total latency, output tokens/second, peak memory, and failure rate.
- Human-reviewed correctness for reasoning, code quality, JSON validity, tool selection, and repair success.

Do not send real user data to an experimental endpoint. Use synthetic benchmark prompts. Keep logs free of prompts, bearer tokens, and private repository content.

## Selection gate

No model becomes the default until it passes:
1. License and model-card review.
2. Immutable revision and artifact integrity checks.
3. ASTRA-specific quality evaluation.
4. Tool-call and JSON reliability evaluation.
5. Resource, latency, and concurrency testing on the actual target host.
6. Security, privacy, retention, and deployment review.

## Current hardware reality

The development laptop has 16 GB system RAM, a Ryzen 7 3700U, and no discrete GPU. Previous 4B-model testing on this laptop was too slow for ASTRA's desired experience. Do not attempt to make this laptop serve production traffic or use it as the capacity baseline for a large deployment.

For lakhs of registered users, provision capacity from measured peak simultaneous requests and tokens/second per replica. No open-weight model or serving engine makes inference compute unlimited or automatically free.
