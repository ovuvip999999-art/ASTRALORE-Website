# ASTRA multi-node storage foundation

This module adds deterministic file-to-node placement to ASTRA's provider-independent storage engine.

- Each file is assigned to one primary node using rendezvous hashing.
- Reads search all configured nodes, then the legacy adapter, allowing staged node changes.
- Deletes remove the file prefix from all configured nodes and legacy storage.
- The current Supabase metadata adapter remains separate.

## Activation safety gate

Do not activate this adapter with the current Supabase metadata RPCs. The current completion and release RPCs verify physical objects through Supabase `storage.objects`; objects on another node are invisible to those checks. A secure server-authenticated verification and deletion protocol is required before remote nodes can be enabled.

## Physical hosting

A storage node must connect to a real online storage service or a machine with persistent disks. This code does not create free hosting, physical storage, or capacity. The user's laptop is not a production node. Each node must be provisioned, authenticated, monitored, and capacity-limited.