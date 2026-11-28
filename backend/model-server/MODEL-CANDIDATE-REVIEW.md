# ASTRA model candidate review — 28 November 2026

Status: **evaluation candidates only; not production selections**.

This review records primary-source license and hardware notes before any weights are downloaded. It does not authorize model access, GPU execution, paid hosting, or production enablement.

## Image candidate

### Stability AI — Stable Diffusion 3.5 Medium

- Model ID: `stabilityai/stable-diffusion-3.5-medium`
- Task: text-to-image.
- License: Stability AI Community License, not Apache/MIT. The model card states free research/non-commercial/commercial use for individuals or organizations with less than USD 1 million in total annual revenue; above that threshold an Enterprise License is required.
- Access: the Hugging Face model card is gated and requires agreement to the license and acknowledgement of Stability AI's privacy policy. A parent/account owner must review the full current agreement and any account/data implications before accepting it or downloading weights.
- Hardware note: Stability AI's own release article reports 9.9 GB VRAM for SD 3.5 Medium excluding text encoders. Hugging Face Diffusers' current SD3 documentation explains that the pipeline uses three text encoders and is challenging below 24 GB VRAM; CPU model offload is recommended for most commodity hardware. These are upstream notes, not an ASTRA deployment guarantee. The full pipeline must be measured with all text encoders, VAE, precision, resolution, and concurrency settings.
- Primary sources:
  - Model card and license summary: https://huggingface.co/stabilityai/stable-diffusion-3.5-medium
  - Full license linked by the model card: https://huggingface.co/stabilityai/stable-diffusion-3.5-medium/blob/main/LICENSE.md
  - Stability AI hardware/license announcement: https://stability.ai/news-updates/introducing-stable-diffusion-3-5
  - Hugging Face Diffusers SD3 pipeline and memory notes: https://huggingface.co/docs/diffusers/main/api/pipelines/stable_diffusion/stable_diffusion_3

Decision: **keep as the first image evaluation candidate, pending adult license review and a measured hardware budget**. Do not accept the gated terms or download weights as part of this code-only milestone.

## Video candidate

### Wan AI — Wan2.1 T2V 1.3B

- Model ID: `Wan-AI/Wan2.1-T2V-1.3B-Diffusers`
- Task: text-to-video, 480p baseline.
- License: Apache 2.0 according to the official Diffusers-format model card. Preserve the Apache licence text and required notices; audit third-party components and their licences separately before redistribution.
- Hardware note: the original Wan2.1 model card reports 8.19 GB VRAM and approximately four minutes for a five-second 480p video on an RTX 4090 without quantization/optimizations. The current Diffusers Wan guide separately reports about 13 GB VRAM for its T2V example. Use at least the Diffusers figure as a planning reference, then measure the exact local configuration; neither figure is an ASTRA benchmark or a guarantee on other GPUs.
- Initial Diffusers baseline: 832×480, 81 frames at 16 fps (about 5.06 seconds), with 480p flow shift. The official Diffusers example uses WanPipeline, a float32 VAE, bfloat16 pipeline weights, and CPU offload.
- Quality note: the official repository says the 1.3B checkpoint is primarily suitable for 480p; 720p results are less stable because of limited training at that resolution. This is a text-to-video checkpoint; do not treat it as a proven image-to-video solution.
- Owner-signature clarification: Apache 2.0 itself does not require a separate adult signature or gated click-through acceptance. ASTRA now has a narrow code-owned exception for this exact model ID, pinned revision `0fad780a534b6463e45facd96134c9f345acfa5b`, and `apache-2.0` identifier. This is not a legal opinion or a blanket permission to bypass source-platform age/account terms, third-party component licences, required notices, safety checks, or infrastructure approvals. Do not bypass any platform age or account rules.
- Primary sources:
  - Diffusers-format model card: https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B-Diffusers
  - Original model card and upstream 8.19 GB / RTX 4090 claim: https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B
  - Official Diffusers pipeline and 13 GB VRAM note: https://huggingface.co/docs/diffusers/en/api/pipelines/wan
  - Official repository and license: https://github.com/Wan-Video/Wan2.1

Decision: **keep as the first video evaluation candidate for 480p text-to-video** at pinned revision `0fad780a534b6463e45facd96134c9f345acfa5b`. No separate parent signature is required by Apache 2.0 itself. Remaining gates are dependency/security review, source-platform terms, verified artifacts, and measured hardware limits.

## Selection gates before any model runtime is enabled

1. Review the complete license text and redistribution/derivative obligations. For gated terms, an adult account owner must review and accept them; ASTRA must not automate acceptance.
2. Record the immutable upstream commit/revision and checksums for every model file and runtime dependency. Never load a floating `main` revision in production.
3. Confirm all model components (text encoders, VAE, tokenizer, schedulers, adapters) have compatible licenses and pinned revisions.
4. Measure peak VRAM, RAM, disk, generation latency, cold-start time, and cancellation behavior on the actual approved host.
5. Run the ASTRA blind benchmark pack with identical prompts/seeds/settings where possible; publish no quality claims until human ratings and artifact rates are reviewed.
6. Add per-modality hard timeouts, concurrency limits, queue caps, disk quotas, and an explicit no-cost/owner-approved infrastructure policy.
7. Keep generation disabled until all gates pass and the owner separately approves a deployment.

## Current ASTRA state

- No model weights have been downloaded.
- No model IDs are enabled in the server catalog by default.
- No GPU host, paid inference, or deployment is configured.
- The Cloudflare Worker fail-closed generation guard remains in place.
- These candidates do not make ASTRA an independently trained foundation model. ASTRA owns its orchestration and serving system; these would be self-hosted third-party open-weight models under their respective licenses.


## Hosted image route: Cloudflare Workers AI FLUX.2 Klein 4B — 29 November 2026

- Model ID: `@cf/black-forest-labs/flux-2-klein-4b`.
- Cloudflare's official model page describes it as a Cloudflare-hosted text-to-image model and documents invocation through `env.AI.run()`. The repository already contains an adapter targeting this model with portrait, landscape, and square output dimensions.
- Cloudflare's current pricing page states that Workers AI has a shared 10,000-Neuron daily allocation on Workers Free. Workers Free requests beyond the allowance fail; Workers Paid usage above the allowance is billable. The allocation is shared across models and account workloads, not reserved for ASTRA.
- Consequently this is a plausible route for a limited image proof-of-life only if the account is confirmed to be on Workers Free and the shared usage budget is monitored. It is not a zero-cost guarantee on Workers Paid and not an unlimited generation plan.
- ASTRA currently has an unconditional creative-generation 503 guard because its per-user Supabase quota cannot account for other Workers AI consumption. Do not remove it based only on the published free allocation.
- The same provider's video path targets a separately metered third-party video model; it is not a free video route and must stay disabled for the zero-budget project.
- This hosted model is not ASTRA's own trained model. ASTRA remains the product/orchestration layer; the inference model is provided by Cloudflare.
- Primary sources: https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/ ; https://developers.cloudflare.com/workers-ai/platform/pricing/ ; https://developers.cloudflare.com/workers-ai/configuration/bindings/
