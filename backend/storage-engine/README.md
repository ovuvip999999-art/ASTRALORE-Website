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
- Incomplete uploads retain their reservation until safely aborted. A stale-upload cleanup worker remains to be implemented.

## Status
The in-memory adapter is test-only. The native adapter is implemented and covered by CI tests, but is not yet wired to the Worker or hosted on a persistent ASTRA-controlled machine. It currently requires a single Node.js process and a persistent local disk; an exclusive lock prevents concurrent processes from opening the same data directory. If the process is force-killed, an operator must verify that it is stopped before removing the stale lock file. Do not point it at ephemeral serverless storage. The Supabase adapter remains optional compatibility code. No production deployment, live migration, or billing change is included.
