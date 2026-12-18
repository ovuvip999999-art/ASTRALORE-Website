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
- Video inspection samples frames (default 1 frame/second), not every frame and not temporal content. More importantly, the upstream result exposes a `truncated` flag but its `is_safe` property is computed only from detected segments; an adapter must explicitly reject any truncated or incomplete scan instead of trusting `is_safe` alone. The upstream security guidance also says video decoding runs FFmpeg on untrusted input and recommends a restricted container with no internal-network access.
- Source audit pinned to upstream repository commit `5c2c734fe5774726237eeb19d28cacb6f08b386f` (package version `1.1.6`). Its package metadata declares Apache-2.0, but runtime dependencies are lower-bounded rather than exactly pinned (`torch>=2.0`, `open_clip_torch>=2.20`, etc.); ASTRA would need a reviewed lockfile/SBOM before even an isolated install. The default preset resolves `ViT-B-32` / `laion2b_s34b_b79k` through OpenCLIP. The corresponding LAION Hugging Face model card declares MIT; one 605 MB safetensors artifact page exposes SHA-256 `74813fbcdc750f235c9784c367ca1394d2a5c25eb0aac92761752ac239db7cff`. This identifies a candidate artifact, but does not prove the current package loader fetches that exact file/revision. That exact mapping and all dependency licences remain unverified.
- The upstream `io.py` supports URL input; ASTRA's prototype must accept only already-staged local files and must not expose URL fetching.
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
2. Complete a lockfile/SBOM and verify the exact OpenCLIP checkpoint revision/file/hash mapping. The source-level audit found a video truncation semantic that must be handled fail-closed, plus a default sampling rate that is not exhaustive.
3. Only after the provenance and dependency audit, consider a separate local-only experiment on benign synthetic fixtures. Keep it outside the production worker and treat any incomplete/truncated video scan as indeterminate. Record false positives, misses, latency, RAM/VRAM, and frame sampling coverage.
4. Do not present the prototype as complete moderation. A separate validated solution is still required for the uncovered safety domains and for reliable prompt and generated-media checks.
5. No production endpoint, credentials, cloud host, model download, licence acceptance, deployment, or generation activation is authorized by this review.

## Cost and hardware note

The package is self-hostable and advertises CPU operation, so it may be testable without a paid GPU host. Actual speed, memory, and zero-cost availability have not been measured in ASTRA. A free runtime is not guaranteed to be continuously available.

## ASTRA state after this review

- Moderation HTTPS transport and fail-closed gate: implemented.
- Moderation service contract: documented.
- Candidate selection: no production candidate approved; openmoderate source audit found material limitations and an adapter-level fail-closed requirement.
- Audited upstream source: `karammm/openmoderate-image-moderation` commit `5c2c734fe5774726237eeb19d28cacb6f08b386f`, package version `1.1.6`.
- Audited default CLIP candidate: `ViT-B-32` / `laion2b_s34b_b79k`; LAION model card lists MIT, but exact loader-to-artifact immutable revision mapping is not verified.
- Real moderation classifier/service: not installed or configured.
- Wan weights and real inference: still not completed.
- Public generation: remains disabled.


## PyPI release provenance follow-up — 29 November 2026

- PyPI release metadata for `openmoderate==1.1.6` reports Trusted Publishing provenance tied to upstream repository commit `5c2c734fe5774726237eeb19d28cacb6f08b386f`.
- Published wheel SHA-256: `399202983f8df8e2c1721238c2c2e1611acbd6dca7f9093313cb0b91a77e54fa`.
- Published source archive SHA-256: `a6df780135bae3cb26418cf4f7626bd975cd3e70105a716dbe98d67b6b740ce9`.
- This improves package-artifact traceability, but does not verify the exact model checkpoint revision/file fetched by the runtime, the complete transitive dependency licence set, or the runtime's actual video scan completeness. PyPI provenance is not a security or suitability audit.
- Decision unchanged: do not install or execute the package yet. First produce a complete dependency lock/SBOM and verify the immutable model artifact mapping. Any later experiment must remain isolated, local-only, synthetic-fixture-only, and non-authoritative; incomplete video scans remain indeterminate.


## OpenCLIP checkpoint repository follow-up — 29 November 2026

