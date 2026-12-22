# Provider-neutral runner runtime contract

## Purpose

This contract separates ASTRA execution requirements from any one VM or sandbox vendor. It is a compatibility boundary for future gVisor, RunR, Freestyle, or other providers. It does not create a provider adapter, start a VM, or enable execution.

## Runtime identity

A provider control plane must supply an exact Node.js 22 patch version, the Node executable SHA-256 digest, an immutable OCI-style image digest, Linux platform, x64 or arm64 architecture, network-disabled and offline-only policies, a read-only root filesystem, and a non-root identity.

The shared descriptor validator checks shape and policy claims only; it is not provider attestation. The gVisor image now writes an immutable runtime record at image-build time containing the exact Node version, executable digest, platform, architecture and required UID. Before it copies or runs untrusted source, its bootstrap recomputes the live Node executable digest and verifies the version, platform, architecture, UID 10001, root-owned record and non-writable record. The Docker launch separately pins the OCI image by digest and enforces UID 10001, read-only root and no network. This is an in-guest identity check bound to the host's digest-pinned image selection, not a cryptographic provider attestation.

RunR remains blocked: its current request selects Node major version `22` and does not configure or verify a non-root guest UID. Do not infer support for undocumented provider fields. Until RunR exposes a documented, enforceable exact runtime and UID contract with a trustworthy runtime identity response, the RunR adapter must not be selected for public execution.

## Launch contract

The launch spec supplies the project command as an argv array (`npm run build` or `npm run test`), never as a concatenated shell string. It fixes the lane to build or test, a /workspace working directory, 240-second timeout, 512 MiB memory, one CPU, 64 processes, no network, read-only root, non-root identity, empty environment, and offline-only dependencies. The gVisor adapter invokes its trusted image bootstrap with the selected task type; the RunR adapter passes the argv array directly to its sandbox exec API.

A provider adapter must map every requirement to a native enforceable control. If it cannot enforce any requirement, it must reject the job. It must never silently weaken policy or pass provider credentials into the guest.

## Output contract

The output manifest validator accepts only regular-file metadata with safe relative paths, unique case-insensitive names, SHA-256 digests, at most 1,000 files, and at most 5 MiB total output. The RunR adapter validates every directory and file path, rejects every non-regular entry, recomputes each file digest, and validates the manifest before packaging. The gVisor adapter consumes the shared launch/resource contract; its trusted image bootstrap remains responsible for producing the ZIP. Adapters must package only validated files and upload using ASTRA's existing one-time signed output token.

The manifest validator does not parse ZIP archives or inspect provider filesystems. Those remain adapter responsibilities.

## Integration status and gates

The gVisor adapter now checks exact in-image Node executable identity and non-root UID before touching untrusted source, while the host pins the immutable image digest. This is stronger runtime identity enforcement, but it does not replace provider attestation or a real host-side image provenance check. RunR remains incompatible with the complete runtime identity contract. Freestyle is not wired to the contract. No provider is activated by this change.

Before live execution, require provider-specific threat-model review, verified image provenance, real network-denial tests, symlink and cleanup tests, resource-limit tests, cancellation tests, tenant-isolation tests, and measured load/cost limits. Keep both execution feature flags disabled until these gates and an approved capacity plan are complete.
