# ASTRA moderation candidate review

Date: 2026-11-29

Status: engineering evaluation only. No model was downloaded, installed, accepted, or run. No moderation service is configured. ASTRA generation remains disabled.

## Decision summary

**Do not designate any reviewed candidate as ASTRA's production moderation service yet.** The most practical zero-cost candidate for a limited local engineering experiment is the Apache-2.0 `openmoderate` package, but only as a partial image/frame signal after dependency and model-weight provenance review. It is not adequate as the sole safety gate based on its own published benchmark and documented gaps.

## Candidate A — openmoderate

Project: https://github.com/karammm/openmoderate-image-moderation
Package: https://pypi.org/project/openmoderate/

What appears useful:
- Project source/package declares Apache-2.0.
- Local/self-hosted operation; no per-request moderation API is required.
- The project documents image analysis and video frame sampling.
- Default model download is documented at roughly 600 MB; a larger preset is documented at roughly 1.7 GB.
- It is based on OpenCLIP zero-shot image/text similarity and can run on CPU or NVIDIA GPU according to its documentation.

Why it is not production-cleared:
- The public benchmark is only 475 reviewed photos, with a small number of examples per category and the maintainers themselves caution that results have wide uncertainty.
- Its published benchmark explicitly does not cover several critical safety domains, including sexual content and self-harm. Those gaps make it unsuitable as the only ASTRA safety classifier.
- Video inspection samples frames; this is not equivalent to exhaustive inspection of every frame or temporal understanding.
- The package licence alone does not settle the licences and provenance of every dependency and downloaded pretrained weight. The exact weight source, licence, immutable revision, checksum, and redistribution/use conditions still need verification.
- We have not independently reproduced the benchmark or tested it on ASTRA-style generated anime/illustration frames.

Permitted next use if separately approved: isolated, non-production experiment to assess image/frame signal quality on benign, synthetic test fixtures. Its result must never override the existing fail-closed gate or independently authorize publication.

## Candidate B — ShieldGemma 2

Official model card: https://gemma.ai/models/shieldgemma/model-card-v2/

- A 4B image-safety classifier built on Gemma 3, intended for image input/output filtering.
- It documents image-focused policies and scoring outputs, not a complete video moderation service.
- It is subject to Gemma terms and Google's prohibited-use policy. This candidate is not cleared by ASTRA's narrow Apache-2.0 exception for the pinned Wan model.
- No terms acceptance, weights, or inference are recorded.

Decision: do not acquire or integrate until the applicable terms and platform/account requirements are appropriately reviewed. Even then, it would need a separate prompt moderation path and a validated video-frame strategy.

## Candidate C — Llama Guard 4

Official model information: https://dev.meta.ai/llama/docs/model-cards-and-prompt-formats/llama-guard-4
Hugging Face model card: https://huggingface.co/meta-llama/Llama-Guard-4-12B

- A 12B multimodal safeguard model with image-plus-text classification.
- Published Hugging Face guidance describes a 24 GB VRAM GPU requirement, above the previously measured T4 capacity of approximately 14.56 GB.
- The model is gated and uses the Llama 4 Community License Agreement; no access, acceptance, or download is recorded.

Decision: not a fit for the known T4 test hardware and not cleared for acquisition.

## Next engineering step

1. Keep the production moderation service contract and fail-closed generation guard unchanged.
2. Audit openmoderate's exact pinned release, dependency tree, pretrained checkpoint source/licence/checksum, video sampling implementation, and security posture before any install.
3. If that audit is satisfactory, build a separate local-only adapter/prototype and test only benign synthetic fixtures plus safe edge cases. Record false positives, misses, latency, RAM/VRAM, and frame sampling coverage.
4. Do not present the prototype as complete moderation. A separate validated solution is still required for the uncovered safety domains and for reliable prompt and generated-media checks.
5. No production endpoint, credentials, cloud host, model download, licence acceptance, deployment, or generation activation is authorized by this review.

## Cost and hardware note

The package is self-hostable and advertises CPU operation, so it may be testable without a paid GPU host. Actual speed, memory, and zero-cost availability have not been measured in ASTRA. A free runtime is not guaranteed to be continuously available.

## ASTRA state after this review

- Moderation HTTPS transport and fail-closed gate: implemented.
- Moderation service contract: documented.
- Candidate selection: no production candidate approved.
- Real moderation classifier/service: not installed or configured.
- Wan weights and real inference: still not completed.
- Public generation: remains disabled.
