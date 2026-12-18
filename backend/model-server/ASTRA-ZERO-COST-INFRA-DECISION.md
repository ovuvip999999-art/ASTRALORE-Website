# ASTRA zero-cost infrastructure decision

Date: 2026-12-01
Branch: feature/astra-creative-skills
Status: planning decision only. No services were created, no credentials issued, no model was downloaded, and no production flags were changed.

## Decision

Do not designate a production moderation provider or a production GPU host yet. Keep generation disabled and retain the existing fail-closed moderation contract.

The repository's current moderation candidate review remains correct: `openmoderate` may be evaluated only as a non-authoritative local signal after dependency and model-artifact provenance review. It is not a complete safety gate.

## Moderation provider

### Candidate: openmoderate 1.1.6

- Upstream repository: https://github.com/karammm/openmoderate-image-moderation
- Declared project license: Apache-2.0.
- Local/self-hosted operation; upstream documents CPU and NVIDIA GPU support.
- Its published benchmark is small (475 reviewed photos) and does not benchmark nudity/sexual content, gore, or self-harm. The maintainers warn that zero-shot classification can miss subtle cases.
- Video is sampled by frames, not exhaustively analyzed as continuous temporal content. ASTRA must reject truncated/incomplete scans.
- Existing ASTRA review has not verified the complete transitive dependency licence set or immutable model-weight mapping.

Decision: no production approval. Do not wire this candidate into the production allow decision. A future isolated experiment may measure it on benign synthetic fixtures only, with all uncertain/incomplete results treated as review-required.

### Required production properties

A production moderation service must independently support:
1. Prompt checks for image and video.
2. Generated image checks.
3. Generated video checks with explicit completeness reporting.
4. Authenticated HTTPS, bounded requests, timeouts, and fail-closed behavior.
5. Documented model provenance, licence review, and independently evaluated safety performance.

A transport client, mock, benchmark, or one partial classifier is not a production moderation service.

## Zero-cost GPU options

### Existing Google Colab free T4

Use only for manually started, short-lived engineering experiments. Google's official FAQ says GPU availability and usage limits vary dynamically, resources are not guaranteed, and free runtimes may run for at most 12 hours depending on availability and usage. It is not a persistent production worker host.

### Kaggle Notebooks free GPU

Kaggle's official notebook documentation describes a free single Tesla P100 option, subject to availability and queueing. Treat it as an interactive notebook experiment only. It is not an always-on worker host, and the exact ASTRA runtime compatibility must be checked in a fresh session before any model load.

### Hugging Face ZeroGPU

ZeroGPU is the strongest candidate for a separate, limited public demo experiment, not for the current ASTRA worker architecture:
- Official documentation describes shared, dynamically allocated RTX Pro 6000 Blackwell hardware (48 GB or 96 GB modes).
- Free personal accounts can host up to two ZeroGPU Spaces if account eligibility conditions are met.
- Free accounts receive a daily GPU quota (currently documented as five minutes), and jobs queue according to available quota.
- ZeroGPU is currently Gradio-only and requires GPU work to run through the `@spaces.GPU` function model.
- ASTRA's pinned worker runtime currently targets PyTorch 2.5.1 / CUDA 12.4 / Diffusers 0.33.0, whereas the current ZeroGPU compatibility page documents PyTorch 2.8.0 and later. This is not a drop-in runtime match.

A ZeroGPU Space would require a separately reviewed demo adapter and runtime compatibility work. It must not be treated as a private, persistent Docker worker or connected directly to the production queue.

## Recommended path

1. Continue non-GPU engineering on the current branch.
2. Preserve the existing SD 3.5 Drive backup; do not re-download weights.
3. When a suitable interactive runtime is available, run a read-only environment preflight first.
4. Any model-license acceptance or gated model access must be reviewed and handled by an appropriate parent/guardian; do not bypass or fabricate acceptance.
5. If an experimental demo is later approved, isolate it from production queue, storage credentials, and worker enrollment.
6. Do not enable generation until a complete moderation service and a supported, authenticated GPU host are independently verified.

## Official references checked

- Google Colab FAQ: https://research.google.com/colaboratory/faq.html
- Kaggle Notebooks documentation: https://www.kaggle.com/docs/notebooks
- Hugging Face ZeroGPU documentation: https://huggingface.co/docs/hub/spaces-zerogpu
- Hugging Face GPU Spaces documentation: https://huggingface.co/docs/hub/spaces-gpus
- openmoderate upstream repository and published benchmark: https://github.com/karammm/openmoderate-image-moderation

## Current checkpoint

- Production moderation provider: none approved.
- Production GPU host: none approved.
- Existing worker authentication, enrollment, claim, heartbeat, and private asset code: retained; no live deployment performed.
- Generation flags: unchanged and disabled.
- Next engineering milestone: complete an isolated, reproducible runtime compatibility preflight and a moderation provenance/quality evaluation plan before any experiment.
