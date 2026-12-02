# ASTRA GPU environment preflight

## Purpose

Run this read-only check before attempting any model setup. It detects the Python
runtime, PyTorch/CUDA visibility, NVIDIA driver utility, and Docker daemon.

It does **not** install packages, download weights, launch containers, contact
external services, or start inference.

## Run

From the repository root:

```bash
python backend/model-server/gpu_preflight.py
```

Or upload `gpu_preflight.py` to a temporary GPU notebook and run:

```bash
python gpu_preflight.py
```

Save the JSON output as the environment preflight record. Do not include tokens,
environment variables, account identifiers, or other secrets in the report.

## Interpret the result

- `cuda_smoke_test_ready: true`: the runtime can see at least one CUDA GPU.
  This is only a hardware/runtime signal; it does not prove ASTRA's model will fit.
- `docker_sandbox_host_ready: true`: CUDA and a working Docker daemon are both
  visible. This is a prerequisite signal for the existing isolated worker design,
  not production approval.
- If CUDA is available but Docker is not, the notebook may still support a
  temporary model compatibility experiment, but it is **not** an ASTRA production
  worker host. Do not weaken or bypass the Docker isolation design.

## Current plan

Use a temporary free notebook only for a short, non-production compatibility
check. Availability, GPU type, VRAM, quotas, and session lifetime vary by provider.
No model weights should be downloaded until the project owner has reviewed the
model licence and the safety/moderation path is approved. Do not deploy or enable
generation from this preflight.
