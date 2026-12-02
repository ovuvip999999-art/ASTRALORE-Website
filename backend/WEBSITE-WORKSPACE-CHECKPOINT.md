# ASTRA Website Workspace — checkpoint

## Implemented in this branch

- Added a pure project-manifest validator for AI-generated text files.
- Allows HTML, CSS, JavaScript modules, JSON, Markdown, text, and SVG.
- Rejects absolute paths, traversal, hidden paths, environment files, dependency folders, lockfiles, unsupported extensions, and case-insensitive duplicate paths.
- Enforces 30 files, 64 KiB per file, and 512 KiB per project.
- Requires the selected HTML entry point to exist in the manifest.
- Includes Node regression tests.

## Explicit security boundary

This module validates and normalizes a project manifest. It does **not** execute generated code, access the host filesystem, deploy a website, or claim to be a complete website-building agent. A browser preview must use a sandboxed iframe with no same-origin privilege. Build/test execution requires a separately isolated runner; never execute model-generated commands in the Cloudflare Worker.

## Next integration steps

1. Add an authenticated website-project API with per-user ownership and bounded persistence.
2. Add a browser editor for the validated files and a sandboxed HTML preview.
3. Add download/export for project files.
4. Integrate ASTRA's model output with this strict manifest schema.
5. Only add build/test execution after a disposable, resource-limited runner is available.
6. Require explicit user approval for publishing or repository writes.

No database migration, production deployment, external service, or paid compute is part of this checkpoint.
