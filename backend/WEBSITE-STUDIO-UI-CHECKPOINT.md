# ASTRA Website Studio UI checkpoint

## Added

- `website-studio.html`: standalone project workspace page.
- `website-studio.css`: responsive dark cosmic editor layout.
- `website-studio.js`: local file tree, text editor, bounded project validation, preview and file export.

## Preview safety

- Renders only inside an iframe with `sandbox="allow-scripts"`; it does not grant same-origin access, forms, popups, or top navigation.
- Injects a restrictive Content Security Policy into the preview document: no network connections, no remote resources, no form submission, and only inline scripts/styles plus data/blob media.
- Resolves local CSS/JS references from project files and removes unsupported external resource references.
- Generated JavaScript can still run inside the isolated preview. Treat preview content as untrusted and keep the browser updated.

## Scope and limits

- Projects are currently held in page memory only. Refreshing the page discards edits.
- Export downloads project files individually; it does not package a ZIP.
- This page does not call an LLM, persist projects to Supabase, run npm/build/test commands, access local files, or deploy.
- Do not connect generated shell commands to the Cloudflare Worker. Build/test execution requires a separate disposable, resource-limited runner.

## Manual verification

Open `website-studio.html` from the Pages preview, edit the starter HTML/CSS/JS, run preview, create a file, and export. Test on desktop and mobile. CI checks are still required.
