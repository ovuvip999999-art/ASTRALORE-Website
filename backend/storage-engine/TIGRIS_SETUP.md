# ASTRA Tigris storage integration (operator notes)

This integration is intentionally opt-in. The repository and Wrangler defaults remain on the existing Supabase-only storage path.

## Required Worker configuration

Set these values only after the provider's free-tier and billing safeguards have been reviewed:

- `ASTRA_STORAGE_PROVIDER=tigris-dual`
- `ASTRA_TIGRIS_BUCKET=astralore-2`
- `ASTRA_TIGRIS_ACCESS_KEY_ID` — Cloudflare Worker secret
- `ASTRA_TIGRIS_SECRET_ACCESS_KEY` — Cloudflare Worker secret

The Tigris S3 endpoint is `https://t3.storage.dev`, with signing region `auto`. The adapter uses the bucket's virtual-host endpoint.

Never put access credentials in source files, Wrangler `vars`, frontend code, issue comments, or chat messages. Use Worker secrets only.

## Replica behavior

When `ASTRA_STORAGE_PROVIDER=tigris-dual`, ASTRA keeps Supabase as its metadata/auth system and writes each chunk to exactly two object providers:

1. Supabase Storage
2. Tigris bucket `astralore-2`

A chunk is accepted only after both providers have been read back and byte-verified by the existing two-node adapter. The existing Supabase completion RPC remains the metadata authority and confirms the Supabase copy exists. Reads can fall back to the surviving configured replica; deletes must be confirmed on both providers.

## Do not enable production uploads yet

Tigris currently publishes a recurring free allowance of 5 GB Standard storage, 10,000 Class A requests, and 100,000 Class B requests per month. Usage above those allowances is metered at published rates; a missing card prompt is not a hard spending cap. Soft-deleted objects continue to count as stored data for their retention period.

ASTRA must add and verify durable monthly request/storage budget accounting and establish a no-overage safeguard before this provider mode is enabled for user uploads. The existing shared capacity ceiling is not a substitute for request-budget enforcement.

No existing Supabase files are migrated or deleted by this integration. Do not change the production Worker provider setting until real upload, recovery, integrity, deletion, and budget tests have passed.
