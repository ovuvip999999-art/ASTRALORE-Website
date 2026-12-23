# ASTRA community inference worker protocol v1

## Status

Protocol contract and validation helpers only. This is not a live enrollment API, scheduler, worker daemon, or production dispatch path. No worker can join ASTRA from this change alone.

## Trust boundaries

Volunteer machines are untrusted. A worker can inspect any plaintext prompt sent to its process and can return malformed or manipulated output. TLS protects transport, not plaintext from the worker operator.

- Worker metadata is normalized and stripped of unrecognized fields.
- A worker starts as unverified and operator-unapproved.
- Self-reported model, hardware and concurrency data never creates eligible capacity.
- Only a controller-verified benchmark challenge can produce a benchmark record.
- Benchmark records expire after 24 hours by default.
- Heartbeats older than 45 seconds make a worker unavailable.
- A worker must be explicitly approved by an ASTRA operator.
- Worker messages must be signed using an individual secret, with timestamp and nonce checks.
- The nonce store must provide an atomic consume-once operation. An in-memory Set is not sufficient in production.
- Leases must be created and reclaimed atomically in a durable store. This module does not implement that store.

## Worker metadata

The normalized announcement contains only:
- opaque worker ID;
- model ID, exact SHA-256 revision, declared license, runtime and context;
- accelerator label, VRAM and system RAM;
- maximum advertised concurrency and basic model capabilities.

Hostnames, IP addresses, MAC addresses, usernames, file paths, environment variables, free-form notes and unrecognized fields are discarded. Hardware/model declarations are claims until a controller challenge verifies inference behavior.

## Controller benchmark proof

A benchmark artifact is eligible only when the trusted control plane supplies a verified proof bound to the exact worker ID, challenge ID, model ID and model revision. The artifact must:
- be no older than 24 hours and not be expired;
- run at no more than the worker's declared concurrency;
- succeed at least 99% of the time;
- sustain the selected minimum effective output rate per request.

A volunteer must not be allowed to submit the signatureVerified flag as a self-attested registration field. The controller creates this proof after a challenge it issued and measured. The present helpers validate the proof object contract; durable challenge execution and proof storage are a later implementation step.

The existing benchmark records output tokens divided by end-to-end request latency, not true streaming decode speed. It is useful for early filtering, but a streaming benchmark must be added before a worker can satisfy the final streaming SLA.

## Request privacy

Community workers receive only a bounded, whitelisted inference envelope. A caller must supply an explicit consent receipt for the community-inference scope on each request.

The envelope contains only request/lease IDs, model revision, plain system/user/assistant text, bounded generation settings and the consent receipt reference. It does not contain:
- ASTRA user/account IDs;
- Supabase tokens or service-role credentials;
- connected-app tokens or results;
- ASTRA tool credentials or tool execution permission;
- private memories, documents or attachment contents unless the user deliberately includes that content in the messages covered by consent.

ASTRA remains responsible for memory lookup, tool permission checks, connected-app access and tool execution. A community inference worker is not authorized to execute ASTRA tools. Its output is untrusted model output and must be validated by ASTRA before use.

## Signing and replay protection

Messages use HMAC-SHA256 over canonical JSON, an issued-at timestamp and a random nonce. Each worker has its own secret, stored only in trusted backend secret storage and the worker's protected local secret store. Never place the secret in a URL, browser bundle, model prompt, logs or benchmark artifact.

The production control plane must:
- use a cryptographically random, one-time enrollment credential;
- store enrollment and worker secrets securely;
- verify HMAC signatures before accepting heartbeat/lease callbacks;
- atomically consume nonces to reject replay;
- enforce per-message timestamp skew;
- rotate and revoke worker credentials;
- rate-limit registration and callbacks;
- store worker records and leases durably with atomic claims/fencing tokens.

A worker's long-running connection should be outbound from the volunteer machine. Do not require opening inbound router ports. Do not expose a general shell, arbitrary HTTP proxy or code execution surface.

## Capacity and scheduling

A read-only candidate ranker prefers workers with fewer active leases, then higher measured p10 and aggregate throughput. It excludes stale, unapproved, unverified, expired, or saturated workers. This ranking does not reserve capacity: the scheduler must still perform an atomic durable claim before dispatch to prevent two requests from taking the same final slot.

The scheduler must atomically claim a worker slot before dispatch and use expiring leases with fencing tokens. On heartbeat expiry, it reclaims the slot and marks the worker unavailable. A worker that disconnects or loses capacity must not receive additional tasks.

Do not infer fleet capacity from worker count alone. Use fresh controller benchmarks and the measured concurrency limit for each exact model revision/runtime/hardware combination. A multi-worker load test is required to validate aggregate throughput, queue latency, correlated worker departures and recovery.

## Zero-spend and rollout

- No provider/API billing or GPU rental is enabled.
- No paid fallback is permitted.
- No production route or model selection is changed.
- No database migration or public worker enrollment endpoint is created by this protocol-only change.
- No private user prompts are sent to community workers by this change.
- 10,000 connected sessions and 1,000 simultaneous generations remain targets, not verified capacity.
