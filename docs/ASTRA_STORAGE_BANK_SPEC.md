# ASTRA Storage Bank — Architecture and Implementation Specification

Status: phased implementation in progress
Branch: feature/astra-local-storage-bank
Product direction: local-first storage; no Premium storage tier; no automatic paid cloud dependency.

## 1. Product contract

- Target logical quota: 2,000,000,000 bytes (2 GB decimal) per admitted user.
- Maximum individual file: 70,000,000 bytes (70 MB decimal).
- Storage is free to the user. ASTRA must never silently create paid infrastructure usage.
- ASTRA never automatically deletes user files.
- The quota is an entitlement, not proof that a device has enough free space. Activate it only after user authorization and a capacity check where the platform exposes reliable information. Where capacity cannot be measured, explain the limitation and require user confirmation.
- The user explicitly selects and authorizes the storage location. ASTRA must not silently scan unrelated folders or use device storage without consent.
- Existing cloud files remain intact. Migration is opt-in and non-destructive until copies are verified.

## 2. Backup contract

- The initial backup destination is a separate user-owned folder named "ASTRA Storage Bank Backup" on the same device, created beside "ASTRA Storage Bank" inside the user-selected parent folder.
- The backup may require up to another 2 GB of local capacity. The logical quota does not guarantee that the device has this physical space.
- Every new save is copied to the backup folder and read back for SHA-256 verification. If the backup write or verification fails, retain the primary file and report "backup pending"; never claim that both copies are verified.
- Label this feature "same-device backup". It is not independent disaster recovery and does not protect against device loss, theft, disk failure, ransomware, or filesystem corruption affecting both folders.
- Never silently overwrite an existing backup file. A collision or stale backup must be surfaced for explicit resolution.

## 3. Architecture

### Platform-neutral StorageProvider contract

Required operations:
- requestAccess(): ask the user to select/authorize the Storage Bank location.
- getCapabilities(): report supported operations, persistence behavior and known limits.
- stat(): return capacity information only when the platform can report it reliably.
- writeFile(path, stream, metadata): write to a temporary object, verify bytes/hash, then commit atomically where supported.
- readFile(path): stream file bytes.
- listFiles(prefix): list only ASTRA-owned files.
- deleteFile(path): delete only after explicit user action and confirmation.
- getFileInfo(path): return size, MIME type, timestamps, hash and sync status.
- releaseAccess(): stop using a previously granted location when supported.

Normalize permission denied, device full, quota exceeded, file missing, and unavailable-device errors.

### Platform adapters

1. Web/PWA: use the File System Access API when available and supported. Ask the user to select a folder; retain permission only according to browser rules. Provide an origin-private storage fallback (OPFS/IndexedDB) only with visible browser quota and eviction caveats. Do not claim browser-managed fallback is a user-visible folder.
2. Android: use Android Storage Access Framework (SAF) through a native Android integration, request a user-selected directory, and persist URI access only where Android grants it. Do not assume an existing web/PWA or text-to-speech bridge already provides general filesystem access.
3. Desktop: use a native folder adapter only if ASTRA ships a supported desktop shell. A normal browser page cannot silently access arbitrary paths.

### Storage layout

Illustrative user-authorized folder:

    ASTRA/
      Storage-Bank/
        objects/
        manifests/
        staging/
        index/
        recovery/

Use opaque generated object IDs for physical filenames; keep original filenames and user-facing folder structure in metadata. Never trust supplied paths as filesystem paths. Reject traversal, absolute paths, reserved names and collisions.

### Metadata index

Maintain a versioned, rebuildable index containing object ID, logical path, original filename, MIME type, byte size, SHA-256 content hash, timestamps, local commit state, primary device ID, backup device ID, backup verification timestamp and sync state.

The index is not the source of truth for file bytes. It must be rebuildable from ASTRA-owned manifests and objects without scanning unrelated user content.

## 4. Upload transaction

1. Verify the ASTRA account session and user-granted Storage Bank access.
2. Validate filename, metadata, size (1–70,000,000 bytes) and remaining logical quota.
3. Reserve expected bytes to prevent concurrent uploads exceeding quota.
4. Stream to a unique staging object; do not load large files fully into memory.
5. Compute SHA-256 while writing and verify final byte count.
6. Commit object and manifest atomically where supported.
7. Update the index only after successful commit.
8. If a paired backup device is online, transfer the committed object and manifest, verify byte count and SHA-256, then mark it backed up.
9. If backup is unavailable, retain the primary copy and mark backup pending; do not claim two-device backup.
10. On interruption, reconcile staging safely. Never delete a previously committed user file as rollback.

## 5. Quota and capacity behavior

- Logical user quota: 2,000,000,000 bytes.
- Per-file maximum: 70,000,000 bytes.
- Count committed files and in-progress reservations against quota.
- Release reservations only after a confirmed failed or cancelled upload.
- Do not rely on browser free-space estimates as a hard guarantee.
- If available capacity cannot be established, describe 2 GB as a target entitlement subject to device capacity and user confirmation, not as physically guaranteed.
- If the device reports insufficient space, stop before replacing or deleting any committed file.
- Do not assume compression or deduplication in quota accounting. Report logical file sizes.

