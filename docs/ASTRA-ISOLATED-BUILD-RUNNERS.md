# ASTRA isolated build runners

These GitHub Actions workflows are CI-only build adapters. They do not deploy ASTRA or publish applications.

## Supported targets

- Node.js projects with `package.json`, a `build` script, and `dist/`, `build/`, or `out/` output.
- Android projects with a Gradle wrapper and an `assembleDebug` task; emits debug APK artifacts.
- Windows .NET desktop projects with a solution or project file; emits a self-contained win-x64 publish directory.

## Invocation contract

Each workflow is manually dispatched with:
- `ref`: an existing non-default feature branch containing the source project.
- `project_path`: a repository-relative path to the project.

ASTRA must create project files on a dedicated feature branch, obtain explicit user approval before dispatching a build, and retain the workflow run ID. It must never dispatch builds from `main` or `master`.

## Isolation and limits

- Builds run on fresh GitHub-hosted runners, not inside the Cloudflare Worker or on the user's laptop.
- Workflows grant only `contents: read`; checkout credentials are not persisted.
- No repository secrets, deployment credentials, or production credentials are passed to project build steps.
- Each job has a hard timeout; artifacts expire after three days.
- These are build/test adapters, not a general remote shell. No arbitrary command input is accepted.
- Build dependencies may be downloaded by the package manager/build system. Do not use these runners for untrusted third-party projects.
- Android output is a debug APK, not a signed Play Store release.
- Windows output targets win-x64 .NET applications; native C++/Electron/Tauri projects need additional target-specific adapters.
- A workflow artifact is a build result, not proof that the application is functionally correct. ASTRA must still run project tests and verify artifact presence and metadata.
