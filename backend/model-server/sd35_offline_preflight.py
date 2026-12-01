"""Read-only SD3.5 compatibility preflight.

Checks the pinned Python/package/CUDA runtime and verifies an already-present
model snapshot against its manifest. It never installs, downloads, loads model
weights, runs inference, changes license attestations, or contacts services.
"""
from __future__ import annotations

import argparse
import importlib.metadata
import json
import platform
import sys
from pathlib import Path
from typing import Any

MODEL_ID = "stabilityai/stable-diffusion-3.5-medium"
MODEL_REVISION = "b940f670f0eda2d07fbb75229e779da1ad11eb80"
EXPECTED_PACKAGES = {
    "torch": "2.5.1",
    "diffusers": "0.33.0",
    "transformers": "4.46.3",
    "accelerate": "1.2.1",
    "huggingface-hub": "0.27.0",
    "safetensors": "0.4.5",
    "tokenizers": "0.20.3",
    "numpy": "1.26.4",
    "Pillow": "11.0.0",
}


def _base_version(value: str) -> str:
    return str(value).split("+", 1)[0]


def run_preflight(
    *,
    manifest_path: str | Path,
    model_root: str | Path,
    python_version: tuple[int, int] | None = None,
    package_versions: dict[str, str] | None = None,
    torch_module: Any | None = None,
) -> dict[str, Any]:
    """Return a sanitized report; a pass is compatibility only, not launch approval."""
    py = python_version or sys.version_info[:2]
    packages = package_versions or {}
    report: dict[str, Any] = {
        "schema": "astra.sd35-offline-preflight.v1",
        "python": f"{py[0]}.{py[1]}",
        "expected_python": "3.12",
        "packages": {},
        "cuda": {"available": False},
        "model": {"verified": False},
        "inference_performed": False,
        "network_used": False,
        "license_review": "must_be_confirmed_separately_by_an_authorized_adult_project_owner",
        "production_worker_approved": False,
        "generation_enabled": False,
    }
    failures: list[str] = []

    if tuple(py) != (3, 12):
        failures.append("PYTHON_VERSION_MISMATCH")

    for package, expected in EXPECTED_PACKAGES.items():
        actual = packages.get(package)
        if actual is None:
            try:
                actual = importlib.metadata.version(package)
            except importlib.metadata.PackageNotFoundError:
                actual = None
        report["packages"][package] = {"actual": actual, "expected": expected}
        if actual is None or _base_version(actual) != expected:
            failures.append(f"PACKAGE_VERSION_MISMATCH:{package}")

    if torch_module is None:
        try:
            import torch as torch_module  # type: ignore[import-not-found]
        except Exception:
            torch_module = None

    if torch_module is None:
        failures.append("PYTORCH_IMPORT_FAILED")
    else:
        torch_version = _base_version(str(getattr(torch_module, "__version__", "")))
        cuda_build = str(getattr(getattr(torch_module, "version", None), "cuda", None))
        report["cuda"]["torch_version"] = str(getattr(torch_module, "__version__", "unknown"))
        report["cuda"]["build"] = cuda_build
        if torch_version != "2.5.1":
            failures.append("PYTORCH_VERSION_MISMATCH")
        if cuda_build != "12.4":
            failures.append("CUDA_BUILD_MISMATCH")
        try:
            available = bool(torch_module.cuda.is_available())
            count = int(torch_module.cuda.device_count()) if available else 0
            report["cuda"]["available"] = available and count > 0
            report["cuda"]["device_count"] = count
            if not available or count < 1:
                failures.append("CUDA_GPU_UNAVAILABLE")
            else:
                props = torch_module.cuda.get_device_properties(0)
                free_bytes, total_bytes = torch_module.cuda.mem_get_info(0)
                report["cuda"].update({
                    "device_name": str(props.name),
                    "total_vram_mb": int(total_bytes // 1048576),
                    "free_vram_mb": int(free_bytes // 1048576),
                })
        except Exception:
            failures.append("CUDA_DEVICE_INSPECTION_FAILED")

    # Avoid hashing many gigabytes when the runtime is already incompatible.
    if not failures:
        try:
            from runtime_manifest import load_manifest_json, verify_model_artifacts

            raw = Path(manifest_path).read_text(encoding="utf-8")
            models = verify_model_artifacts(
                load_manifest_json(raw),
                model_root=model_root,
            )
            if len(models) != 1:
                raise ValueError("Expected exactly one model.")
            model = models[0]
            if (
                model.get("model_id") != MODEL_ID
                or model.get("revision") != MODEL_REVISION
                or model.get("modality") != "image"
                or model.get("runtime") != "diffusers"
                or model.get("allow_remote_code") is not False
                or model.get("license_id") != "stabilityai-community-license"
            ):
                raise ValueError("Model identity or runtime policy mismatch.")
            min_vram_mb = int(model["min_vram_mb"])
            cuda_report = report["cuda"]
            if cuda_report.get("total_vram_mb", 0) < min_vram_mb:
                failures.append("GPU_TOTAL_VRAM_BELOW_MANIFEST_REQUIREMENT")
            if cuda_report.get("free_vram_mb", 0) < min_vram_mb:
                failures.append("GPU_FREE_VRAM_BELOW_MANIFEST_REQUIREMENT")
            report["model"] = {
                "verified": True,
                "model_id": model["model_id"],
                "revision": model["revision"],
                "artifact_count": len(model["files"]),
                "manifest_min_vram_mb": min_vram_mb,
                "manifest_license_review_flag": model["license_reviewed_by_owner"],
            }
        except Exception as exc:
            # Do not print local paths, file names, or exception details.
            failures.append(f"MODEL_MANIFEST_OR_CHECKSUM_FAILED:{type(exc).__name__}")

    report["failures"] = failures
    report["compatibility_preflight_passed"] = not failures and report["model"]["verified"]
    report["next_step"] = (
        "Compatibility only. No inference or worker launch is authorized."
        if report["compatibility_preflight_passed"]
        else "Stop here. Do not install, download, load weights, or run inference."
    )
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--model-root", type=Path, required=True)
    args = parser.parse_args()
    report = run_preflight(manifest_path=args.manifest, model_root=args.model_root)
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["compatibility_preflight_passed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
