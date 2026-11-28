"""Offline structural readiness checks for staged ASTRA model packages.

Reads local metadata only; never imports model libraries, executes model code,
downloads weights, or claims that inference will succeed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import stat
from pathlib import Path
from typing import Any

from runtime_manifest import RuntimeManifestError, load_manifest_json, verify_model_artifacts

SD35_ID = "stabilityai/stable-diffusion-3.5-medium"
WAN_ID = "Wan-AI/Wan2.1-T2V-1.3B-Diffusers"

PROFILES = {
    SD35_ID: {
        "pinned_revision": "b940f670f0eda2d07fbb75229e779da1ad11eb80",
        "model_index_diffusers_version": "0.30.3.dev0",
        "model_index_sha256": "a1481b76a2671ba7380975f5a670b06f48cf896b4100286a9a93409deb84f10e",
        "runtime": "diffusers",
        "modality": "image",
        "pipeline_class": "StableDiffusion3Pipeline",
        "model_index_components": {
            "scheduler": ["diffusers", "FlowMatchEulerDiscreteScheduler"],
            "text_encoder": ["transformers", "CLIPTextModelWithProjection"],
            "text_encoder_2": ["transformers", "CLIPTextModelWithProjection"],
            "text_encoder_3": ["transformers", "T5EncoderModel"],
            "tokenizer": ["transformers", "CLIPTokenizer"],
            "tokenizer_2": ["transformers", "CLIPTokenizer"],
            "tokenizer_3": ["transformers", "T5TokenizerFast"],
            "transformer": ["diffusers", "SD3Transformer2DModel"],
            "vae": ["diffusers", "AutoencoderKL"],
        },
        "components": {
            "scheduler": ("scheduler_config.json",),
            "text_encoder": ("config.json",),
            "text_encoder_2": ("config.json",),
            "text_encoder_3": ("config.json",),
            "tokenizer": ("tokenizer_config.json",),
            "tokenizer_2": ("tokenizer_config.json",),
            "tokenizer_3": ("tokenizer_config.json",),
            "transformer": ("config.json",),
            "vae": ("config.json",),
        },
        "weight_components": ("text_encoder", "text_encoder_2", "text_encoder_3", "transformer", "vae"),
    },
    WAN_ID: {
        "pinned_revision": "0fad780a534b6463e45facd96134c9f345acfa5b",
        "model_index_diffusers_version": "0.33.0.dev0",
        "model_index_sha256": "04f94bc2845359c15816acad1ed3c469da3a1136ec67b5439d22b3a0a4cae20e",
        "runtime": "wan-video",
        "modality": "video",
        "pipeline_class": "WanPipeline",
        "model_index_components": {
            "scheduler": ["diffusers", "UniPCMultistepScheduler"],
            "text_encoder": ["transformers", "UMT5EncoderModel"],
            "tokenizer": ["transformers", "T5TokenizerFast"],
            "transformer": ["diffusers", "WanTransformer3DModel"],
            "vae": ["diffusers", "AutoencoderKLWan"],
        },
        "components": {
            "scheduler": ("scheduler_config.json",),
            "text_encoder": ("config.json",),
            "tokenizer": ("tokenizer_config.json",),
            "transformer": ("config.json",),
            "vae": ("config.json",),
        },
        "weight_components": ("text_encoder", "transformer", "vae"),
    },
}


class ModelReadinessError(ValueError):
    """Sanitized offline model package validation failure."""


def _read_json_object(path: Path) -> dict[str, Any]:
    try:
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
            raise ModelReadinessError("MODEL_METADATA_FILE_UNSAFE")
        if not 1 <= info.st_size <= 1_000_000:
            raise ModelReadinessError("MODEL_METADATA_FILE_SIZE_INVALID")
        with path.open("r", encoding="utf-8") as handle:
            value = json.load(handle)
    except ModelReadinessError:
        raise
    except (OSError, UnicodeDecodeError, ValueError):
        raise ModelReadinessError("MODEL_METADATA_FILE_INVALID") from None
    if not isinstance(value, dict):
        raise ModelReadinessError("MODEL_METADATA_MUST_BE_JSON_OBJECT")
    return value


def _require_regular_file(path: Path, *, min_bytes: int = 1) -> None:
    try:
        info = path.lstat()
    except OSError:
        raise ModelReadinessError("MODEL_COMPONENT_FILE_MISSING") from None
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
        raise ModelReadinessError("MODEL_COMPONENT_FILE_UNSAFE")
    if info.st_size < min_bytes:
        raise ModelReadinessError("MODEL_COMPONENT_FILE_TOO_SMALL")


def _safetensors_files(component_dir: Path) -> list[Path]:
    found = []
    try:
        for path in component_dir.rglob("*.safetensors"):
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
                raise ModelReadinessError("MODEL_WEIGHT_FILE_UNSAFE")
            if info.st_size < 16:
                raise ModelReadinessError("MODEL_WEIGHT_FILE_TOO_SMALL")
            found.append(path)
    except ModelReadinessError:
        raise
    except OSError:
        raise ModelReadinessError("MODEL_WEIGHT_DIRECTORY_UNREADABLE") from None
    return found


def _model_index_fingerprint(model_index: dict[str, Any], profile: dict[str, Any]) -> str:
    """Hash a canonical projection of the pinned pipeline metadata, not raw JSON formatting."""
    fields = ("_class_name", "_diffusers_version", *profile["model_index_components"].keys())
    projection = {key: model_index.get(key) for key in fields}
    canonical = json.dumps(projection, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()


def inspect_model_package(model: dict[str, Any], *, model_root: str | Path) -> dict[str, Any]:
    """Check one already checksum-verified model's expected Diffusers layout."""
    profile = PROFILES.get(model.get("model_id"))
    if profile is None:
        raise ModelReadinessError("MODEL_PROFILE_UNSUPPORTED")
    if model.get("runtime") != profile["runtime"] or model.get("modality") != profile["modality"]:
        raise ModelReadinessError("MODEL_PROFILE_MISMATCH")
    if model.get("revision") != profile["pinned_revision"]:
        raise ModelReadinessError("MODEL_REVISION_NOT_PINNED")

    root_input = Path(model_root)
    if root_input.is_symlink():
        raise ModelReadinessError("MODEL_ROOT_SYMLINK_FORBIDDEN")
    try:
        root = root_input.resolve(strict=True)
    except (OSError, RuntimeError):
        raise ModelReadinessError("MODEL_ROOT_UNAVAILABLE") from None
    if not root.is_dir():
        raise ModelReadinessError("MODEL_ROOT_NOT_DIRECTORY")

    model_index_path = root / "model_index.json"
    model_index = _read_json_object(model_index_path)
    if model_index.get("_class_name") != profile["pipeline_class"]:
        raise ModelReadinessError("MODEL_PIPELINE_CLASS_MISMATCH")
    for component, expected_class in profile["model_index_components"].items():
        if model_index.get(component) != expected_class:
            raise ModelReadinessError("MODEL_COMPONENT_CLASS_MISMATCH")
    if model_index.get("_diffusers_version") != profile["model_index_diffusers_version"]:
        raise ModelReadinessError("MODEL_DIFFUSERS_METADATA_VERSION_MISMATCH")
    if _model_index_fingerprint(model_index, profile) != profile["model_index_sha256"]:
        raise ModelReadinessError("MODEL_INDEX_FINGERPRINT_MISMATCH")

    checked_components = []
    required_metadata = {"model_index.json"}
    declared = set()
    for item in model["files"]:
        try:
            resolved = Path(item["resolved_path"]).resolve(strict=True)
            relative = resolved.relative_to(root).as_posix()
        except (OSError, KeyError, TypeError, ValueError, RuntimeError):
            raise ModelReadinessError("MODEL_MANIFEST_PATH_INVALID") from None
        declared.add(relative)

    if "model_index.json" not in declared:
        raise ModelReadinessError("MODEL_MANIFEST_OMITS_REQUIRED_METADATA")

    for component, required_files in profile["components"].items():
        component_dir = root / component
        try:
            info = component_dir.lstat()
        except OSError:
            raise ModelReadinessError("MODEL_COMPONENT_DIRECTORY_MISSING") from None
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
            raise ModelReadinessError("MODEL_COMPONENT_DIRECTORY_UNSAFE")

        for filename in required_files:
            path = component_dir / filename
            _require_regular_file(path)
            _read_json_object(path)
            required_metadata.add(f"{component}/{filename}")

        if component in profile["weight_components"]:
            weights = _safetensors_files(component_dir)
            if not weights:
                raise ModelReadinessError("MODEL_COMPONENT_WEIGHTS_MISSING")
            for path in weights:
                relative = path.relative_to(root).as_posix()
                if relative not in declared:
                    raise ModelReadinessError("MODEL_WEIGHT_FILE_NOT_IN_MANIFEST")
        checked_components.append(component)

    if not required_metadata.issubset(declared):
        raise ModelReadinessError("MODEL_MANIFEST_OMITS_REQUIRED_METADATA")

    actual_files = set()
    try:
        for path in root.rglob("*"):
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode):
                raise ModelReadinessError("MODEL_PACKAGE_SYMLINK_FORBIDDEN")
            if stat.S_ISDIR(info.st_mode):
                continue
            if not stat.S_ISREG(info.st_mode):
                raise ModelReadinessError("MODEL_PACKAGE_NONREGULAR_FILE_FORBIDDEN")
            actual_files.add(path.relative_to(root).as_posix())
    except ModelReadinessError:
        raise
    except OSError:
        raise ModelReadinessError("MODEL_PACKAGE_TRAVERSAL_FAILED") from None
    if actual_files != declared:
        raise ModelReadinessError("MODEL_PACKAGE_FILES_DO_NOT_MATCH_MANIFEST")

    return {
        "model_id": model["model_id"],
        "revision": model["revision"],
        "profile": profile["pipeline_class"],
        "checked_components": checked_components,
        "structure_valid": True,
        "license_reviewed_by_owner": model.get("license_reviewed_by_owner") is True,
        "inference_eligible": model.get("license_reviewed_by_owner") is True,
        "inference_performed": False,
    }


