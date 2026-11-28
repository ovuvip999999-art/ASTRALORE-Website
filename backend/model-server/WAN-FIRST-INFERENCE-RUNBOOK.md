# ASTRA Wan First-Inference Runbook

Status: PREPARATION ONLY — no weights are downloaded and no generation is enabled.

## Purpose

Run one controlled, private Wan2.1 T2V 1.3B experiment after model ownership/licence review and runtime-host approval. The first target is a **1-second, 480p, 16 FPS smoke clip** (17 frames), not a public generation service.

## Hard gates — all must be true

1. An adult project owner has reviewed the exact pinned model revision, its licence, model card, and usage restrictions, and has explicitly approved local acquisition. Do not treat repository metadata alone as legal approval.
2. The model files have been obtained by the approved owner through the official source and staged locally. This runbook does not download them.
3. A Linux x86_64 host has Docker plus a working NVIDIA Container Toolkit. The user's earlier Colab T4 CUDA smoke test did **not** verify Docker GPU passthrough or full model inference.
4. The runtime image is built locally from the pinned PyTorch CUDA base digest with `--wan-precision fp16`; the image compatibility smoke test passes.
5. A read-only GPU host preflight passes against the exact image digest and expected GPU UUID. The earlier T4 reading (about 14.4 GiB free) is close to ASTRA's configured 13 GiB minimum; actual peak memory may still exceed available VRAM.
6. The model artifact inventory is generated, checksums are verified, and the adult owner explicitly changes the manifest's `license_reviewed_by_owner` field to true only after completing review.
7. Prompt and output moderation, private storage, and runtime owner approvals are in place before any production queue/Worker integration. The current fail-closed generation guard remains enabled.

## Preparation commands (only after the relevant gates)

From `backend/model-server`, after the approved model files already exist locally:

```bash
python runtime_image_build.py \
  --base-image pytorch/pytorch@sha256:c8268a92a69bd500f8be0e665b2630ee006dadaf7bfbc24249141b15ff622755 \
  --tag astra-model-runtime:wan-fp16-validation \
  --wan-precision fp16
```

The build helper performs a local Docker build and an offline Python/Diffusers import smoke test. It does not publish the image, download model weights, or run inference.

Generate a checksum inventory for the already-staged model files using `model_artifact_inventory.py`. Its output intentionally sets `license_reviewed_by_owner=false`; never bypass that gate. The owner-reviewed manifest must identify the pinned model revision and exact file hashes. Then run `host_preflight.py` using the image's immutable registry digest, selected GPU index/UUID, model directory, and the configured minimum VRAM.

## First experiment settings

- Model: `Wan-AI/Wan2.1-T2V-1.3B-Diffusers`, pinned revision from the reviewed project manifest
- Precision: FP16 (trusted runtime-image setting, never a browser/job field)
- Resolution: 832 × 480
- Duration: 1 second
- Frames: 17 (Wan frame-count constraint: `(frames - 1) % 4 == 0`)
- FPS: 16
- Inference steps: 20 for the initial smoke attempt
- Batch size: 1
- Network: disabled inside the inference sandbox
- Output: local MP4, inspected with ffprobe and ASTRA media validation before acceptance

The normal adapter default remains 5 seconds / 81 frames. A successful 1-second smoke clip is only a runtime proof-of-life; it is not a quality benchmark or evidence that longer clips fit.

## Stop conditions

Stop without retrying if the host preflight fails, free VRAM is below the configured threshold, the model hash/revision differs, owner review is absent, the runtime image digest is not verified, output validation fails, or moderation is unavailable. Do not reduce safeguards or expose the private worker/API to make a demo work.

## Current state

- Adapter supports bounded 1–5 second requests; mocked tests cover 1-second and 5-second frame counts.
- Both CI workflows for the adapter and test commits passed (run IDs 46179182043 and 46179185025).
- No model weights, Docker runtime image, real model load, inference, or MP4 have been produced.
- PR #20 remains open, draft, and unmerged; no production service or database has been changed.
