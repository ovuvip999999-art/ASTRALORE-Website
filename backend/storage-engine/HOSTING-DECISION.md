# ASTRA Storage Hosting Decision

**Reviewed:** 2026-12-13  
**Scope:** Zero-cost hosting for the existing ASTRA Storage Engine. This is a planning note, not a deployment or provider activation.

## Current implementation

ASTRA's native storage node is a first-party Node.js service that writes immutable chunks and metadata to a persistent local filesystem. The Worker gateway currently routes storage requests to that native node and requires:

- An HTTPS `ASTRA_STORAGE_NODE_URL`.
- A service secret of at least 32 bytes.
- A continuously reachable Node.js process with a persistent disk.
- Backups and an operator-controlled recovery process.

The repository also contains an optional Supabase Storage adapter and a migration for a private `astra-storage-core` bucket. The adapter writes 5 MiB chunks. However, the current Worker gateway is wired to the native node client; the Supabase adapter is not a ready-to-use hosted fallback. It would need an explicitly reviewed gateway integration, migration application, and end-to-end tests.

## Free-tier options checked

| Option | Useful allowance / behaviour | ASTRA assessment |
|---|---|---|
| Render Free Web Service | Free services spin down after 15 minutes without inbound traffic. Their filesystem is ephemeral; changes are lost on restart, redeploy, or spin-down. Free services cannot attach persistent disks. | **Not suitable** for native ASTRA file storage. |
| Supabase Free Storage | 1 GB total storage; global maximum object size is 50 MB; Free plan includes 5 GB cached and 5 GB uncached egress. | **Possible optional compatibility provider**, not independent hosting. ASTRA's 5 MiB chunks fit the per-object cap and can represent a larger logical file, but total stored data remains limited to 1 GB and usage/egress limits apply. The existing adapter is not yet wired into the Worker gateway. |
| Self-hosted native node | Uses ASTRA's own storage engine and persistent disk. | **Best architectural fit**, but requires an always-on machine and a persistent disk. No suitable no-cost host has been provisioned. |

## Decision

1. Keep the native storage engine as ASTRA's canonical provider-independent storage layer.
2. Do not use Render Free for user originals.
3. Do not claim the Supabase adapter is active. It is only a possible temporary compatibility path if the owner explicitly accepts the external storage dependency and its 1 GB shared quota.
4. Do not provision a paid resource, add billing, deploy a public storage endpoint, or change production secrets as part of this work.
5. Keep production uploads unavailable until a persistent host/provider is selected, configured securely, and tested end to end.

## Official references

- Supabase Storage upload limits: https://supabase.com/docs/guides/storage/uploads/file-limits
- Supabase Storage pricing and quotas: https://supabase.com/docs/guides/storage/pricing
- Supabase bandwidth and egress: https://supabase.com/docs/guides/storage/serving/bandwidth
- Render Free instance limitations: https://render.com/docs/free
- Render persistent disks: https://render.com/docs/disks
