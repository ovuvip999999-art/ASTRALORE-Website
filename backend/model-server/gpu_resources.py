"""Validated GPU inventory observations and immutable model resource profiles.

This module is intentionally pure: it does not call nvidia-smi, reserve a device,
or authorize inference. Unbenchmarked model profiles are never schedulable.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

HOST_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
GPU_UUID_RE = re.compile(r"^GPU-[A-Fa-f0-9-]{16,80}$")
MODEL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$")
REVISION_RE = re.compile(r"^(?:[0-9a-f]{40}|sha256:[0-9a-f]{64})$")
IMAGE_DIGEST_RE = re.compile(r"^[A-Za-z0-9._/-]+@sha256:[0-9a-f]{64}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


class GPUResourceError(ValueError):
    """Raised when GPU inventory or model resource evidence is invalid."""


def _aware_utc(value: datetime, label: str) -> datetime:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise GPUResourceError(f"{label} must be timezone-aware.")
    return value.astimezone(timezone.utc)


def _bounded_int(value: int, *, minimum: int, maximum: int, label: str) -> None:
    if type(value) is not int or not minimum <= value <= maximum:
        raise GPUResourceError(f"{label} is outside the permitted bounds.")


@dataclass(frozen=True)
class GPUDeviceObservation:
    host_id: str
    gpu_uuid: str
    model_name: str
    total_vram_mb: int
    free_vram_mb: int
    observed_at: datetime
    driver_version: str

    def __post_init__(self) -> None:
        if not isinstance(self.host_id, str) or not HOST_ID_RE.fullmatch(self.host_id):
            raise GPUResourceError("GPU host identifier is invalid.")
        if not isinstance(self.gpu_uuid, str) or not GPU_UUID_RE.fullmatch(self.gpu_uuid):
            raise GPUResourceError("GPU UUID is invalid.")
        if not isinstance(self.model_name, str) or not 1 <= len(self.model_name.strip()) <= 128:
            raise GPUResourceError("GPU model name is invalid.")
        _bounded_int(self.total_vram_mb, minimum=1024, maximum=1024 * 1024, label="Total VRAM")
        _bounded_int(self.free_vram_mb, minimum=0, maximum=self.total_vram_mb, label="Free VRAM")
        _aware_utc(self.observed_at, "GPU observation timestamp")
        if not isinstance(self.driver_version, str) or not 1 <= len(self.driver_version.strip()) <= 64:
            raise GPUResourceError("GPU driver version is invalid.")

    def is_fresh(self, *, now: datetime, max_age_seconds: int = 30) -> bool:
        _bounded_int(max_age_seconds, minimum=1, maximum=300, label="GPU inventory max age")
        current = _aware_utc(now, "Current timestamp")
        observed = _aware_utc(self.observed_at, "GPU observation timestamp")
        age = current - observed
        return timedelta(0) <= age <= timedelta(seconds=max_age_seconds)

    def can_fit(self, required_vram_mb: int, *, now: datetime, max_age_seconds: int = 30) -> bool:
        _bounded_int(required_vram_mb, minimum=1, maximum=1024 * 1024, label="Required VRAM")
        return self.is_fresh(now=now, max_age_seconds=max_age_seconds) and self.free_vram_mb >= required_vram_mb


@dataclass(frozen=True)
class ModelExecutionProfile:
    model_id: str
    revision: str
    runtime_image_digest: str
    modality: str
    minimum_vram_mb: int
    safety_headroom_mb: int
    measured_peak_vram_mb: int | None = None
    benchmark_sample_count: int = 0
    benchmark_gpu_model: str | None = None
    benchmark_driver_version: str | None = None
    benchmark_settings_sha256: str | None = None
    measured_at: datetime | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.model_id, str) or not MODEL_ID_RE.fullmatch(self.model_id):
            raise GPUResourceError("Model ID is invalid.")
        if not isinstance(self.revision, str) or not REVISION_RE.fullmatch(self.revision):
            raise GPUResourceError("Model revision must be immutable.")
        if not isinstance(self.runtime_image_digest, str) or not IMAGE_DIGEST_RE.fullmatch(self.runtime_image_digest):
            raise GPUResourceError("Runtime image must use an immutable SHA-256 digest.")
        if self.modality not in {"image", "video"}:
            raise GPUResourceError("Model modality must be image or video.")
        _bounded_int(self.minimum_vram_mb, minimum=1024, maximum=131072, label="Minimum VRAM")
        _bounded_int(self.safety_headroom_mb, minimum=512, maximum=65536, label="VRAM safety headroom")
        _bounded_int(self.benchmark_sample_count, minimum=0, maximum=10000, label="Benchmark sample count")

        evidence = (
            self.measured_peak_vram_mb,
            self.benchmark_gpu_model,
            self.benchmark_driver_version,
            self.benchmark_settings_sha256,
            self.measured_at,
        )
        if self.benchmark_sample_count == 0:
            if any(value is not None for value in evidence):
                raise GPUResourceError("Unbenchmarked profiles cannot contain partial benchmark evidence.")
            return
        if self.benchmark_sample_count < 3 or any(value is None for value in evidence):
            raise GPUResourceError("A measured profile requires at least three samples and complete evidence.")
        _bounded_int(self.measured_peak_vram_mb, minimum=1024, maximum=131072, label="Measured peak VRAM")
        if not isinstance(self.benchmark_gpu_model, str) or not 1 <= len(self.benchmark_gpu_model.strip()) <= 128:
            raise GPUResourceError("Benchmark GPU model is invalid.")
        if not isinstance(self.benchmark_driver_version, str) or not 1 <= len(self.benchmark_driver_version.strip()) <= 64:
            raise GPUResourceError("Benchmark driver version is invalid.")
        if not isinstance(self.benchmark_settings_sha256, str) or not SHA256_RE.fullmatch(self.benchmark_settings_sha256):
            raise GPUResourceError("Benchmark settings digest must be SHA-256.")
        _aware_utc(self.measured_at, "Benchmark timestamp")

    @property
    def schedulable_vram_mb(self) -> int | None:
        """Return conservative admission memory only when benchmark evidence exists."""
        if self.benchmark_sample_count < 3 or self.measured_peak_vram_mb is None:
            return None
        return max(self.minimum_vram_mb, self.measured_peak_vram_mb + self.safety_headroom_mb)
