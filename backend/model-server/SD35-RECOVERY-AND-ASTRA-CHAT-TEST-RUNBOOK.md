# ASTRA SD3.5 Recovery and First Chat Test Runbook

Prepared: 30 November 2026
Branch: `feature/astra-creative-skills`
Current verified head at preparation: `313ce80e30a2cbc7fbb0b6b8c63ee3598cdc3c39`

## Purpose

Resume the already successful local SD3.5 Medium experiment in a fresh Colab session, preserve the emergency backup, and prepare the next controlled inference test. This runbook does not claim that ASTRA's live website generation is enabled.

## Verified state at preparation

- GitHub Actions run `46474280183` for head `313ce80` completed successfully.
- The successful first SD3.5 output and experiment metadata were backed up in Google Drive under `ASTRALORE-EMERGENCY-BACKUP/first-image/`.
- The approximately 16 GB model weights were not included in that backup.
- The isolated environment script is `backend/model-server/setup-colab-image-runtime.sh`. It installs Python 3.12.10, PyTorch 2.5.1 CUDA 12.4 and the pinned runtime requirements, checks the GPU, and intentionally does not download weights.
- The adapter uses sequential CPU offload, matching the successful constrained Colab experiment.
- ASTRA chat can render an image returned in `data.generatedImage` with `image` base64 and `mimeType`.
- The private model-server README still states that `POST /v1/image` intentionally returns HTTP 503. The queue API, moderation service and private asset store are not live-configured.
- Worker generation remains fail-closed. Keep it that way until the live service gates are satisfied.

## Before starting Colab

1. Open the ASTRALORE-Website repository and switch to `feature/astra-creative-skills`.
2. Confirm the branch head and latest GitHub Actions result; do not assume the head recorded above is still current.
3. Mount Google Drive and verify that the first-image PNG, experiment metadata, adapter backup and code backup exist. Do not overwrite them.
4. Confirm the owner-reviewed model terms still apply to the exact pinned model revision. Do not accept new terms or change model revisions automatically.

## Fresh Colab recovery sequence

1. Clone the repository and check out `feature/astra-creative-skills`.
2. Mount Drive and verify the emergency backup before installing packages or downloading large files.
3. Run `backend/model-server/setup-colab-image-runtime.sh`. Stop if the script's GPU, CUDA, VRAM or dependency checks fail.
4. Reacquire only the exact pinned model revision:
   - Repository: `stabilityai/stable-diffusion-3.5-medium`
   - Revision: `b940f670f0eda2d07fbb75229e779da1ad11eb80`
   - Destination: `models/sd35-medium-clean`
   Use the Hugging Face snapshot download client from the isolated environment. Do not use `trust_remote_code`, execute downloaded Python, or switch revisions.
5. Build a fresh checksum inventory and verify the manifest before loading the adapter. Do not mark license review as completed by automation; retain the owner review attestation.
6. Run adapter syntax and focused unit tests before any GPU inference.
7. Run the already-established small image experiment using sequential CPU offload. Keep output local until independently moderated; the previous experiment was explicitly marked moderation-not-performed and internal-only.
8. Back up the new PNG, metadata, manifest, and adapter/code checkpoint to Drive before further experiments. Verify file sizes and checksums after copying.

## Website integration gates

The following are separate from the Colab experiment and must not be represented as complete merely because local inference succeeds:

- A persistent/private inference worker with measured GPU capacity and hard resource limits.
- A real, independently tested moderation service for both prompts and generated images.
- Private asset storage and short-lived signed asset retrieval.
- Authenticated durable queue submission, worker claim, heartbeat, completion, cancellation and retry handling.
- A verified Worker-to-private-queue bridge and frontend job polling/status handling.
- Live end-to-end tests covering successful generation and fail-closed failures.

Do not enable `ASTRA_CREATIVE_ENABLED`, `ASTRA_QUEUE_API_ENABLED`, or any generation approval flag simply to make the UI appear active. Do not bypass prompt/output moderation, private storage, authentication, or resource limits.

## Stop conditions

Stop and preserve logs if GPU availability, VRAM, dependency pins, model revision, checksums, manifest validation, moderation readiness, or private storage readiness is uncertain. Never download the 16 GB weights repeatedly without checking available storage and the emergency backup first.

## Expected next checkpoint

A fresh Colab session has a verified isolated runtime, the exact pinned model files and manifest, and a successful locally moderated test output backed up to Drive. Only after that should the separate persistent-worker and website queue integration be resumed.

A successful Colab image experiment is not the same as a successful ASTRA website chat-to-image test.
