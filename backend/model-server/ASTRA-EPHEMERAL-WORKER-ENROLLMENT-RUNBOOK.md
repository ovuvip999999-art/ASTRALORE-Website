# ASTRA Ephemeral Worker Enrollment — Operator Runbook

Date: 3 December 2026
Branch: `feature/astra-creative-skills`

## Current status

The repository contains the short-lived enrollment, heartbeat, and worker API
authentication path. Migrations 0001–0027 and the later allowance/plugin/
connected-app migrations are recorded in the connected ASTRALORE Supabase
project. The project has `pgcrypto` installed in the `extensions` schema.
Migrations 0024/0025 created the presence/auth tables and RPCs, but their
enrollment-code functions used unqualified pgcrypto calls while restricting
`search_path` to `public, pg_temp`. Migration 0029 corrects these calls to
`extensions.gen_random_bytes` and `extensions.digest`, and qualifies the
`expires_at` enrollment-table column to avoid collision with the RPC's output
column. **Do not issue enrollment codes or connect an ephemeral worker until
migration 0029 has been applied and verified.** The live GPU inventory is still empty: no GPU has been
registered or owner-enabled, no model profile has been approved, no enrollment
code has been issued, and no worker has connected. Generation remains disabled.

## Required database order

Apply these migrations in order in the intended Supabase project's SQL
migration workflow, after reviewing the diff and taking the normal database
backup:

1. `backend/migrations/0024_astra_ephemeral_worker_presence.sql`
2. `backend/migrations/0025_astra_ephemeral_worker_api_auth.sql`
3. `backend/migrations/0029_astra_worker_enrollment_pgcrypto_schema.sql` (after the existing migration chain)

Do not apply only 0025. It depends on the tables and constraints created by
0024 and the GPU inventory introduced by migration 0015.

After applying, verify that these RPCs exist and are service-role-only:

- `astra_create_worker_enrollment_code` (three-argument legacy internal form
  and four-argument origin-bound form)
- `astra_enroll_ephemeral_worker`
- `astra_worker_presence_heartbeat`
- `astra_get_ephemeral_worker_presence`
- `astra_authenticate_ephemeral_worker`

The live database contains the enrollment and API-auth tables and RPCs, but
code issuance remains blocked until migration 0029 corrects the pgcrypto schema
qualification. A migration being recorded does not prove a GPU host can enroll:
that requires an owner-approved inventory row and a fresh server-side GPU
observation.

## GPU approval prerequisites

A GPU must already exist in `public.astra_gpu_devices`. New inventory records
default to `enabled = false`; publishing an observation does not enable them.
Before owner approval, verify the exact GPU UUID, model, VRAM, driver, host
identity, Docker sandbox capability, and model/runtime benchmark and license
evidence. Only the project owner should enable a reviewed device/profile.

The GPU observation must be fresh (within 30 seconds) when an enrollment code
is issued and when it is redeemed. A stale observation, disabled device, or
quarantined device blocks enrollment.

## Issue a one-time enrollment code

Only after migration 0029 is applied and the owner has approved the exact GPU,
use the Supabase SQL editor under an appropriately privileged
operator account. For the public ASTRALORE generation queue, the owner can
issue a 10-minute, public-origin code with:

```sql
select public.astra_create_worker_enrollment_code(
  p_host_id := 'OWNER_APPROVED_HOST_ID',
  p_gpu_uuid := 'GPU-OWNER_VERIFIED_UUID',
  p_ttl_seconds := 600,
  p_request_origin := 'public'
) as enrollment_code;
```

For internal-only work, use `p_request_origin := 'internal'`. The worker
cannot choose or change this value; it is copied from the one-time code into
the session. The returned code is a bearer secret: reveal it only to the
intended worker session, never commit it, log it, paste it into a public issue,
or put it in a shared notebook. It expires after 10 minutes and can be used
once.

## Worker startup requirements

The worker process needs the complete existing production configuration:
private HTTPS worker API URL, one-time enrollment code, observed GPU UUID,
verified model manifest and artifacts, immutable Docker runtime image,
NVIDIA Docker passthrough, shared host-local GPU launch lock, ready moderation
provider, private Supabase asset storage, worker identity, and output
directory. The enrollment code is exchanged at startup for a short-lived
session token; the code is removed from the process environment afterward.

Set `ASTRA_WORKER_PRESENCE_API_ENABLED=true`,
`ASTRA_WORKER_API_ENABLED=true`, and
`ASTRA_EPHEMERAL_WORKER_AUTH_ENABLED=true` only in the private model-server
environment after reviewing the applied schema and endpoint configuration.
These settings do not by themselves enable queue creation or generation.

The worker must first pass local production composition and an authenticated
presence heartbeat. Every worker API request revalidates the session against
a recent heartbeat, session expiry/revocation, and currently approved/fresh
GPU inventory. Presence does not approve a model, bypass moderation, or grant
a GPU reservation.

## Colab compatibility stop condition

Run `python colab_worker_preflight.py` from this directory. It is read-only.
A missing Docker CLI, Docker daemon, NVIDIA container runtime, immutable model
runtime, or other production dependency blocks the worker. Do not bypass the
Docker sandbox, expose a public unauthenticated tunnel, or mark Colab online
based on a local CUDA check. Free Colab sessions are ephemeral and have no
guaranteed reset schedule.

If the free Colab runtime cannot satisfy the production Docker/GPU sandbox,
it remains a local experiment environment. Use a compatible supervised GPU
host for production rather than weakening the security boundary.

## Explicitly not done

- Supabase migrations 0001–0027 and later allowance/plugin/connected-app migrations are recorded.
- Migration 0029 is pending; enrollment-code issuance must remain blocked until it is applied.
- No GPU inventory row or model profile has been created or enabled.
- No enrollment code or long-lived secret has been issued.
- No Colab session has enrolled or sent a heartbeat.
- No job has been claimed and no media has been generated.
- No Cloudflare generation flags have been enabled and no deployment has
  occurred.
