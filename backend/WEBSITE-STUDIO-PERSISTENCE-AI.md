# ASTRA Website Studio: local persistence and AI generation

## Implemented
- IndexedDB-backed autosave for the active website project, including its name, file contents, and selected file.
- Restore of the last saved workspace after re-opening the page.
- Project manifest validation on restore and after AI generation (supported paths/extensions, file count, per-file and total byte limits, required `index.html`).
- A prompt panel that calls the existing ASTRA Worker using the public `ASTRA_API_URL` from `astra-config.js` and a verified Supabase access token from the existing browser session.
- ASTRA must return a JSON file manifest; the browser parses JSON only (never evaluates model output), validates the entire manifest, then replaces the workspace and saves it locally.
- User can review generated files before running the sandboxed preview.

## Data and privacy
- Project data is stored only in the current browser profile using IndexedDB. It is not uploaded to Supabase or synchronized across devices.
- Clearing browser site data removes the local project. Export files regularly for a portable backup.
- The AI prompt is sent to the configured ASTRA Worker using the signed-in user session. The browser Supabase client uses the public anon key; no service-role key is exposed. Do not include secrets, credentials, or private information in prompts.
- The UI uses the existing preview Worker URL from `astra-config.js`; no new provider or paid service is introduced.

## Known limitations
- Only one active project is retained in this first persistence milestone; creating a new project replaces the active local workspace after confirmation.
- AI generation returns a bounded static file manifest. It does not run npm, install packages, build/test arbitrary code, commit to GitHub, or deploy.
- Export is individual files, not a ZIP archive.
- Build/test execution requires a separate disposable, resource-limited runner and is intentionally not enabled.

## Manual verification still required
1. Open `website-studio.html` from a Pages preview where `astra-config.js` is served alongside it.
2. Edit a file, refresh the page, and confirm edits restore.
3. Ask ASTRA to create a simple static landing page; confirm the file list is validated and saved.
4. Inspect generated source, run the sandboxed preview, and export files.
5. Test storage failure behavior and mobile layout.

No production deployment, Supabase schema change, or paid service activation was performed.
