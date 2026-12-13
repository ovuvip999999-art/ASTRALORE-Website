# ASTRA multi-node two-copy storage foundation

This module is an object-layer foundation for ASTRA's selected backup policy: every accepted new chunk must be written to two distinct configured storage nodes.

## Current behavior

- Selects two distinct nodes deterministically using rendezvous hashing on the upload ID.
- Accepts a write only when both node adapters confirm success.
- Reads from either replica, preferring the deterministic pair and then other configured nodes for recovery during topology changes.
- Reports an object as present only when both current replica targets have it, or when the legacy adapter confirms an existing legacy object.
- Deletes the file prefix from all configured nodes and the legacy adapter; deletion fails closed if any node cannot confirm.
- Keeps legacy Supabase reads available for files created before a migration.

## Critical activation gates

This adapter is NOT wired into the Worker and must not be activated yet.

Before activation, ASTRA must add and validate:
1. Durable per-file placement metadata so node-list changes never make old replicas undiscoverable.
2. Capacity reservations that account for both physical copies before upload starts.
3. Server-authenticated completion checks that verify both copies; current Supabase RPCs inspect Supabase Storage objects and cannot verify objects on other providers.
4. Deletion/release semantics that confirm both replicas are deleted before releasing quota.
5. Repair jobs for missing or corrupted replicas, with bounded retries and alerting.
6. Node health, capacity, rate limits, failure domains, and provider terms-of-service validation.
7. End-to-end tests for partial writes, node loss, topology changes, quota races, cleanup, and recovery.

## Physical capacity and zero-cost policy

This software does not create storage capacity. Each node must be an explicitly authorized persistent online storage service or a properly provisioned machine with persistent storage. Do not use arbitrary web pages, caches, or services whose terms do not permit file storage. Do not enable any provider that can incur charges without explicit approval.

The two-copy policy doubles physical object capacity before metadata overhead. Account quotas (Free 1 GB, Premium 10 GB) are logical ceilings, not proof that capacity is available. The Worker must reject new uploads before accepting data if verified capacity for both replicas is unavailable.

The user's laptop is not a production storage node. Existing user files must remain untouched during development and migration.
