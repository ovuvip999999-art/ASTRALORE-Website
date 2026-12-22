# Provider-neutral runner runtime contract

## Purpose

This contract separates ASTRA execution requirements from any one VM or sandbox vendor. It is a compatibility boundary for future gVisor, RunR, Freestyle, or other providers. It does not create a provider adapter, start a VM, or enable execution.

## Runtime identity

A provider control plane must supply an exact Node.js 22 patch version, the Node executable SHA-256 digest, an immutable OCI-style image digest, Linux platform, x64 or arm64 architecture, network-disabled and offline-only policies, a read-only root filesystem, and a non-root identity.

The runtime descriptor validator checks shape and policy claims only. It does not authenticate the provider or prove that a guest booted the described image. Before production, each adapter must bind the descriptor to a trusted image build/attestation and independently verify the executable digest in a controlled image-validation pipeline.

## Launch contract

The launch spec supplies the project command as an argv array (`npm run build` or `npm run test`), never as a concatenated shell string. It fixes the lane to build or test, a /workspace working directory, 240-second timeout, 512 MiB memory, one CPU, 64 processes, no network, read-only root, non-root identity, empty environment, and offline-only dependencies. The gVisor adapter invokes its trusted image bootstrap with the selected task type; the RunR adapter passes the argv array directly to its sandbox exec API.

A provider adapter must map every requirement to a native enforceable control. If it cannot enforce any requirement, it must reject the job. It must never silently weaken policy or pass provider credentials into the guest.

## Output contract

The output manifest validator accepts only regular-file metadata with safe relative paths, unique case-insensitive names, SHA-256 digests, at most 1,000 files, and at most 5 MiB total output. The RunR adapter now validates every directory and file path, rejects every non-regular entry, recomputes each file digest, and validates the manifest before packaging. The gVisor adapter consumes the shared launch/resource contract; its trusted image bootstrap remains responsible for producing the ZIP. Adapters must package only validated files and upload using ASTRA's existing one-time signed output token.

The manifest validator does not parse ZIP archives or inspect provider filesystems. Those remain adapter responsibilities.

## Integration status and gates

The gVisor adapter now consumes shared launch/resource limits and timeout. The RunR adapter consumes the shared argv launch spec, memory/process caps, and output-manifest/path validation; its configured 500m CPU allocation is below the contract's one-CPU ceiling. Runtime descriptor attestation is still not integrated because no provider attestation response has been verified. The current RunR request selects Node major version `22`, not an exact patch, and does not configure or verify a non-root guest UID. The gVisor runner pins its image digest but does not yet verify the Node executable version and digest inside that image. These are explicit blockers: neither adapter currently satisfies the complete runtime-identity contract. Freestyle is not wired to the contract. No provider is activated by this change.

Before live execution, require provider-specific threat-model review, verified runtime image and attestation, real network-denial tests, symlink and cleanup tests, resource-limit tests, cancellation tests, tenant-isolation tests, and measured load/cost limits. Keep both execution feature flags disabled until these gates and an approved capacity plan are complete.