- The OpenCLIP pretrained registry maps the `ViT-B-32` / `laion2b_s34b_b79k` tag to Hugging Face repository `laion/CLIP-ViT-B-32-laion2B-s34B-b79K` (registry source: `mlfoundations/open_clip`).
- Hugging Face identifies that repository as MIT-licensed. Its current visible repository revision is `1a25a446712ba5ee05982a381eed697ef9b435cf`.
- The repository exposes a 605 MB safetensors artifact named `model.safetensors`; its published SHA-256 is `74813fbcdc750f235c9784c367ca1394d2a5c25eb0aac92761752ac239db7cff`. The repository also exposes other weight filenames/variants, so this checksum alone does not establish which file the OpenCLIP loader will select for the package's default tag.
- Important unresolved point: the package's default model tag does not itself pin an immutable Hugging Face revision. We have not verified the exact file-selection path used by the package at the reviewed source commit, nor that the selected file is byte-identical to the recorded safetensors artifact. Therefore the package-to-checkpoint mapping remains **unverified** and the package remains **not approved for installation**.
- A safe future prototype would need an explicit immutable model revision, a verified selected-file checksum, and a controlled local-path load (not a moving default tag), plus a complete dependency lock/SBOM. This is a design requirement only; no model was downloaded or loaded.
- Decision unchanged: no package installation, no weights download, no inference, no production moderation approval, and no generation activation.


## Video API semantics verified against upstream guide — 29 November 2026

- The upstream video guide documents a default sampling rate of 1 frame per second; it explicitly warns that content between sampled frames is not observed. Increasing the sampling rate reduces, but does not eliminate, temporal blind spots.
- The guide documents an optional `max_duration` and a `result.truncated` indicator when analysis stops early. The service rejects inputs beyond its configured maximum rather than treating a partial scan as complete.
- Integration rule for ASTRA: only a complete result with an explicit `truncated == false`, a valid scan result, and no review flags may proceed to the ordinary decision policy. Missing/invalid truncation metadata, truncated results, decode errors, and timeouts must map to indeterminate/review or unavailable—not allow. A sampled scan is never proof that every moment was inspected.
- This is a contract-level requirement only. The candidate package remains uninstalled; no model weights or media were downloaded, and no classifier was run.
- Decision remains unchanged: the candidate is not approved as ASTRA's production moderation service. It may only be considered for an isolated non-production evaluation after exact artifact mapping and dependency/SBOM work.


## Runtime loader and dependency declaration audit — 29 November 2026

The pinned upstream source tree was inspected directly at commit `5c2c734fe5774726237eeb19d28cacb6f08b386f`:

- `pyproject.toml` declares lower-bounded dependencies (`torch>=2.0`, `open_clip_torch>=2.20`, `pillow>=9.0`, `numpy>=1.21`, `pyyaml>=6.0`) and does not include a resolved dependency lockfile. The video extra adds `opencv-python-headless>=4.10`.
- `src/openmoderate/engine/clip_engine.py` calls `open_clip.create_model_and_transforms(model_name, pretrained=pretrained, cache_dir=cache_dir)`. The default `pretrained` value is the mutable OpenCLIP registry tag `laion2b_s34b_b79k`; this call does not pass an immutable Hugging Face revision, artifact filename, or expected checksum.
- Therefore the previously identified repository revision and safetensors checksum are not proven to be the exact artifact selected by this loader. The mapping is not immutable or verified, and the runtime dependency graph is not locked.
- `src/openmoderate/video.py` reports `truncated` and `stopped_early` separately. Its result's `is_safe` property is based on absence of detected segments and does not itself require a complete scan. ASTRA's adapter must independently reject either incomplete condition and must never rely on `is_safe` alone.

Decision unchanged: no installation or weight download. The candidate remains unsuitable as ASTRA's sole production moderation provider. A non-production experiment would require an independently resolved lockfile/SBOM, immutable artifact verification, sandboxing of native video decoding, and independent safety coverage. No production integration is authorized.



## Cloudflare-hosted moderation route audit — 29 November 2026

