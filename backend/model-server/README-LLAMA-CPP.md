# ASTRA llama.cpp text inference server

ASTRA's provider adapter can call an OpenAI-compatible model server. This scaffold uses the upstream [llama.cpp](https://github.com/ggml-org/llama.cpp) server and a user-supplied GGUF model.

## Requirements

- Docker Engine or Docker Desktop.
- A compatible GGUF instruction/chat model, downloaded separately.
- Enough system RAM for CPU inference, or an NVIDIA GPU with sufficient VRAM and the NVIDIA Container Toolkit for CUDA.
- Review the exact model's license and chat-template support before use.

No model weights are bundled. The repository does not select a model automatically because quality, license, context length, and memory needs must be checked against the eventual host.

## Setup

From this directory:

```powershell
Copy-Item .env.example .env
New-Item -ItemType Directory -Force models
```

Put the selected `.gguf` file in `models/`, then edit `.env`:

- `ASTRA_MODEL_FILE`: exact filename in `models/`.
- `ASTRA_LLM_API_KEY`: long random server secret.
- `ASTRA_CONTEXT_SIZE`: context window, sized for available memory.

Never commit `.env` or expose the API key in browser code.

## CPU server

```powershell
docker compose up -d
docker compose logs -f astra-model-server
```

The service binds to `127.0.0.1:8080` on the host. It is private to that machine by default. CPU inference on ASTRA's current Ryzen 7 3700U / 16 GB laptop is only suitable for small-model experiments and may be slow; do not treat it as the production server.

## NVIDIA GPU server

Install a compatible NVIDIA driver and NVIDIA Container Toolkit on the host, then run:

```powershell
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
```

Set `ASTRA_GPU_LAYERS` in `.env` if partial GPU offload is needed. A high layer count requires enough VRAM; the default is not guaranteed to fit every model.

## Verify

Inspect the model identifier exposed by the server at `GET http://127.0.0.1:8080/v1/models`. Then set the model ID in the shell and run:

```powershell
$env:ASTRA_LLM_API_KEY = "your-local-server-key"
$env:ASTRA_LLM_MODEL = "the-model-id-returned-by-v1-models"
node .\smoke-test.mjs
```

The smoke test sends one authenticated chat-completion request and confirms that text is returned. A passing test confirms basic inference only, not throughput, uptime, or model quality.

## Connect to ASTRA Preview

A Cloudflare Worker cannot reach your laptop's loopback address. For an actual remote host, configure a private network path and authenticated TLS reverse proxy, then set these variables/secrets on the **Preview Worker only**:

- `ASTRA_LLM_API_URL`: HTTPS endpoint ending in `/v1/chat/completions`.
- `ASTRA_LLM_MODEL`: model identifier returned by `/v1/models`.
- `ASTRA_LLM_API_KEY`: the same bearer token configured on llama.cpp.

The ASTRA adapter requires HTTPS for external endpoints. Do not expose the raw model-server port publicly. Keep production untouched until Preview passes authenticated inference, timeout, load, and security checks.

## Limitations

This removes dependence on a third-party inference API once a self-hosted server is actually connected. It does not make compute unlimited or free. A reliable always-on, multi-user coding model needs dedicated hardware and enough memory/VRAM. Free notebook sessions and a laptop are not reliable production capacity.
