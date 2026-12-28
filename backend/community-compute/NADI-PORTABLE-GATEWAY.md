# Portable NADI gateway (operator preview)

## Status and scope
This is the first provider-neutral, self-hostable gateway implementation. It is a **synthetic benchmark gateway only**. It has no Nova chat dispatch, no user inference route, no Stars reservation/refund integration, no consent-receipt validation, and no signed gateway directory. Do not advertise it as a production inference service.
It replaces Cloudflare-specific hosting in the architecture, but does not make Cloudflare Workers part of the public topology. The old Worker implementation remains dormant reference code.

## Runtime

- Node.js 22.5 or newer for the built-in node:sqlite module (Node 26 is recommended).
- A writable local filesystem for the SQLite database.
- A TLS reverse proxy in front of the gateway for any remote operator or worker access.
- Two independent random secrets: NADI_ADMIN_TOKEN and NADI_MASTER_KEY, each at least 32 characters. Never reuse them.

The server binds to 127.0.0.1 by default. It intentionally does not terminate public TLS itself.

## Start locally on Windows PowerShell

Generate two independent secrets in the current PowerShell process (keep them private; do not paste them into chat or commit them):

```powershell
$env:NADI_ADMIN_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:NADI_MASTER_KEY = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:NADI_DB_PATH = Join-Path $PWD "nadi-gateway.sqlite"
$env:PORT = "8789"
node backend/community-compute/gateway-server.mjs
```

The process prints only its bind address and benchmark-only status. The database contains encrypted worker HMAC secrets. Back up the database and master key separately; losing the master key makes stored worker secrets unrecoverable. Restrict filesystem permissions on both.

Health check:

```powershell
Invoke-RestMethod http://127.0.0.1:8789/healthz
```

The health response reports dispatchEnabled: false.

## Reverse proxy requirements

For a remote worker operator, configure a separately operated HTTPS reverse proxy that forwards to 127.0.0.1:8789. Require TLS 1.2+, cap request bodies at 12 KB, apply connection and request rate limits, and do not expose the Node listener directly to the public network. The gateway does not trust forwarded identity headers and does not perform arbitrary outbound fetches.
The operator is responsible for patching the host, firewalling the database file, monitoring disk space, rotating credentials, and keeping the reverse proxy and DNS available. A single SQLite process is not a multi-node shared database.

## Benchmark worker provisioning

Use an administrator-only HTTPS request:

```http
POST /v1/admin/workers
Authorization: Bearer <NADI_ADMIN_TOKEN>
Content-Type: application/json
```

```json
{
  "workerId": "worker-unique-id",
  "secret": "<unique-random-worker-secret>",
  "models": [
    {
      "id": "operator/model-name",
      "revision": "sha256:<64-lowercase-hex-digest>"
    }
  ]
}
```

The worker secret must be generated uniquely for that worker and delivered to its operator through a secure channel. Provision only an operator-approved host with a real local model runtime. The gateway encrypts the secret using AES-256-GCM before persisting it; provisioning never returns the secret.

Revocation:

```http
POST /v1/admin/workers/worker-unique-id/revoke
Authorization: Bearer <NADI_ADMIN_TOKEN>
```

Revocation blocks further worker polls and results.

## Shared conformance tests

gateway-conformance.mjs exports registerNadiGatewayConformanceSuite. Gateway implementations can run the same behavioral contract by supplying a fresh createHarness() that returns { gateway, store }.

The suite checks:

- health reports that dispatch is disabled;
- administrator authentication and one-time worker enrollment;
- signed benchmark challenge, atomic claim, and model/challenge-bound result;
- single-use nonces and replay rejection;
- exact idempotent retry of the same signed result;
- worker revocation;
- exact model revision enforcement.

The SQLite integration tests additionally check encrypted-secret round trips, durable revocation, and atomic nonce uniqueness. Run the targeted tests with:

```powershell
node --test backend/community-compute/gateway-core.test.mjs
```

## CI validation

The ASTRA engine workflow runs syntax checks for the portable gateway modules and executes the reusable conformance suite plus SQLite integration tests on this branch. A green CI result validates these automated checks only; it does not demonstrate a live operator deployment or public capacity.

## Durability and scaling limits

The SQLite adapter uses WAL mode, foreign keys, a busy timeout, and BEGIN IMMEDIATE transactions for nonce insertion, challenge claims, and result completion. It is designed for one Node.js gateway process per database file. Do not mount the same SQLite file across multiple hosts or run multiple independent writers against a network filesystem.
Federation requires multiple separately operated gateway nodes, each with its own database and worker pool. The signed directory, cross-node admission policy, observability aggregation, and load-balancing control plane are not implemented in this milestone. No capacity or concurrency target is claimed.

## Security boundaries

- Only synthetic benchmark prompts are accepted.
- No inference route exists; unknown /v1/inference requests return 404.
- No ASTRA user identity, Stars credentials, private memory, connected-app data, system/developer instructions, or privileged tool credentials are stored or sent.
- Worker HMAC secrets are encrypted at rest and never returned by the API.
- All worker messages are HMAC-authenticated, timestamp checked, and nonce protected.
- Result completion is bound to the worker, exact model revision, challenge ID, and challenge index.
- An HMAC authenticates possession of a shared secret; it does not prove hardware identity, model honesty, or physical execution.
- A green test run is not a live worker benchmark or proof of public-scale capacity.

Do not enable Nova prompt dispatch, add user payload routes, or enroll community workers for public inference until the separate consent, Stars authorization/refund, signed-directory, model/tokenizer, isolation, and sustained load-test gates are implemented and approved.
