# ASTRA Nova V2 — Qwen3 first serving profile

Status: **candidate integration profile only**. This file does not download model weights, create an inference host, configure Worker secrets, or enable Nova for users.

## First candidate

- Model repository: `Qwen/Qwen3-4B-GGUF`
- Quantization: `Q4_K_M`
- llama.cpp model selector: `Qwen/Qwen3-4B-GGUF:Q4_K_M`
- Model family: Qwen3, 4 billion parameters
- Model license: Apache-2.0 (verify the exact repository revision and retain its license notices when distributing)
- Published quantized artifact size: approximately 2.5 GB
- Published native context: 32,768 tokens; start with a smaller context on constrained hardware and benchmark before increasing it.

Primary model card: https://huggingface.co/Qwen/Qwen3-4B-GGUF

This is a first **compatibility candidate**, not a claim that 4B is the final quality choice for public ASTRA. It must pass ASTRA's real chat, reasoning, code, tool, streaming, structured-output, and long-response benchmarks before any default switch.

## Why this is not live yet

The model card currently says this model is not deployed by an Inference Provider. The repository has no approved, persistent, zero-cost public inference host for it. A model download or a successful local smoke test does not provide public multi-user capacity.

ASTRA's current developer laptop (Ryzen 7 3700U, 16 GB RAM, no dedicated GPU) is not a production inference host. A local CPU run may be useful for a small compatibility check, but it is not a path to the public target of 10,000 online sessions and 1,000 concurrent generations. Those targets require real measured compute capacity; queueing alone cannot supply it.

## Local compatibility check (optional; not production)

The official model card documents this llama.cpp command:

```powershell
winget install llama.cpp
llama serve -hf Qwen/Qwen3-4B-GGUF:Q4_K_M
```

This downloads model data and consumes local disk, RAM, and CPU. Do not run it on the project laptop as a production setup or if the device becomes too slow or overheats. No weights are included in this repository.

When a suitable approved host is available, put an authenticated TLS reverse proxy in front of its OpenAI-compatible endpoint. Never expose a raw model-server port or put its API key in browser code.

## Preview Worker configuration (only after a real host exists)

Set these as **Preview Worker secrets/variables**, not in source control:

- `ASTRA_MODEL_PROVIDER=nova-v2`
- `ASTRA_NOVA_API_URL=https://<private-host>/v1/chat/completions`
- `ASTRA_NOVA_API_KEY=<server-side-secret>`
- `ASTRA_NOVA_MODEL=Qwen/Qwen3-4B-GGUF:Q4_K_M`
- Optional controlled fallback: `ASTRA_MODEL_FALLBACK_PROVIDER=cloudflare-workers-ai`

The exact `model` identifier must match the running server's `/v1/models` output. If the server reports a different ID, use that exact value. Do not set the Nova provider selector until the endpoint is reachable, authenticated, and tested.

Fallback is explicit and only occurs before streaming starts. Cloudflare Workers AI remains Model 1 and remains available independently. Do not remove or overwrite the legacy route.

## Acceptance gates

1. Verify model revision, Apache-2.0 license text, tokenizer/chat-template files, and artifact checksums.
2. Run a private authenticated non-streaming request and an SSE streaming request against the real server.
3. Test cancellation, timeout, malformed payloads, safe provider errors, and no mid-stream replay.
4. Run ASTRA parity tests: ordinary chat, Hinglish, reasoning, web research/citations, memory, tools, plugins, connected apps, JSON, charts/tables, long responses, and multi-file code.
5. Verify account isolation and that model output cannot bypass ASTRA tool permissions or approval checks.
6. Measure cold start, tokens/second, peak RAM/VRAM, queue delay, failure rate, and concurrent requests on the actual host.
7. Do not claim 10,000 sessions or 1,000 concurrent generations until a representative load test demonstrates them.
8. Keep production untouched until preview passes and the owner separately approves release.

## Cost boundary

No paid endpoint, GPU rental, subscription, or billing change is authorized by this profile. Free notebook sessions are temporary experiments, not always-on public serving. If no suitable free host exists, Nova stays an optional preview-only route and ASTRA must report capacity honestly.