def inspect_manifest(raw_manifest: str, *, model_root: str | Path) -> list[dict[str, Any]]:
    manifest = load_manifest_json(raw_manifest)
    verified = verify_model_artifacts(manifest, model_root=model_root)
    reports = []
    for model in verified:
        try:
            reports.append(inspect_model_package(model, model_root=model_root))
        except ModelReadinessError as exc:
            reports.append({
                "model_id": model["model_id"],
                "revision": model["revision"],
                "structure_valid": False,
                "inference_eligible": False,
                "inference_performed": False,
                "error": str(exc),
            })
    return reports


def main() -> int:
    parser = argparse.ArgumentParser(description="Offline ASTRA model package readiness check.")
    parser.add_argument("--manifest", required=True, help="Path to an existing runtime manifest JSON.")
    parser.add_argument("--model-root", required=True, help="Administrator-staged model directory.")
    args = parser.parse_args()
    try:
        manifest_path = Path(args.manifest)
        if manifest_path.is_symlink() or not manifest_path.is_file() or manifest_path.stat().st_size > 1_000_000:
            raise ModelReadinessError("MODEL_MANIFEST_FILE_INVALID")
        raw = manifest_path.read_text(encoding="utf-8")
        reports = inspect_manifest(raw, model_root=args.model_root)
    except (OSError, UnicodeDecodeError, RuntimeManifestError, ModelReadinessError):
        print(json.dumps({"status": "blocked", "error": "MODEL_READINESS_CHECK_FAILED"}, separators=(",", ":")))
        return 1
    print(json.dumps({"status": "inspected", "models": reports}, separators=(",", ":")))
    return 0 if reports and all(item.get("structure_valid") and item.get("inference_eligible") for item in reports) else 2


if __name__ == "__main__":
    raise SystemExit(main())
