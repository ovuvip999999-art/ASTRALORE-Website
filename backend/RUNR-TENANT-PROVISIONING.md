# ASTRA automatic RunR tenant provisioning

## Behavior

ASTRA provisions a dedicated RunR tenant just in time, when a signed-in user explicitly approves their first supported build or test request and the RunR provider is enabled. It does not create idle tenants for every signup. This avoids consuming RunR tenant and region allocations for accounts that never use isolated execution. Later requests reuse the active mapping.

The provisioner reserves the ASTRA account mapping with a deterministic slug and short database lease; recovers an existing remote tenant by slug after interrupted requests; creates the tenant in RunR central context; assigns a configured platform region with finite CPU and memory quotas; applies finite per-tenant Sandbox API quotas; and activates the private mapping only after all steps succeed.

The RunR platform token is used only by the ASTRA Worker. It must be a platform administrator credential with tenant, region-assignment, and sandbox-quota permissions. It is never passed to the runner or sandbox. No tenant header is sent for central tenant-management operations. Clients cannot choose the RunR tenant ID.

## Required preview configuration

Set these only as preview Worker secrets/variables after a RunR platform is actually available:

- ASTRA_RUNR_API_URL: HTTPS RunR API origin.
- ASTRA_RUNR_API_KEY: central platform API token; never commit it or expose it in browser code.
- ASTRA_RUNR_REGION_ID: existing platform region with Sandbox API enabled and Kata/gVisor installed.
- ASTRA_RUNR_REGION_CPU_QUOTA_M: optional tenant-specific region CPU ceiling (default 0, meaning no per-tenant region reservation).
- ASTRA_RUNR_REGION_MEMORY_QUOTA_MB: optional tenant-specific region memory ceiling (default 0, meaning no per-tenant region reservation).
- ASTRA_RUNR_MAX_SANDBOX_SECONDS_MONTH: finite monthly sandbox-seconds limit (default 3600).
- Optional ASTRA_RUNR_MAX_CONCURRENT (default 1), ASTRA_RUNR_SANDBOX_MAX_CPU_M (default 500), and ASTRA_RUNR_SANDBOX_MAX_MEMORY_MB (default 512).

RunR treats a region quota of 0 as no tenant-specific region ceiling. The default avoids reserving a fixed block of cluster capacity for every registered account. Actual per-tenant sandbox consumption remains bounded by the finite Sandbox API quotas (default one concurrent sandbox, 500m CPU, 512 MiB memory, and 3,600 sandbox-seconds per month), while RunR's region admission still enforces real cluster capacity. If nonzero region ceilings are configured, each must be at least as large as the corresponding per-sandbox ceiling and must be planned against measured region capacity.

## Failure and recovery

A mapping remains provisioning until the remote tenant, region assignment, and sandbox quota are configured. A short lease prevents concurrent first-use requests from provisioning the same account. The deterministic slug allows a retry to recover a tenant created by a previous request that timed out before storing its RunR ID. Expired leases can be reclaimed. Region assignments are checked before adding; quotas are applied as an update. Failures release the lease, record a bounded error code, and never activate an incomplete mapping.

The current recovery fallback searches the documented platform tenant list for the deterministic slug. At very large tenant counts, a RunR-side slug lookup or idempotency endpoint should replace list scanning if available.

## API contract

Uses RunR documented routes: GET/POST /api/tenants with create body {name, slug}; GET/POST /api/tenants/{tenant}/regions with {region_id, cpu_quota_m, memory_quota_mb}; PUT /api/sandbox-quotas/{tenantId} with finite max_concurrent, max_cpu_m, max_memory_mb, max_sandbox_seconds_month, max_pool_size, and allowed_classes.

## Current boundary

Code and mocked validation only. This does not create a RunR cluster, region, account, tenant, or paid resource. Review and apply the additive migration manually to the separate development Supabase project. Execution queue and runner readiness flags remain false until a live preview RunR environment, tenant isolation, quota enforcement, lifecycle recovery, and load tests pass.
