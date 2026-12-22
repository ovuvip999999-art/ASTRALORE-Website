# ASTRA RunR execution bridge

## Scope

This is an optional execution provider for ASTRA's existing durable queue. It does not replace queue admission, leases, fairness, cancellation, retries, callbacks, or private artifact storage.

The bridge accepts the same authenticated job envelope as the existing isolated runner, resolves the RunR tenant scope supplied by ASTRA's trusted dispatcher, and executes the allowlisted Node 22 build/test task inside a disposable RunR sandbox.

## Security boundaries

- ASTRA's dispatcher resolves user_id to an active RunR tenant using the private astra_runr_tenant_map table. The client never supplies a tenant ID.
- The bridge accepts jobs only with ASTRA_RUNNER_TOKEN and validates the callback host/path and signed source host using the existing runner contract.
- The RunR platform API key exists only in the bridge process. It is never sent into a sandbox or returned to ASTRA's browser.
- Each RunR request includes X-Tenant-ID. RunR applies organization-scoped authorization and quotas.
- Sandboxes use the Node.js 22 runtime, no network, read-only root, sandbox_class auto, 500m CPU, 512 MiB memory, 256 MiB disk, 64 PIDs, and a 10-minute TTL.
- Project dependencies are rejected in this offline lane. Only allowlisted build/test scripts are executed.
- Source artifacts are size-checked and SHA-256 verified. Output files are path-checked, capped, packaged as ZIP, checksummed, and uploaded using ASTRA's one-time private-storage upload token.
- Sandboxes are deleted in a finally block. RunR's own TTL/idle reaper remains a second cleanup boundary.
- The bridge has a bounded in-process concurrency setting. ASTRA's durable queue remains the authoritative global and per-user admission controller.

## Required RunR setup before activation

RunR is self-hosted; this bridge does not provide a hosted RunR cluster.

1. Install RunR with its multi-tenant edition and Sandbox API enabled.
2. Provision a separate RunR tenant for each ASTRA account. Do not map multiple ASTRA accounts to one shared tenant.
3. Assign each tenant to a region with gVisor or Kata isolation installed. Do not enable runc for ASTRA workloads.
4. Set explicit per-tenant sandbox quotas, including a finite monthly sandbox-seconds limit, max concurrent sandboxes, and CPU/memory ceilings. Do not leave the monthly seconds limit unlimited for public use.
5. Insert the ASTRA account ID and RunR tenant ID into astra_runr_tenant_map with status active only after the tenant and its quotas have been verified.
6. Deploy this bridge on a persistent Linux service that can reach the RunR API and ASTRA's callback/storage endpoints. Restrict inbound access to ASTRA's dispatcher and use TLS.
7. Store the following secrets only in the bridge service's secret manager/environment: ASTRA_RUNNER_TOKEN, ASTRA_RUNR_API_KEY. Configure ASTRA_RUNR_API_URL, ASTRA_CALLBACK_HOSTS, ASTRA_RUNR_RUNNER_AUTOSTART=true, PORT, and a conservative ASTRA_RUNR_RUNNER_MAX_CONCURRENCY.
8. Configure the ASTRA Worker with ASTRA_EXECUTION_PROVIDER=runr and ASTRA_EXECUTION_RUNNER_URL pointing to the bridge. Keep ASTRA_EXECUTION_QUEUE_ENABLED and ASTRA_EXECUTION_RUNNER_READY false until end-to-end, isolation, quota, failure-recovery, and load tests pass.

The RunR API key must be a platform-level service credential capable of operating in the provisioned tenants. Treat it as highly privileged, rotate it, restrict network access to the bridge, and never mount it in the sandbox.

## Automatic tenant provisioning

The follow-on preview implementation provisions one RunR tenant per ASTRA account just in time, when the user explicitly approves their first supported build/test request. It reserves a private mapping row with a deterministic tenant slug and short lease, creates or recovers the remote tenant, assigns the configured region, applies finite per-tenant sandbox quotas, and activates the mapping only after all steps succeed. It does not create idle tenants for every signup. See RUNR-TENANT-PROVISIONING.md for required preview configuration and retry behavior.

## Current state

Implemented in this development PR:
- RunR REST client with tenant-scoped headers and a fixed sandbox profile.
- Private ASTRA account-to-RunR tenant mapping lookup.
- RunR bridge worker with source verification, sandbox creation, bounded command execution, output collection/ZIP packaging, private upload, callbacks, heartbeats, and cleanup.
- Mocked contract and lifecycle tests.

Not yet done:
- No RunR cluster or persistent bridge host has been provisioned.
- No ASTRA account has been mapped to a real RunR tenant.
- Automatic tenant provisioning is implemented as preview code only; its additive migration is not applied and no RunR platform credentials or region are configured.
- The tenant-map migration has not been applied to the development database.
- No live RunR end-to-end test, load test, security assessment, or capacity test has run.
- The active provider remains gVisor; execution readiness flags remain disabled.
- This PR does not claim support for lakhs of concurrent builds or free public compute.
