# ASTRA AI Builder — model project workspace

## Current capability

The dedicated ai-builder.html page provides a local workspace for defining and validating AI model project configurations.

- Create, edit, save, reopen, and delete up to 30 project manifests in the current browser.
- Define a model task, project objective, exact base-model identifier, build method, target runtime, and bounded training parameters.
- Add a dataset manifest from local file selections. Only filenames and file sizes are recorded; file contents are never uploaded or copied into the project.
- Validate the project schema and dataset metadata before saving.
- Export a portable .astra-project.json configuration file.
- Navigate directly between ASTRA chat, AI Builder, and Website Studio.

## Explicit execution boundary

This is a project configuration and validation workspace, not a training service.

- The Train Model action is visibly disabled.
- No model weights are downloaded.
- No dataset contents are uploaded.
- No Python, shell, package installation, or user-supplied code is executed.
- No inference, fine-tuning, deployment, or hosted model is claimed.
- The project manifest always records trainingEnabled: false and runtimeStatus: not_configured.

A real training workflow requires a separately approved runtime, immutable model and dataset provenance, license review, authentication, resource limits, job lifecycle, cancellation, output validation, and an enforceable compute budget. The current private model server's model registry and API scaffold do not yet provide a training runtime.

## Local storage and export

Projects are stored in browser localStorage under a versioned ASTRA key. They are not synchronized to Supabase or another device. Dataset files remain on the user's device; the manifest records metadata only. Export the project configuration for backup.

## Validation

The pure validator in ai-builder-project.mjs enforces:

- Supported task, build-method, and runtime enums.
- Bounded project names, goals, and model identifiers.
- Bounded training parameters.
- Up to 30 dataset metadata entries, supported filename extensions, unique names, a 1 GB per-file ceiling, and a 2 GB aggregate ceiling.
- No path traversal or arbitrary dataset path references.

The validator does not inspect dataset contents, verify model licenses, verify model availability, estimate actual GPU memory, or guarantee that a configuration can train successfully.

## Verification

Run:

```powershell
node --test ai-builder-project.test.mjs
node --check ai-builder.js
```

The ASTRA research CI workflow also runs the project validator tests.
