# ASTRA Colab Worker Bridge — Compatibility Decision

Date: 1 December 2026
Branch: `feature/astra-creative-skills`

## Decision

Do not connect a free Colab notebook to ASTRA's production queue until the
runtime passes the exact production Docker/GPU sandbox preflight. Do not weaken
that boundary merely to make a Colab session appear online.

## Existing production path

The worker composition root (`worker_process.py` /
`worker_bootstrap.py`) requires:

- A registered host ID and stable NVIDIA GPU UUID.
- An authenticated HTTPS worker API endpoint and short-lived worker identity.
- A verified model manifest, immutable model revision, artifact checksums,
  and owner-reviewed applicable license.
- A pinned Docker runtime image, reachable Docker daemon, NVIDIA GPU passthrough,
  and a host-local shared GPU launch lock.
- A ready moderation provider and private Supabase asset storage.
- A fresh server-side GPU observation and an enabled, benchmark-approved
  GPU/model resource profile before the atomic GPU claim can succeed.

The Colab setup script installs Python, PyTorch/CUDA and Diffusers. It does not
prove that Colab can run the production Docker GPU sandbox, register an
owner-approved GPU, or satisfy the other production dependencies.

The notebook experiment remains fixed-prompt/local-only; it does not use the
production queue, moderation pipeline, private asset storage, or worker API.

## Implemented enrollment and presence protocol

Repository code now includes:

- One-time, short-lived enrollment codes bound to an already approved GPU.
- Session tokens stored as hashes in Supabase; the raw token is returned only
  once to the worker at enrollment.
- Server-side heartbeat with a 20-second client interval and 75-second
  online/freshness boundary.
- Maximum 12-hour session lifetime and server-side revocation/expiry checks.
- Optional ephemeral worker API authentication, disabled by default.
- Owner-assigned `internal` or `public` request origin copied from the
  enrollment code into the session; the worker cannot choose its own origin.
- Exact host/GPU binding and fresh, enabled, non-quarantined GPU checks on
  every ephemeral worker API authentication.

The protocol is present in the repository and covered by automated tests. Its
SQL migrations (0024 and 0025) are applied to the connected ASTRALORE Supabase
project. The project installs pgcrypto in `extensions`, while the original
0024/0025 enrollment-code functions omitted that schema from their restricted
search path. The original enrollment RPC also had an ambiguous `expires_at`
reference because that name is an output column. Follow-up migration 0029
qualifies both the pgcrypto calls and the enrollment-table reference. Do not
issue an enrollment code until 0029 is applied. No GPU has been registered, and no
live worker has enrolled or sent a heartbeat.

See `ASTRA-EPHEMERAL-WORKER-ENROLLMENT-RUNBOOK.md` for migration order,
owner approval prerequisites, one-time code issuance, and worker setup.

## Read-only Colab diagnostic

`colab_worker_preflight.py` invokes the same production worker composition
root only after checking Colab, NVIDIA tooling and Docker CLI availability.
It does not start the worker loop, claim jobs, load an inference model, upload
media, or enable generation. A passing local preflight is still not a live
connection: remote registration remains `not_verified` until an authenticated
server-side heartbeat is confirmed.

Run from this directory:

```bash
python colab_worker_preflight.py
```

A missing Docker CLI, daemon, NVIDIA container runtime, immutable model
runtime, moderation provider, or private storage blocks the production worker.
A failed preflight is a compatibility result, not permission to bypass the
sandbox.

## Stop conditions

- Never mark Colab online from a notebook-local boolean or CUDA check alone.
- Never auto-enable a new GPU or model profile from notebook registration.
- Never claim jobs before moderation, model/license, GPU, storage, and
  isolation gates all pass.
- Never enable Cloudflare generation flags or deploy this bridge as part of a
  preflight-only change.
- Never create a public unauthenticated tunnel or place long-lived service
  credentials in a notebook.
- Free Colab availability is not guaranteed and has no universal reset time.

## Current state

- Repository enrollment/presence/auth integration: implemented and CI-tested.
- SQL migrations 0001–0027: applied and recorded in live Supabase.
- GPU inventory: empty; no owner-approved GPU or model profile exists.
- Colab Docker/GPU sandbox compatibility: not verified; likely blocker on a
  normal free runtime until preflight proves otherwise.
- Authenticated live heartbeat: not tested.
- Worker loop and queue claims: not started.
- Image/video generation: remains disabled.
- No enrollment secret has been issued, no public tunnel or paid resource has
  been created, and no worker/generation deployment has been enabled.
