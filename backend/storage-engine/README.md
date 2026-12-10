# ASTRA Storage Engine

ASTRA owns the logical storage system. Physical storage is isolated behind replaceable adapters.

## Layers
- Core: upload lifecycle, chunk validation, streaming reads, SHA-256 checks per chunk, abort and deletion.
- Metadata adapter: durable owner-scoped records and atomic global quota reservations.
- Object adapter: chunk object operations.
- Native adapter: first-party Node.js filesystem adapter with persistent metadata and immutable chunk objects; no third-party storage SDK or remote storage service.
- Supabase adapter: optional compatibility provider, not a core dependency. Replacing it does not require rewriting the core.
- SQL migration: private metadata tables, atomic quota RPCs, private chunk bucket and owner-scoped policies.

## Defaults
- 5 MiB per chunk; 500,000,000 bytes per logical file.
- 800,000,000 bytes maximum reserved across the app.
- SHA-256 is stored for each chunk. The manifest digest hashes the ordered chunk digests; it is not the SHA-256 of the concatenated original file.

## Security and recovery
- Metadata RPCs derive ownership from auth.uid(); clients cannot choose another owner.
- Metadata tables are private and inaccessible directly to client roles.
- A SECURITY DEFINER helper validates owner and upload path for each Storage object operation.
- Reservation locks a single guard row so concurrent uploads cannot overbook the application ceiling.
- A chunk retry is accepted only when the stored bytes match the original checksum.
- Upload mutations and stale cleanup are serialized per upload in the core, preventing a cleanup race from leaving a chunk orphaned.
- Startup validates persisted metadata and reconciles the exact reserved-byte total before serving requests.
- Incomplete uploads retain their reservation until safely aborted. The native service runs a periodic stale-upload cleanup sweep; cleanup marks records before deleting objects and retains reservations when deletion fails, so retries remain safe.

## Status
The in-memory adapter is test-only. The native adapter and authenticated Worker gateway are implemented and covered by CI tests, but the node is not hosted on a persistent ASTRA-controlled machine. It currently requires a single Node.js process and a persistent local disk; an exclusive lock prevents concurrent processes from opening the same data directory. If the process is force-killed, an operator must verify that it is stopped before removing the stale lock file. Do not point it at ephemeral serverless storage. The Supabase adapter remains optional compatibility code. No production deployment, live migration, or billing change is included.


## First-party native storage node

The standalone service is implemented in `node-service.mjs` and uses only Node.js built-ins plus the ASTRA storage core. It exposes an authenticated HTTP API for create, chunk upload, resume, complete, download and delete. It periodically sweeps abandoned uploads (default age: 24 hours). The native data directory contains `metadata.json` and immutable chunk objects.

Run it with Node.js 22 or newer:

```sh
ASTRA_STORAGE_DATA_DIR=/srv/astra-storage/data \
ASTRA_STORAGE_NODE_SECRET='replace-with-a-random-secret-of-at-least-32-bytes' \
ASTRA_STORAGE_NODE_HOST=127.0.0.1 \
ASTRA_STORAGE_NODE_PORT=8788 \
node backend/storage-engine/node-service.mjs
```

The service binds to loopback by default. Put it behind a TLS-terminating reverse proxy for remote access; do not expose the raw HTTP listener to the public internet. The HMAC secret belongs only in the trusted Worker/gateway and the storage-node environment, never in browser code. The signed owner ID must be derived by that trusted gateway from a verified ASTRA user session. Requests have a short timestamp window and per-process nonce replay protection. Use a firewall, backups, disk monitoring and an OS service manager in a real deployment.

The native adapter currently requires one active process per data directory. A force-killed process may leave a lock file; verify the old process is stopped before removing it. Metadata writes use atomic replacement, but production-grade power-loss durability still requires filesystem/disk guarantees and tested backups. The node is a self-hostable first-party service. The Worker now has authenticated routes at `/storage/uploads/:id` for create, chunk upload, resume, complete, download and delete. The Worker verifies the signed-in user, checks `astra_user_plans` and enforces 70,000,000 bytes for Free or 500,000,000 bytes for Premium before creating a reservation. It then signs service-to-service requests with the node secret. The route remains safely unavailable until `ASTRA_STORAGE_NODE_URL` (HTTPS) and `ASTRA_STORAGE_NODE_SECRET` (32+ bytes) are configured in the Worker and a reachable node is actually running. A publicly reachable host and TLS endpoint are still required for a remote Worker to use it.
