# ASTRA SD3.5 Recovery and First Chat Test Runbook

Prepared: 1 December 2026
Branch: `feature/astra-creative-skills`

## Purpose

Resume the verified local SD3.5 Medium model snapshot in a fresh Colab session without repeating the large download. This runbook separates a read-only compatibility check from model inference and from the live ASTRA website. It does not authorize production generation.

## Verified recovery state

- Emergency backup root: `/content/drive/MyDrive/ASTRALORE-EMERGENCY-BACKUP`.
- Model root: `/content/drive/MyDrive/ASTRALORE-EMERGENCY-BACKUP/models/sd35`.
- Manifest: `/content/drive/MyDrive/ASTRALORE-EMERGENCY-BACKUP/models/sd35-manifest.json`.
- Pinned model: `stabilityai/stable-diffusion-3.5-medium`, revision `b940f670f0eda2d07fbb75229e779da1ad11eb80`.
- The full model manifest previously verified all 27 declared artifacts with zero missing or checksum failures. Re-run the read-only preflight below in a fresh runtime before relying on that result.
- First-image evidence is preserved under `ASTRALORE-EMERGENCY-BACKUP/first-image/`; do not overwrite it.
- The isolated runtime target is Python 3.12, PyTorch 2.5.1 + CUDA 12.4, Diffusers 0.33.0 and the exact packages in `requirements-runtime.txt`.
- ASTRA's local SD3.5 adapter uses sequential CPU offload.
- The live model-server endpoint, moderation provider, private asset store and production worker are not enabled. Worker generation remains fail-closed.

## Fresh Colab sequence

1. Clone the repository and check out `feature/astra-creative-skills`.
2. Mount Drive. Confirm that the emergency backup, first-image evidence, model root and manifest exist. Do not delete, overwrite, or re-download the model snapshot.
3. Run `backend/model-server/setup-colab-image-runtime.sh` to prepare the pinned temporary notebook runtime. This is the only installation step; do not improvise package upgrades or downgrade the base runtime manually.
4. Run the new read-only compatibility check from the repository root:

   ```bash
   python backend/model-server/sd35_offline_preflight.py \
     --manifest /content/drive/MyDrive/ASTRALORE-EMERGENCY-BACKUP/models/sd35-manifest.json \
     --model-root /content/drive/MyDrive/ASTRALORE-EMERGENCY-BACKUP/models/sd35
   ```

   The check verifies Python/package pins, CUDA visibility and available VRAM, then hashes the existing model files against the manifest. It does not download or load weights and does not run inference. If it exits non-zero, stop; do not try inference or repeat the model download. Save the JSON output without secrets.
5. Run focused tests before any inference:

   ```bash
   python -m unittest backend.model-server.test_sd35_adapter
   python -m unittest backend.model-server.test_sd35_offline_preflight
   ```

   If the notebook's shell cannot import from the hyphenated directory, change into `backend/model-server` and run `python -m unittest test_sd35_adapter test_sd35_offline_preflight`.
6. Do not run the image experiment until an authorized adult project owner has independently reviewed the exact Stability AI Community License terms for this pinned revision and the moderation/output-review plan is approved. A manifest boolean or a passing preflight is not proof of that review.
7. Only after those independent approvals, the adult project owner can decide whether to run the existing fixed, benign, local-only notebook experiment. Keep output private and internal; its metadata correctly states that moderation was not performed. Do not publish or upload an unmoderated output.
8. Preserve the original first-image files. Back up any separately authorized experiment output and metadata to a new folder, then verify its checksums.

## What a preflight pass means

A pass means only that the current runtime matches the pinned package/CUDA contract, the GPU has sufficient reported free memory, and the existing model snapshot matches its manifest. It does **not** mean the model has been loaded, an image has been generated, license terms have been accepted, moderation is ready, or the live website can generate images.

## Website integration gates

These remain separate from a notebook experiment:

- A persistent/private inference worker with measured GPU capacity and hard resource limits.
- A real, independently evaluated moderation service for both prompts and generated images.
- Private asset storage and short-lived signed asset retrieval.
- Authenticated durable queue submission, worker claim, heartbeat, completion, cancellation and retry handling.
- A verified Worker-to-private-queue bridge and frontend job polling/status handling.
- Live end-to-end tests covering successful generation and fail-closed failures.

Do not enable `ASTRA_CREATIVE_ENABLED`, `ASTRA_QUEUE_API_ENABLED`, or any generation approval flag simply to make the UI appear active. Do not bypass prompt/output moderation, private storage, authentication, or resource limits.

## Stop conditions

Stop and preserve the report if Python/package pins, CUDA availability, VRAM, model revision, checksums, manifest validation, adult license review, moderation readiness, or private storage readiness is uncertain. Never download the multi-gigabyte weights again without first checking the Drive backup and available storage.

A successful Colab image experiment is not the same as a successful ASTRA website chat-to-image test.