- Confirmed the account owner reports the Cloudflare Workers plan is Free. Official Workers AI documentation states a shared 10,000-Neuron daily allocation on Workers Free; when exhausted, further inference requests fail with account-limit error 3036 / HTTP 429. The allocation resets at 00:00 UTC. This is an account-wide service limit, not an ASTRA-reserved allowance.
- Confirmed the existing image model ID `@cf/black-forest-labs/flux-2-klein-4b` is listed as Cloudflare-hosted and its documented multipart invocation matches the ASTRA adapter's payload contract. Current published output pricing is 26.05 Neurons per 512×512 output tile. Approximate output-only planning: a 1024×1024 image covers four 512×512 tiles (about 104.2 Neurons); larger aspect ratios may cover more tiles. Actual billed usage should be checked in the Cloudflare dashboard; do not treat the estimate as an account usage reading.
- Evaluated Cloudflare-hosted safety-related options at catalog level:
  - `@cf/meta/llama-guard-3-8b` is explicitly described as a text prompt/response safety classifier. Its documented contract does not establish inspection of image bytes, so it cannot be the sole generated-image moderation provider.
  - Cloudflare's current vision catalog includes general image-understanding models (for example Moondream) and general Image Classification models (for example ResNet-50). Their published descriptions do not establish a validated safety taxonomy, decision thresholds, or reliable coverage for sexual content, self-harm, graphic imagery, and other ASTRA policy categories. Captioning/classifying an image generally is not equivalent to a validated moderation classifier.
  - A multimodal decision model being able to accept images is not, by itself, evidence of moderation accuracy. It would require an explicit safety taxonomy, validation dataset, adversarial testing, calibrated thresholds, and fail-closed integration before consideration.
- Decision: no Cloudflare-hosted candidate is approved as ASTRA's complete prompt + generated-image + generated-video moderation service on the evidence reviewed. Do not replace the current fail-closed gate with Llama Guard text-only checks or generic vision captions.
- Cost note: the Free-plan hard quota prevents Workers AI usage from silently becoming paid overage while the account remains on Workers Free. It does not reserve capacity for ASTRA; all Workers AI workloads on the account share the same daily pool. ASTRA still needs a conservative local creative-use cap to preserve capacity for chat and other account workloads.
- No live model was called, no model or moderation weights were downloaded, no account usage was queried, no migration or secret was changed, and no generation was enabled. The Worker guard remains active.




## Candidate D — Xyran local image-safety SDK — 29 November 2026

Repository: https://github.com/mingshenhk/xyran
Package: https://pypi.org/project/xyran/1.3.0/
Model: https://huggingface.co/MingSafeR/xyran-image-safety

What appears useful:
- The SDK declares Apache-2.0; its README says the bundled third-party ONNX model is redistributed under MIT metadata.
- The published 1.3.0 package includes a roughly 21.1 MB wheel and bundles a pinned ONNX model, so model weights are not downloaded at inference time.
- The README identifies the model source commit as `eb8b0b203952b70db191e990217174af4af39767`, file `onnx/image-safety-classifier-s.onnx`, size 23,701,765 bytes, SHA-256 `fef443ed68ae25ed693b6fef9e456071692ed3963cff4168acb39c3de6f017e7`.
- It offers local CPU inference and frame-aware scanning for GIF/WebP animations. Its stated scores cover sexual and graphic image risk.

Why it is not production-cleared:
- It is an image classifier, not a prompt moderation model. Its documented score set is limited and does not establish comprehensive coverage of all ASTRA policy areas.
- GIF/WebP animation scanning is not proof of MP4/video moderation. The default smart animation strategy is explicitly non-exhaustive for longer animations; ASTRA would need to require an exhaustive scan or treat incomplete coverage as indeterminate.
- The project itself warns that false positives and false negatives occur, and that results vary across photography, anime/manga, illustrations, and AI-generated images. This is especially relevant to ASTRA's intended illustration-heavy output.
- PyPI reports the 1.3.0 release as Beta, uploaded September 7, 2026, by one maintainer, with no release provenance attestation. Package metadata alone does not independently establish the integrity of the bundled package or the suitability of its thresholds.
- No independent ASTRA-specific evaluation has been run. The model has not been installed, downloaded, or executed.

Decision: promising candidate for a strictly local, non-production image-signal experiment after source/package review, but not a standalone production moderator and not a complete prompt+image+video safety service. No install, download, license acceptance, service configuration, or generation activation is authorized by this audit. Keep the Worker generation guard unchanged.

