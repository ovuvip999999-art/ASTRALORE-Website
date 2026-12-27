# ASTRA isolated execution runner (preview-only foundation)

This is a separate Linux service. It is not part of the Cloudflare Worker and must never run in the same process as the public API.

## Host prerequisites

- Linux host with Docker Engine and the gVisor `runsc` runtime installed and registered with Docker.
- A dedicated, disposable runner host with no production credentials, no mounted host secrets, and outbound network policy restricted to the ASTRA API/required Supabase storage host. Put the plain-HTTP runner listener behind a private HTTPS reverse proxy or private HTTPS service endpoint; the dispatcher must connect over HTTPS.
- Build the image from this directory, push it to a private registry, then configure `ASTRA_RUNNER_IMAGE` with the immutable image digest (not a mutable tag).
- Configure a long random `ASTRA_RUNNER_TOKEN`, `ASTRA_CALLBACK_HOSTS` as an exact comma-separated allowlist of ASTRA Worker hostnames, and `ASTRA_RUNNER_MAX_CONCURRENCY` (default 1).
- The dispatcher side must separately use the same token as `ASTRA_EXECUTION_RUNNER_TOKEN`, plus its runner URL and callback URL. Do not place Supabase service-role credentials on this host.

## Initial supported lane

- Node 22 projects only; task types `build` and `test`.
- Source manifest SHA-256 and exact byte length are checked before staging.
- Source paths are revalidated; files are staged in a per-job temporary directory and removed afterward.
- Projects with external `dependencies` or `devDependencies` are rejected in this offline first lane. The image includes a small pinned global toolchain; package installation is never performed for user projects.
- No network inside the sandbox; gVisor runtime, read-only container root, non-root UID, dropped Linux capabilities, no-new-privileges, seccomp, CPU/memory/PID limits, bounded execution time, and bounded logs.
- Browser tests, arbitrary package installation, and network-enabled builds are not implemented by this milestone.
- Successful build/test jobs package the workspace as `project.zip`, excluding dependency/cache folders, then upload it through a one-time Supabase signed-upload token to the private `astra-execution-outputs` bucket. The runner never receives the Supabase service-role key.
- Successful test jobs also emit a SHA-256 integrity-checked Behavior Passport for the observed test-suite run. It fingerprints the validated source manifest, records the Node 22/Linux-container environment, and hashes bounded test output as evidence. The authenticated callback verifies passport integrity before persisting it with the job result; Nova can attach that exact runner-issued passport when its trusted `runChecks` adapter returns it. This is suite-level evidence only: it does not claim per-function input/output tracing, side-effect discovery, digital signatures, or independent hardware attestation.
- Output ZIPs are limited to 5 MB. The authenticated Worker validates owner/job-scoped output metadata and issues a 5-minute signed download URL only to the job owner.

## Safety gates

Keep `ASTRA_EXECUTION_QUEUE_ENABLED=false` and `ASTRA_EXECUTION_RUNNER_READY=false` until the runner is deployed on a disposable Linux host, the image is pinned by digest, gVisor and seccomp are verified, end-to-end build/test jobs pass, and security/load tests are reviewed. Never point this runner at a developer laptop or production secrets. The service has a per-process concurrency limit; horizontal scaling and durable runner capacity management are future work.

## Image build

```sh
docker build -t astra-runner:local .
docker image inspect astra-runner:local --format '{{index .RepoDigests 0}}'
```

The local tag above is only for image construction. Production-like configuration must use a registry digest and must not enable queue admission until all readiness checks pass.
