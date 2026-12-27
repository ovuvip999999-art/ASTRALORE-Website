# Behavior Passport — initial implementation

## What this milestone does

Behavior Passport is a portable, integrity-checked record of observed component behavior. It records a component identity, a source fingerprint (never the source itself), execution environment, test scenario outcomes, observed input/output types, side effects, state transitions, and environment assumptions.

The module is deterministic apart from the capture timestamp and SHA-256 digest. It does not execute code, infer behavior from source text, or claim that a component is safe merely because a passport exists. Observations must come from a trusted test harness or isolated runner.

## Current API

- `createBehaviorPassport(input)`: validates a bounded observation bundle and creates a SHA-256 integrity digest.
- `verifyBehaviorPassport(passport)`: verifies the integrity digest.
- `compareBehaviorPassports(before, after)`: compares two verified passports and reports `compatible`, `review_required`, `breaking`, or `inconclusive`.

## Evidence model

A passport stores scenario identifiers, pass/fail/skipped status, input type maps, output type, observed side effects, state transitions, duration, and an optional evidence digest. Raw source code and raw input/output values are not stored. The source text, if supplied, is hashed and discarded.

## Important limitations

- A passport is only as trustworthy as the harness that produced its observations. Its SHA-256 digest detects accidental or later content changes; it is not a digital signature, identity proof, or independent attestation.
- The current milestone accepts evidence supplied by the caller; it does not yet connect to Nova's isolated runner or automatically instrument arbitrary applications.
- Type and effect comparisons are conservative signals, not a formal proof of semantic compatibility.
- Missing scenarios reduce confidence; they are not treated as proof of a regression.
- The current browser tool works locally with pasted JSON evidence. No source is uploaded by that tool.

## Safety and release rules

- Generated project code must run only through the existing isolated runner path, never inside the Cloudflare Worker.
- Never accept model-generated shell commands or runner credentials.
- Preserve checkpoints and rollback on failed verification.
- Git writes, publishing, merging, and deployment remain separate explicit approvals.
- No production deployment, schema migration, paid service, or secret change is part of this milestone.
