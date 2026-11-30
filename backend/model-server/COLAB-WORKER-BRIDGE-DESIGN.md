# ASTRA Colab Worker Bridge — Compatibility Decision

Date: 30 November 2026
Branch: `feature/astra-creative-skills`

## Decision

Do not connect the current free Colab notebook directly to ASTRA's production
queue yet. Colab is an ephemeral experiment environment, while the production
worker is designed for a registered GPU host with a supervised Docker sandbox.
Do not weaken that boundary merely to make a Colab session appear online.

## Existing production path

The current worker composition root (`worker_process.py` /
`worker_bootstrap.py`) requires all of the following before it can be built:

- A registered host ID and stable NVIDIA GPU UUID.
- An authenticated HTTPS worker API endpoint and a separate worker token.
- A verified model manifest, immutable model revision, artifact checksums,
  and an owner-reviewed applicable license.
- A pinned Docker runtime image, reachable Docker daemon, NVIDIA GPU passthrough,
  and a host-local shared GPU launch lock.
- A ready moderation provider and private Supabase asset storage.
- A fresh server-side GPU observation and an enabled, benchmark-approved
  GPU/model resource profile before the atomic GPU claim can succeed.

The current Colab setup script installs Python, PyTorch/CUDA and Diffusers. It
does not install or verify the Docker GPU sandbox, register an ephemeral GPU
host, provision server-side worker identity, or establish a heartbeat.

The notebook experiment is fixed-prompt/local-only and does not use the
production queue, moderation pipeline, private asset storage, or worker API.

## New diagnostic

`colab_worker_preflight.py` invokes the same production worker composition
root, but only after confirming it is running in Colab and the basic NVIDIA
and Docker tools are present. It does not start the worker loop, claim a job,
load an inference model, upload media, or enable generation.

A passing local preflight is **not** a live connection. It deliberately reports
remote registration as `not_verified`. A failing preflight returns sanitized
blocker codes without printing credentials or internal exception details.

Run from the repository's `backend/model-server` directory in Colab:

```bash
python colab_worker_preflight.py
```

Expected current behavior on a normal Colab runtime without a Docker daemon:
`DOCKER_CLI_UNAVAILABLE` (or a later Docker/GPU sandbox preflight blocker).
That is a truthful compatibility result, not an application failure.

## Required next bridge milestone

Before a Colab worker can safely claim jobs, implement and test a separate
ephemeral-worker enrollment and heartbeat protocol:

1. A short-lived, server-issued worker identity; never embed a permanent
   service-role or worker secret in a notebook shared with users.
2. Authenticated registration bound to the approved project/session and the
   observed GPU identity. New devices must default disabled pending owner
   approval; registration must not self-enable GPU inventory or model profiles.
3. A heartbeat with server-side expiry, monotonic timestamps, runtime/session
   identity, and explicit offline transition when heartbeats stop.
4. A claim path that requires a fresh heartbeat and enabled GPU/model profile.
5. Lease renewal, cancellation, bounded output validation, private upload,
   lease-scoped completion, and cleanup on lease loss.
6. A runtime isolation decision that preserves the existing Docker sandbox.
   If Colab cannot provide the required sandbox and NVIDIA passthrough, it
   remains experiment-only; use a compatible supervised GPU host for production.

The server API must be reachable over authenticated HTTPS from the notebook.
Do not create a public unauthenticated tunnel or expose worker claim/completion
routes to browsers. The notebook must make outbound requests only.

## Stop conditions

- Never mark Colab online from a notebook-local boolean or a successful CUDA
  check alone. Only a recent authenticated server-side heartbeat counts.
- Never auto-enable a new GPU or model profile from a notebook registration.
- Never claim a job before moderation, model/license, GPU, storage, and
  isolation gates all pass.
- Never enable the Cloudflare generation flags or deploy this bridge as part
  of a preflight-only change.
- Free Colab availability is not guaranteed and has no universal reset time.

## Current state

- Colab production bridge: not connected.
- Local preflight diagnostic: added; CI must pass.
- Worker loop: not started.
- Queue API / worker API: retain their existing disabled-by-default behavior.
- Generation: remains disabled.
- No migration, secret, public tunnel, paid resource, or deployment was added.