## 6. Pairing and backup synchronization

- Pair devices using a short-lived, one-time pairing challenge and authenticated account confirmation.
- Show device name/type and require approval on both devices.
- Establish an encrypted channel; never put long-lived bearer tokens in pairing QR codes or URLs.
- Transfer only ASTRA Storage Bank objects selected for synchronization.
- Use resumable chunked transfers and verify SHA-256 on the receiving device.
- Track per-object states: not_configured, pending, transferring, verified, stale, failed.
- Resolve concurrent changes with versioned manifests and explicit conflict copies; never silently overwrite a newer file.
- A device that is removed or loses permission must be marked unavailable.

## 7. Security and privacy

- Request minimum required directory/file permissions.
- Store only ASTRA-managed objects in the selected folder.
- Encrypt data before transfer to a paired device; define and test authenticated encryption and key recovery before production.
- Never store encryption keys in plaintext in the file index or pairing link.
- Protect against path traversal, malicious filenames, oversized metadata, MIME spoofing and corrupted manifests.
- Keep logs free of file contents, secrets and access tokens.
- Provide controls to pause sync, unpair a device, export files and revoke access.
- Deletion from one device must not silently erase the only verified copy. Use tombstones and an explicit deletion-propagation policy.

## 8. Existing ASTRA integration and migration

- Introduce the local Storage Bank behind a provider abstraction.
- Keep the current Supabase/cloud implementation available as a legacy or optional provider during development.
- Do not change production provider settings, Wrangler configuration, database migrations or deployed frontend in this phase.
- Do not delete or migrate existing cloud files.
- Later migration must be explicit and non-destructive: copy, verify hash, show result, then let the user decide whether to retain the cloud copy.
- Workspace must use the shared storage API rather than directly depending on Supabase endpoints.

## 9. Phased implementation and acceptance criteria

### Phase 1 — contract and test harness
- Define provider interface, metadata schema, quota constants and normalized errors.
- Build a fake provider for deterministic tests.
- Test quota boundaries, file-size boundaries, concurrent reservations, interrupted writes, corrupt hashes, path validation and no-delete guarantees.

### Phase 2 — Web/PWA adapter
- Feature-detect File System Access API.
- Implement user folder selection and permission re-check.
- Implement staging, hash verification, index rebuild, list/read/write/delete.
- Implement OPFS fallback only with honest quota/persistence messaging.
- Test refresh, tab closure, permission revocation, low disk space and browser support differences.

### Phase 3 — Android adapter
- Implement SAF directory selection and persisted URI permissions in the supported native app.
- Test permission revocation, app restart, device full and file-provider errors.

### Phase 4 — paired-device backup
- Device pairing, encrypted resumable transfer, hash verification, version/conflict handling and stale-backup indicators.
- Test both devices online/offline, transfer interruption, device removal and restoration.

### Phase 5 — Workspace integration
- Add Storage Bank as a provider in Workspace.
- Keep legacy cloud files untouched.
- Add opt-in migration and export tools.

### Phase 6 — release gates
- Security review, platform compatibility matrix, automated tests, recovery drills and user-facing limitations.
- No production enablement until relevant platform tests pass and the user explicitly approves deployment.

## 10. Current implementation status (PR #51)

Implemented on the feature branch:
- Android SAF folder selection with persisted user-granted URI permission.
- A dedicated `ASTRA Storage Bank` subfolder is created inside the selected parent folder; listing and writes are scoped to that subfolder rather than scanning the selected parent.
- Chunked Android writes and reads, recursive file listing, and browser recovery downloads.
- Browser File System Access API folder selection with the same dedicated subfolder.
- Explicit attachment-to-local-save action and 70 MB per-file validation.
- Client-side aggregate 2 GB logical quota check based on a fresh file listing before each serialized save; unknown file sizes or an index at the safety limit fail closed.
- No overwrite or automatic deletion of existing files.

Not yet implemented or not yet verified:
- Durable manifest/index and content-hash integrity/rebuild.
- Accurate device free-space reporting and atomic staging/commit semantics across all SAF providers.
- Android physical-device testing, browser compatibility testing and permission-revocation testing.
- Workspace-wide storage-provider integration and paired-device backup.
- A local listing is not a remote backup; no second copy is claimed.
- The 2 GB check is an application-level logical limit and remains subject to device capacity, provider behavior, and the selected folder's contents. It is not a guarantee that 2 GB of physical space is available.

## 11. Explicit non-goals

- No use of a user's device as a public storage node for other users.
- No hidden background file sharing or scanning.
- No assumption that a browser can access arbitrary device folders.
- No claim that same-device duplicate folders protect against device loss.
- No guaranteed remote access when all of the user's devices are offline.
- No automatic paid cloud fallback.
- No production deployment, live migration, deletion or provider switch in this initial phase.
