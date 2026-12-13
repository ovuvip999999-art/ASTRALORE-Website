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
- 800,000,000 bytes default maximum reserved on the native node, configurable with `ASTRA_STORAGE_MAX_RESERVED_BYTES` after checking available disk and backup capacity. The optional SQL compatibility adapter retains its 800,000,000-byte reservation ceiling.
- SHA-256 is stored for each chunk. The manifest digest hashes the ordered chunk digests; it is not the SHA-256 of the concatenated original file.

## Security and recovery
- Metadata RPCs derive ownership from auth.uid(); clients cannot choose another owner.
- Metadata tables are private and inaccessible directly to client roles.
- A SECURITY DEFINER helper validates owner and upload path for each Storage object operation.
- Reservation locks a single guard row so concurrent uploads cannot overbook the application ceiling.
- A chunk retry is accepted only when the stored bytes match the original checksum.
- Upload mutations and stale cleanup are serialized per upload in the core, preventing a cleanup race from leaving a chunk orphaned.
- Startup validates persisted metadata and reconciles the exact reserved-byte total before serving requests.
- The authenticated node bounds its replay-nonce cache; once full, it rejects new requests rather than growing memory without limit.
- Backup verification rejects symbolic links and non-regular filesystem entries throughout the storage tree, preventing backup reads from following unexpected filesystem links.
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
ASTRA_STORAGE_MAX_RESERVED_BYTES=800000000 \
node backend/storage-engine/node-service.mjs
```

The service binds to loopback by default. Put it behind a TLS-terminating reverse proxy for remote access; do not expose the raw HTTP listener to the public internet. The HMAC secret belongs only in the trusted Worker/gateway and the storage-node environment, never in browser code. The signed owner ID must be derived by that trusted gateway from a verified ASTRA user session. Requests have a short timestamp window and per-process nonce replay protection. Use a firewall, backups, disk monitoring and an OS service manager in a real deployment.

The native adapter currently requires one active process per data directory. A force-killed process may leave a lock file; verify the old process is stopped before removing it. Metadata writes use atomic replacement, but production-grade power-loss durability still requires filesystem/disk guarantees and tested backups. The node is a self-hostable first-party service. The Worker now has authenticated routes at `/storage/uploads/:id` for create, chunk upload, resume, complete, download and delete. The Worker verifies the signed-in user, checks `astra_user_plans` and enforces 70,000,000 bytes for Free or 500,000,000 bytes for Premium before creating a reservation. It then signs service-to-service requests with the node secret. The route remains safely unavailable until `ASTRA_STORAGE_NODE_URL` (HTTPS) and `ASTRA_STORAGE_NODE_SECRET` (32+ bytes) are configured in the Worker and a reachable node is actually running. A publicly reachable host and TLS endpoint are still required for a remote Worker to use it.

## Browser attachment integration

- The browser client uploads 5 MiB chunks through the authenticated Worker gateway.
- Upload IDs are retained per signed-in account and local file fingerprint so a retry can resume missing chunks after a network interruption or page reload.
- Reopening a matching upload ID is idempotent and does not reserve the file quota a second time. Reusing an ID with different file metadata is rejected.
- Removing an unsent attachment requests deletion of its native upload. Failed extraction also requests cleanup; the stale-upload sweep remains the recovery path if the node is offline.
- The browser performs an early plan check for usability. The Worker gateway remains authoritative and enforces 70,000,000 bytes for Free and 500,000,000 bytes for Premium.
- Image analysis still uses the existing 3 MB inference-payload cap; the native document upload path does not silently imply that the image inference path supports 500 MB image payloads.

## SQL compatibility adapter safeguards

The optional Supabase adapter migration independently enforces the Free/Premium per-file limits in its reservation RPC. Completion requires every expected chunk hash and every corresponding object to exist. The private metadata schema remains inaccessible directly to authenticated client roles; access is through owner-scoped security-definer RPCs and Storage RLS policies.

CI runs Node storage-engine and browser-client regression tests, plus a disposable PostgreSQL 17 migration test covering plan boundaries, missing-chunk completion, chunk path bounds, private metadata grants and cross-account object isolation.

## Image attachments and large-document retrieval

- Original JPG, PNG and WEBP files are stored unchanged in native ASTRA storage when the node is available, using the same plan-enforced 70 MB Free / 500 MB Premium upload path as documents.
- The browser creates a separate bounded JPEG preview (maximum 2.8 MB, with a 2,048-pixel long edge) for AI inference. The original is not recompressed or replaced. Very high-pixel images are rejected before canvas processing to reduce browser-memory risk.
- Images larger than 10 MB require the native node. Small images retain the existing compatibility path if native storage is offline.
- Conversation history stores the owner-scoped native upload ID with the attachment marker. When a conversation is reopened, ASTRA retrieves the original through the authenticated Worker gateway and rebuilds only the bounded display preview; the stored original remains unchanged. If storage is unavailable, the chat keeps the attachment record and reports that restoration could not complete.
- Deleting a conversation also requests deletion of every referenced native original using the signed-in account. The UI distinguishes complete cleanup from cases where stored originals still need cleanup.
- PDF text extraction now supports up to 120 pages and 250,000 extracted characters. OCR remains limited to the first 12 pages when a PDF text layer is unreadable; the UI keeps that limitation visible rather than implying every scanned page was processed.
- The Worker accepts up to 250,000 extracted document characters and continues to select relevant sections for the model context instead of placing the entire document into every prompt.

## Offline backup, restore and health checks

The native node exposes an authenticated `GET /health` endpoint with uptime, configured reservation ceiling and filesystem total/free/available bytes. The service-to-service client exposes this as `client.health()`; the health response is not a public unauthenticated endpoint.

The dependency-free `backup.mjs` utility verifies metadata totals and SHA-256 hashes for available chunk objects before and after copying. It refuses to back up a live data directory (the service lock file must be absent), rejects symbolic links and non-regular entries anywhere in the storage tree, refuses overwrites, and restores only into a new destination:

```sh
node backend/storage-engine/backup.mjs verify /srv/astra-storage/data
node backend/storage-engine/backup.mjs backup /srv/astra-storage/data /srv/astra-storage-backups/backup-YYYYMMDD
node backend/storage-engine/backup.mjs restore /srv/astra-storage-backups/backup-YYYYMMDD /srv/astra-storage/restored-data
```

Stop the storage service before backup or restore. Keep backups on a separate persistent disk or offline medium, restrict access because they contain users' original files, and periodically perform a restore test. The utility does not upload backups to a third-party service or provide off-site storage by itself.

### Optional daily Linux backup schedule

The repository includes a systemd oneshot service and daily timer. Install the repository under `/opt/astra` or adjust the service's `ExecStart`, then create `/etc/astra-storage-backup.env`:

```sh
ASTRA_STORAGE_SERVICE=astra-storage-node.service
ASTRA_STORAGE_DATA_DIR=/var/lib/astra-storage
ASTRA_STORAGE_BACKUP_DIR=/var/backups/astra-storage
ASTRA_STORAGE_BACKUP_RETENTION_DAYS=14
NODE_BIN=/usr/bin/node
```

Keep `ASTRA_STORAGE_BACKUP_DIR` outside the live data directory and preferably on a separate disk. Install and enable the schedule:

```sh
sudo install -m 0750 backend/storage-engine/backup-scheduler.sh /opt/astra/backend/storage-engine/backup-scheduler.sh
sudo install -m 0644 backend/storage-engine/astra-storage-backup.service /etc/systemd/system/
sudo install -m 0644 backend/storage-engine/astra-storage-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now astra-storage-backup.timer
sudo systemctl start astra-storage-backup.service
sudo systemctl status astra-storage-backup.timer
```

The scheduled script briefly stops the configured storage service, verifies and copies the data, prunes only matching `astra-storage-*` backup directories older than the configured retention period, then restarts the service. This causes a short storage maintenance window. The service unit runs as root so it can control systemd; protect the environment file and backup disk. A daily local backup is not an off-site backup—keep a separate offline copy for disaster recovery.


## Windows local development mode (no public hosting)

For the laptop-only development workflow, run the PowerShell launcher from the repository root:

\`\`\`powershell
.\backend\storage-engine\start-dev-windows.ps1
\`\`\`

Requirements: Node.js 22 or newer. The launcher:
- Stores development data under \`%LOCALAPPDATA%\\ASTRA\\storage\\dev-data\` by default, so stopping the process does not delete files.
- Generates a fresh 32-byte service secret in memory for each run and restores the caller's previous environment variables on exit.
- Binds only to \`127.0.0.1\`; it does not create a Cloudflare Tunnel, change firewall rules, or expose a public endpoint.
- Uses a 500,000,000-byte default reservation ceiling for local development. Set \`ASTRA_STORAGE_MAX_RESERVED_BYTES\` before launch to choose a different ceiling, after checking free disk space and backup capacity.
- Keeps the storage process in the PowerShell window. Press \`Ctrl+C\` to stop it cleanly; the data directory remains on disk for the next run.

This mode is for local development and tests only. The remote Cloudflare Worker cannot reach a laptop's loopback address, and this launcher intentionally does not configure a tunnel or Worker secrets. It does not make ASTRA uploads available to real remote users. Never expose the raw HTTP service to the internet. For real users, a separate always-on host with persistent disk, HTTPS, firewalling and tested backups is required.
