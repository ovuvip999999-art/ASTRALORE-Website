# ASTRALORE Windows desktop shell

This is a Windows x64 Electron wrapper around the current hosted Nova app. The default target is the verified Cloudflare Pages site `https://astralore-aeb.pages.dev/astra.html`; it is a preview deployment and still uses the preview Worker/dev Supabase configuration. It is not a production release.

## Build locally

```powershell
cd desktop
npm install
npm test
npm run dist:win
```

The installer is written to `desktop/dist/`. Windows code signing is not configured, so Windows may show the standard unknown-publisher warning.

## Online updates

The packaged app checks GitHub Releases for this repository. A release workflow publishes the NSIS installer and electron-builder update metadata (`latest.yml`). The app downloads a newer release automatically and asks before restarting to install it. No full-app manual re-download is required for later updates.

To publish an update, bump `version` in `desktop/package.json`, commit the change, and push a matching tag such as `desktop-v0.1.1`. The release workflow is tag-triggered. Do not create a release until the app has been approved for distribution.

## Security and limitations

- Renderer runs with context isolation, sandboxing, no Node integration, and HTTPS-only navigation to the pinned app origin.
- External HTTPS links open in the system browser.
- Microphone permission is allowed only for the pinned app origin.
- The app requires an internet connection; this shell does not make Nova inference local or unlimited.
- Updates require a published GitHub Release. No release is created by pull-request CI.
- This preview package points at preview services. Do not use it as a production installer.
