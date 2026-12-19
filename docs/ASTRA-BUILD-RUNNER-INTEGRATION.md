# ASTRA build runner integration

## End-to-end flow

1. ASTRA creates or updates project files on a named feature branch using the existing GitHub file actions.
2. ASTRA proposes `github_dispatch_build` with the repository, target, branch and project directory. This is a side-effecting action and cannot run without the existing exact-input, single-use approval flow.
3. The Worker dispatches one of the three allowlisted `workflow_dispatch` workflows on GitHub Actions. The source ref must not be `main` or `master`.
4. ASTRA calls `github_list_build_runs` to inspect the run and its conclusion.
5. After success, ASTRA calls `github_list_build_artifacts`. The Worker verifies the artifact belongs to the specified run.
6. The chat displays a Download button. Clicking it obtains the current ASTRA session, calls the authenticated streaming download route, and saves the ZIP artifact.

## Actions to enable

In ASTRA → Connected Apps → GitHub → Capabilities, enable:
- Dispatch an isolated project build (write; approval required)
- Check isolated build runs (read)
- Find project build artifacts (read)

The user must have granted the listed permissions. The build dispatch action is still subject to the separate explicit approval dialog every time.

## Supported adapters

- `node`: Node.js project with `package.json`, a `build` script, and `dist/`, `build/`, or `out/` output.
- `android`: Gradle project with `gradlew` and `assembleDebug`; output is an unsigned debug APK.
- `windows`: .NET solution/project; output is self-contained `win-x64`.

## Security and boundaries

- Build workflows run on fresh GitHub-hosted runners, with read-only repository access, no deployment secrets, and fixed build commands.
- Build dispatch is restricted to the three known workflow filenames and non-default feature branches.
- Artifact downloads require a valid ASTRA session, a connected GitHub account, and a non-expired artifact ID verified against the selected run.
- Artifacts are ZIP downloads; they are not automatically installed or deployed.
- A successful compile is not functional QA. ASTRA must report the actual workflow conclusion and available artifacts.
- This does not yet cover arbitrary native C/C++, Electron/Tauri, macOS, signed Android releases, iOS, or arbitrary desktop runtimes. Those require separate build adapters and platform signing arrangements.
