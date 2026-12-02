"""Offline structural readiness checks for staged ASTRA model packages.

Reads local metadata only; never imports model libraries, executes model code,
downloads weights, or claims that inference will succeed.
"""
from __future__ import annotations

import argparse
import errno
import hashlib
import json
import os
import stat
import struct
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


def _open_regular_file_nofollow(path: Path, *, unsafe_error: str, read_error: str):
    """Open one regular file without following a final-component symlink."""
    nofollow = getattr(os, "O_NOFOLLOW", 0)
    if not nofollow:
        try:
            preopen = path.lstat()
        except OSError:
            raise ModelReadinessError(read_error) from None
        if stat.S_ISLNK(preopen.st_mode):
            raise ModelReadinessError(unsafe_error)
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | nofollow
    try:
        fd = os.open(path, flags)
        info = os.fstat(fd)
    except OSError as exc:
        if exc.errno == errno.ELOOP:
            raise ModelReadinessError(unsafe_error) from None
        raise ModelReadinessError(read_error) from None
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        raise ModelReadinessError(unsafe_error)
    return fd, info


def _read_fd_bounded(fd: int, *, expected_size: int, max_bytes: int) -> bytes:
    if not 1 <= expected_size <= max_bytes:
        raise ValueError("file size outside bounds")
    chunks = []
    remaining = expected_size
    while remaining:
        chunk = os.read(fd, min(65536, remaining))
        if not chunk:
            raise ValueError("file changed while reading")
        chunks.append(chunk)
        remaining -= len(chunk)
    if os.read(fd, 1):
        raise ValueError("file grew while reading")
    return b"".join(chunks)


def _verify_fd_unchanged(fd: int, before) -> None:
    after = os.fstat(fd)
    if (
        not stat.S_ISREG(after.st_mode)
        or (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns)
        != (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns)
    ):
        raise ValueError("file changed while reading")


def _read_json_object(path: Path) -> dict[str, Any]:
    fd = None
    try:
        fd, info = _open_regular_file_nofollow(
            path, unsafe_error="MODEL_METADATA_FILE_UNSAFE",
            read_error="MODEL_METADATA_FILE_INVALID",
        )
        if not 1 <= info.st_size <= 1_000_000:
            raise ModelReadinessError("MODEL_METADATA_FILE_SIZE_INVALID")
        raw = _read_fd_bounded(fd, expected_size=info.st_size, max_bytes=1_000_000)
        _verify_fd_unchanged(fd, info)
        value = json.loads(
            raw.decode("utf-8"),
            object_pairs_hook=_reject_duplicate_json_keys,
            parse_constant=_reject_json_constant,
        )
    except ModelReadinessError:
        raise
    except (OSError, UnicodeDecodeError, ValueError, TypeError):
        raise ModelReadinessError("MODEL_METADATA_FILE_INVALID") from None
    finally:
        if fd is not None:
            os.close(fd)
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


def _safetensors_files(
    component_dir: Path,
    *,
    header_cache: dict[Path, dict[str, Any]],
    budget: dict[str, int],
) -> list[Path]:
    found = []
    try:
        for path in component_dir.rglob("*.safetensors"):
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
                raise ModelReadinessError("MODEL_WEIGHT_FILE_UNSAFE")
            if info.st_size < 16:
                raise ModelReadinessError("MODEL_WEIGHT_FILE_TOO_SMALL")
            header = _read_safetensors_header(path, budget=budget)
            header_cache[path.resolve()] = header
            found.append(path)
    except ModelReadinessError:
        raise
    except OSError:
        raise ModelReadinessError("MODEL_WEIGHT_DIRECTORY_UNREADABLE") from None
    return found


