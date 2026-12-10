# ASTRA Storage Core

ASTRA Storage Core owns upload lifecycle and file orchestration while keeping physical storage replaceable.

## Layers
- Core: validates uploads, reserves quota through metadata, writes and verifies chunks, streams completed files, and deletes or aborts uploads.
- Metadata adapter: persists owner-scoped file records and must perform quota reservation atomically.
- Object adapter: stores byte chunks under opaque owner/upload keys.
- Provider adapters: implement the contracts without changing the core.

## Adapter contracts
Metadata: reserve(record, maxReservedBytes), get(ownerId, uploadId), update(ownerId, uploadId, patch), release(ownerId, uploadId).
Objects: put(key, bytes), get(key), exists(key), deletePrefix(prefix).

Production adapters must enforce authentication, ownership, atomic quota reservations, private objects, and idempotent cleanup. Included memory adapters are test-only.

## Current status
This is the provider-independent engine foundation. It is not wired into ASTRA chat or attachment UI, and the test adapter is not durable storage. Production Supabase adapter and end-to-end integration are separate steps. No production rollout is performed by this package.
