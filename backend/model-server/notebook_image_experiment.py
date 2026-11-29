"""Manual local-only SD3.5 notebook experiment; never a public worker."""
from __future__ import annotations
import argparse, hashlib, json, platform, sys
from datetime import datetime, timezone
from pathlib import Path
from threading import Event

MODEL_ID = "stabilityai/stable-diffusion-3.5-medium"
EXPERIMENT_PROMPT = "A cinematic view of a distant blue planet above an ancient observatory beneath a quiet starfield, detailed educational science illustration, no people, no text."

class NotebookExperimentError(RuntimeError):
    """Safe notebook experiment failure."""

def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()

def check_runtime(torch, diffusers_version: str) -> dict:
    if sys.version_info[:2] != (3, 12):
        raise NotebookExperimentError("ASTRA notebook runner requires Python 3.12.")
    if not str(torch.__version__).startswith("2.5.1"):
        raise NotebookExperimentError("PyTorch must match ASTRA's pinned 2.5.1 runtime.")
    if str(torch.version.cuda) != "12.4" or diffusers_version != "0.33.0":
        raise NotebookExperimentError("CUDA 12.4 and Diffusers 0.33.0 are required.")
    if not torch.cuda.is_available():
        raise NotebookExperimentError("No CUDA GPU is available.")
    try:
        free, total = torch.cuda.mem_get_info()
        gpu = torch.cuda.get_device_name(0)
    except Exception:
        raise NotebookExperimentError("GPU readiness inspection failed.") from None
    return {"python": platform.python_version(), "torch": str(torch.__version__),
            "cuda": str(torch.version.cuda), "diffusers": diffusers_version,
            "gpu": str(gpu), "free_vram_mb": free // 1048576,
            "total_vram_mb": total // 1048576}

def run_experiment(*, manifest_path: Path, model_root: Path, output_root: Path,
                   owner_license_reviewed: bool, seed: int = 12345) -> dict:
    if owner_license_reviewed is not True:
        raise NotebookExperimentError("Adult project owner must review the exact model terms first.")
    # Fixed benign test prompt: no arbitrary prompt input before a moderation path exists.
    prompt = EXPERIMENT_PROMPT
    try:
        import torch, diffusers
        from PIL import Image
        from runtime_manifest import load_manifest_json, verify_model_artifacts
        from sd35_adapter import SD35MediumAdapter
    except ImportError:
        raise NotebookExperimentError("Pinned ASTRA runtime dependencies are missing.") from None

    runtime = check_runtime(torch, diffusers.__version__)
    models = verify_model_artifacts(
        load_manifest_json(manifest_path.read_text(encoding="utf-8")),
        model_root=model_root,
    )
    if len(models) != 1:
        raise NotebookExperimentError("Manifest must contain exactly one model.")
    model = models[0]
    if (model.get("model_id") != MODEL_ID or model.get("modality") != "image"
        or model.get("runtime") != "diffusers"
        or model.get("license_id") != "stabilityai-community-license"
        or model.get("license_reviewed_by_owner") is not True
        or model.get("allow_remote_code") is not False):
        raise NotebookExperimentError("Model identity or owner-reviewed license gate failed.")

    output_root.mkdir(parents=True, exist_ok=True)
    if output_root.is_symlink():
        raise NotebookExperimentError("Output root cannot be a symlink.")
    run_dir = output_root.resolve(strict=True) / "single-image-experiment"
    run_dir.mkdir(mode=0o700)
    adapter = SD35MediumAdapter.load(model, model_dir=model_root)
    result = adapter.generate({"request": {
        "compiled_prompt": prompt, "width": 512, "height": 512,
        "num_inference_steps": 20, "guidance_scale": 4.5, "seed": seed,
    }}, output_dir=run_dir, cancel_event=Event())
    try:
        with Image.open(result) as image:
            image.verify()
        with Image.open(result) as image:
            if image.format != "PNG" or image.size != (512, 512):
                raise NotebookExperimentError("Output PNG dimensions/format did not validate.")
    except NotebookExperimentError:
        raise
    except Exception:
        raise NotebookExperimentError("Output image failed full decode validation.") from None

    metadata = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "model_id": model["model_id"], "model_revision": model["revision"],
        "runtime": runtime, "width": 512, "height": 512, "steps": 20,
        "seed": seed, "prompt_sha256": hashlib.sha256(prompt.encode()).hexdigest(),
        "output_sha256": _sha256(result), "validation": "png-decode-and-dimensions-passed",
        "scope": "local-internal-experiment-only",
        "moderation": "not-performed; do-not-publish-or-upload",
    }
    meta = run_dir / "experiment-metadata.json"
    meta.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    return {"image_path": str(result), "metadata_path": str(meta), **metadata}

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--model-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--owner-license-reviewed", action="store_true",
        help="Confirm the authorized adult project owner reviewed the exact model terms.")
    parser.add_argument("--seed", type=int, default=12345)
    args = parser.parse_args()
    try:
        result = run_experiment(manifest_path=args.manifest, model_root=args.model_root,
            output_root=args.output_root, prompt=args.prompt,
            owner_license_reviewed=args.owner_license_reviewed, seed=args.seed)
    except NotebookExperimentError as exc:
        print(f"ASTRA NOTEBOOK BLOCKED: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