# Header-only Safetensors inspection limits. No tensor payload is read.
MAX_SAFETENSORS_HEADER_BYTES = 64 * 1024 * 1024
MAX_TOTAL_SAFETENSORS_HEADER_BYTES = 128 * 1024 * 1024
MAX_TOTAL_SAFETENSORS_TENSORS = 2_000_000
MAX_SAFETENSORS_INDEX_BYTES = 16 * 1024 * 1024
MAX_SAFETENSORS_INDEX_FILES = 4096
MAX_SAFETENSORS_INDEX_ENTRIES = 2_000_000
MAX_SAFETENSORS_SHARDS_PER_INDEX = 4096
SAFETENSORS_DTYPE_BITS = {
    "BOOL": 8, "U8": 8, "I8": 8,
    "F8_E5M2": 8, "F8_E4M3": 8, "F8_E8M0": 8,
    "F8_E4M3FNUZ": 8, "F8_E5M2FNUZ": 8,
    "I16": 16, "U16": 16, "F16": 16, "BF16": 16,
    "I32": 32, "U32": 32, "F32": 32,
    "I64": 64, "U64": 64, "F64": 64, "C64": 64,
    "F6_E2M3": 6, "F6_E3M2": 6, "F4": 4,
}


def _reject_duplicate_json_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def _reject_json_constant(_value):
    raise ValueError("non-standard JSON constant")


def _read_safetensors_header(path: Path, *, budget: dict[str, int] | None = None) -> dict[str, Any]:
    """Validate Safetensors metadata and byte ranges without reading tensor payloads."""
    fd = None
    try:
        fd, info = _open_regular_file_nofollow(
            path, unsafe_error="MODEL_WEIGHT_FILE_UNSAFE",
            read_error="MODEL_SAFETENSORS_READ_FAILED",
        )
        if info.st_size < 10:
            raise ModelReadinessError("MODEL_SAFETENSORS_FILE_TOO_SMALL")
        prefix = os.read(fd, 8)
        if len(prefix) != 8:
            raise ModelReadinessError("MODEL_SAFETENSORS_HEADER_INVALID")
        header_size = struct.unpack("<Q", prefix)[0]
        if header_size < 2 or header_size > MAX_SAFETENSORS_HEADER_BYTES:
            raise ModelReadinessError("MODEL_SAFETENSORS_HEADER_SIZE_INVALID")
        if budget is not None and budget["header_bytes"] + header_size > MAX_TOTAL_SAFETENSORS_HEADER_BYTES:
            raise ModelReadinessError("MODEL_SAFETENSORS_AGGREGATE_HEADER_LIMIT")
        if header_size > info.st_size - 8:
            raise ModelReadinessError("MODEL_SAFETENSORS_HEADER_TRUNCATED")
        header_chunks = bytearray()
        while len(header_chunks) < header_size:
            chunk = os.read(fd, min(65536, header_size - len(header_chunks)))
            if not chunk:
                raise ModelReadinessError("MODEL_SAFETENSORS_HEADER_INVALID")
            header_chunks.extend(chunk)
        raw_header = bytes(header_chunks)
        _verify_fd_unchanged(fd, info)
        if not raw_header.startswith(b"{"):
            raise ModelReadinessError("MODEL_SAFETENSORS_HEADER_INVALID")
    except ModelReadinessError:
        raise
    except OSError:
        raise ModelReadinessError("MODEL_SAFETENSORS_READ_FAILED") from None
    except ValueError:
        raise ModelReadinessError("MODEL_SAFETENSORS_READ_FAILED") from None
    finally:
        if fd is not None:
            os.close(fd)

    try:
        header = json.loads(
            raw_header.decode("utf-8"),
            object_pairs_hook=_reject_duplicate_json_keys,
            parse_constant=_reject_json_constant,
        )
    except (UnicodeDecodeError, ValueError, TypeError):
        raise ModelReadinessError("MODEL_SAFETENSORS_HEADER_JSON_INVALID") from None
    if not isinstance(header, dict):
        raise ModelReadinessError("MODEL_SAFETENSORS_HEADER_NOT_OBJECT")

    metadata = header.pop("__metadata__", {})
    if not isinstance(metadata, dict) or any(
        not isinstance(key, str) or not isinstance(value, str)
        for key, value in metadata.items()
    ):
        raise ModelReadinessError("MODEL_SAFETENSORS_METADATA_INVALID")

    data_size = info.st_size - 8 - header_size
    ranges = []
    if not header:
        raise ModelReadinessError("MODEL_SAFETENSORS_NO_TENSORS")
    for name, tensor in header.items():
        if not isinstance(name, str) or not name or not isinstance(tensor, dict):
            raise ModelReadinessError("MODEL_SAFETENSORS_TENSOR_ENTRY_INVALID")
        dtype = tensor.get("dtype")
        shape = tensor.get("shape")
        offsets = tensor.get("data_offsets")
        if not isinstance(dtype, str) or dtype not in SAFETENSORS_DTYPE_BITS:
            raise ModelReadinessError("MODEL_SAFETENSORS_DTYPE_UNSUPPORTED")
        if not isinstance(shape, list) or any(
            isinstance(dim, bool) or not isinstance(dim, int) or dim < 0 or dim > (2**48 - 1)
            for dim in shape
        ):
            raise ModelReadinessError("MODEL_SAFETENSORS_SHAPE_INVALID")
        if not isinstance(offsets, list) or len(offsets) != 2 or any(
            isinstance(offset, bool) or not isinstance(offset, int) or offset < 0
            for offset in offsets
        ):
            raise ModelReadinessError("MODEL_SAFETENSORS_OFFSETS_INVALID")
        begin, end = offsets
        if begin > end or end > data_size:
            raise ModelReadinessError("MODEL_SAFETENSORS_OFFSETS_OUT_OF_RANGE")

        elements = 1
        for dimension in shape:
            elements *= dimension
            if elements > (2**127 - 1):
                raise ModelReadinessError("MODEL_SAFETENSORS_SHAPE_OVERFLOW")
        expected_bytes = (elements * SAFETENSORS_DTYPE_BITS[dtype] + 7) // 8
        if end - begin != expected_bytes:
            raise ModelReadinessError("MODEL_SAFETENSORS_TENSOR_SIZE_MISMATCH")
        ranges.append((begin, end))

    if budget is not None:
        if budget["tensor_count"] + len(header) > MAX_TOTAL_SAFETENSORS_TENSORS:
            raise ModelReadinessError("MODEL_SAFETENSORS_AGGREGATE_TENSOR_LIMIT")

    ranges.sort()
    cursor = 0
    for begin, end in ranges:
        if begin != cursor:
            raise ModelReadinessError("MODEL_SAFETENSORS_DATA_GAP_OR_OVERLAP")
        cursor = end
    if cursor != data_size:
        raise ModelReadinessError("MODEL_SAFETENSORS_DATA_NOT_FULLY_INDEXED")
    if budget is not None:
        budget["header_bytes"] += header_size
        budget["tensor_count"] += len(header)
    return header


def _validate_safetensors_shard_indexes(
    root: Path,
    declared: set[str],
    *,
    header_cache: dict[Path, dict[str, Any]],
    budget: dict[str, int],
) -> None:
    """Check every local shard index against its shard headers and manifest inventory."""
    try:
        indexes = sorted(root.rglob("*.safetensors.index.json"))
    except OSError:
        raise ModelReadinessError("MODEL_SAFETENSORS_INDEX_SCAN_FAILED") from None
    if len(indexes) > MAX_SAFETENSORS_INDEX_FILES:
        raise ModelReadinessError("MODEL_SAFETENSORS_INDEX_FILE_LIMIT")
    total_index_entries = 0
    for index_path in indexes:
        fd = None
        try:
            fd, info = _open_regular_file_nofollow(
                index_path, unsafe_error="MODEL_SAFETENSORS_INDEX_UNSAFE",
                read_error="MODEL_SAFETENSORS_INDEX_INVALID",
            )
            if not 1 <= info.st_size <= MAX_SAFETENSORS_INDEX_BYTES:
                raise ModelReadinessError("MODEL_SAFETENSORS_INDEX_SIZE_INVALID")
            raw_index = _read_fd_bounded(
                fd, expected_size=info.st_size, max_bytes=MAX_SAFETENSORS_INDEX_BYTES,
            )
            _verify_fd_unchanged(fd, info)
            index = json.loads(
                raw_index.decode("utf-8"),
                object_pairs_hook=_reject_duplicate_json_keys,
                parse_constant=_reject_json_constant,
            )
        except ModelReadinessError:
            raise
        except (OSError, UnicodeDecodeError, ValueError, TypeError):
            raise ModelReadinessError("MODEL_SAFETENSORS_INDEX_INVALID") from None
        finally:
            if fd is not None:
                os.close(fd)
        if not isinstance(index, dict) or not isinstance(index.get("weight_map"), dict) or not index["weight_map"]:
            raise ModelReadinessError("MODEL_SAFETENSORS_WEIGHT_MAP_INVALID")
        total_index_entries += len(index["weight_map"])
        if total_index_entries > MAX_SAFETENSORS_INDEX_ENTRIES:
            raise ModelReadinessError("MODEL_SAFETENSORS_INDEX_ENTRY_LIMIT")

        mapped: dict[str, set[str]] = {}
        for tensor_name, filename in index["weight_map"].items():
            if not isinstance(tensor_name, str) or not tensor_name:
                raise ModelReadinessError("MODEL_SAFETENSORS_WEIGHT_MAP_INVALID")
            if (
                not isinstance(filename, str)
                or not filename.endswith(".safetensors")
                or Path(filename).name != filename
                or filename in (".", "..")
            ):
                raise ModelReadinessError("MODEL_SAFETENSORS_SHARD_NAME_INVALID")
            mapped.setdefault(filename, set()).add(tensor_name)

        if len(mapped) > MAX_SAFETENSORS_SHARDS_PER_INDEX:
            raise ModelReadinessError("MODEL_SAFETENSORS_SHARD_COUNT_LIMIT")
        actual_shards = set()
        for filename, expected_tensors in mapped.items():
            shard_path = index_path.parent / filename
            try:
                shard_info = shard_path.lstat()
                relative = shard_path.relative_to(root).as_posix()
            except (OSError, ValueError):
                raise ModelReadinessError("MODEL_SAFETENSORS_SHARD_MISSING") from None
            if stat.S_ISLNK(shard_info.st_mode) or not stat.S_ISREG(shard_info.st_mode):
                raise ModelReadinessError("MODEL_SAFETENSORS_SHARD_UNSAFE")
            if relative not in declared:
                raise ModelReadinessError("MODEL_SAFETENSORS_SHARD_NOT_IN_MANIFEST")
            actual_shards.add(filename)
            cache_key = shard_path.resolve()
            shard_header = header_cache.get(cache_key)
            if shard_header is None:
                shard_header = _read_safetensors_header(shard_path, budget=budget)
                header_cache[cache_key] = shard_header
            if set(shard_header) != expected_tensors:
                raise ModelReadinessError("MODEL_SAFETENSORS_WEIGHT_MAP_MISMATCH")

        present_shards = {
            path.name for path in index_path.parent.glob("*.safetensors")
            if path.is_file() and not path.is_symlink()
        }
        if present_shards != actual_shards:
            raise ModelReadinessError("MODEL_SAFETENSORS_INDEX_SHARD_SET_MISMATCH")
        if index_path.relative_to(root).as_posix() not in declared:
            raise ModelReadinessError("MODEL_SAFETENSORS_INDEX_NOT_IN_MANIFEST")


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
    header_cache: dict[Path, dict[str, Any]] = {}
    header_budget = {"header_bytes": 0, "tensor_count": 0}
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
            weights = _safetensors_files(
                component_dir,
                header_cache=header_cache,
                budget=header_budget,
            )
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
    _validate_safetensors_shard_indexes(
        root,
        declared,
        header_cache=header_cache,
        budget=header_budget,
    )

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
