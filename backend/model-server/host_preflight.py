"""Read-only preflight for an explicitly immutable ASTRA GPU runtime host.

Checks Docker daemon/image availability, NVIDIA device UUID/index identity,
device memory, and an actual CUDA allocation/matmul inside the selected
immutable runtime container. It does not mount models, download weights,
or enable generation.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
from typing import Any, Callable

from sandbox_policy import IMAGE_DIGEST_RE, IMAGE_ID_RE, SandboxConfig, validate_config

CUDA_PROBE = (
    "import torch; "
    "assert torch.version.cuda and torch.version.cuda.startswith('12.4'); "
    "assert torch.cuda.is_available(); "
    "assert torch.cuda.device_count() == 1; "
    "p=torch.cuda.get_device_properties(0); "
    "assert p.total_memory >= REQUIRED_VRAM_BYTES; "
    "x=torch.ones((16,16),device='cuda'); "
    "y=x@x; torch.cuda.synchronize(); "
    "assert y[0,0].item() == 16.0; "
    "print('ASTRA_CUDA_GPU_OK')"
)


class HostPreflightError(RuntimeError):
    """Sanitized host capability failure."""


def _run(command: list[str], runner: Callable[..., Any], *, timeout: int = 15):
    try:
        result = runner(
            command,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=timeout,
            check=False,
            shell=False,
        )
    except Exception:
        raise HostPreflightError("HOST_PREFLIGHT_COMMAND_FAILED") from None
    if getattr(result, "returncode", 1) != 0:
        raise HostPreflightError("HOST_PREFLIGHT_COMMAND_FAILED")
    return getattr(result, "stdout", "")


def run_host_preflight(
    config: SandboxConfig,
    *,
    required_vram_mb: int,
    expected_gpu_uuid: str,
    docker_runner: Callable[..., Any] = subprocess.run,
    gpu_runner: Callable[..., Any] = subprocess.run,
) -> dict[str, int | str]:
    if type(required_vram_mb) is not int or not 1024 <= required_vram_mb <= 131072:
        raise HostPreflightError("HOST_PREFLIGHT_REQUIREMENT_INVALID")
    if not isinstance(expected_gpu_uuid, str) or not re.fullmatch(
        r"GPU-[0-9a-fA-F-]{16,}", expected_gpu_uuid
    ):
        raise HostPreflightError("GPU_UUID_REQUIREMENT_INVALID")
    try:
        validate_config(config)
    except Exception:
        raise HostPreflightError("HOST_PREFLIGHT_CONFIG_INVALID") from None

    docker_version = _run(
        [config.docker_executable, "info", "--format", "{{.ServerVersion}}"],
        docker_runner,
    ).strip()
    if not docker_version or len(docker_version) > 64:
        raise HostPreflightError("DOCKER_DAEMON_UNAVAILABLE")

    if IMAGE_ID_RE.fullmatch(config.image):
        inspected_id = _run(
            [
                config.docker_executable,
                "image",
                "inspect",
                "--format",
                "{{.Id}}",
                config.image,
            ],
            docker_runner,
        ).strip()
        if not IMAGE_ID_RE.fullmatch(inspected_id) or inspected_id != config.image:
            raise HostPreflightError("RUNTIME_IMAGE_ID_UNVERIFIED")
    elif IMAGE_DIGEST_RE.fullmatch(config.image):
        raw_digests = _run(
            [
                config.docker_executable,
                "image",
                "inspect",
                "--format",
                "{{json .RepoDigests}}",
                config.image,
            ],
            docker_runner,
        ).strip()
        try:
            digests = json.loads(raw_digests)
        except (TypeError, ValueError):
            raise HostPreflightError("RUNTIME_IMAGE_DIGEST_UNVERIFIED") from None
        if not isinstance(digests, list) or config.image not in digests:
            raise HostPreflightError("RUNTIME_IMAGE_DIGEST_UNVERIFIED")
    else:
        raise HostPreflightError("RUNTIME_IMAGE_REFERENCE_INVALID")

    gpu_output = _run(
        [
            "nvidia-smi",
            "--query-gpu=index,uuid,memory.total,memory.free",
            "--format=csv,noheader,nounits",
        ],
        gpu_runner,
    )
    selected = None
    for line in gpu_output.splitlines():
        fields = [part.strip() for part in line.split(",")]
        if len(fields) != 4:
            continue
        index_text, gpu_uuid, total_text, free_text = fields
        if not index_text.isdigit() or not total_text.isdigit() or not free_text.isdigit():
            continue
        if not re.fullmatch(r"GPU-[0-9a-fA-F-]{16,}", gpu_uuid):
            continue
        if int(index_text) == int(config.gpu_device):
            selected = (gpu_uuid, int(total_text), int(free_text))
            break
    if selected is None:
        raise HostPreflightError("GPU_DEVICE_UNAVAILABLE")
    gpu_uuid, total_mb, free_mb = selected
    if gpu_uuid != expected_gpu_uuid:
        raise HostPreflightError("GPU_DEVICE_UUID_MISMATCH")
    if total_mb < required_vram_mb or free_mb < required_vram_mb:
        raise HostPreflightError("GPU_VRAM_INSUFFICIENT")

    probe = CUDA_PROBE.replace(
        "REQUIRED_VRAM_BYTES", str(required_vram_mb * 1024 * 1024)
    )
    try:
        probe_output = _run(
            [
                config.docker_executable, "run", "--rm",
                "--network", "none", "--read-only",
                "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=67108864",
                "--gpus", f"device={config.gpu_device}",
                "--entrypoint", "python", config.image, "-c", probe,
            ],
            docker_runner,
            timeout=120,
        )
    except HostPreflightError:
        raise HostPreflightError("CUDA_CONTAINER_PROBE_FAILED") from None
    if "ASTRA_CUDA_GPU_OK" not in probe_output:
        raise HostPreflightError("CUDA_CONTAINER_PROBE_FAILED")

    result: dict[str, int | str] = {
        "docker_server_version": docker_version,
        "runtime_image_reference": config.image,
        "gpu_device": config.gpu_device,
        "gpu_uuid": gpu_uuid,
        "gpu_total_vram_mb": total_mb,
        "gpu_free_vram_mb": free_mb,
        "required_vram_mb": required_vram_mb,
        "cuda_container_probe": "passed",
    }
    if IMAGE_ID_RE.fullmatch(config.image):
        result["runtime_image_id"] = config.image
    else:
        result["runtime_image_digest"] = config.image
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only ASTRA Docker/CUDA GPU host preflight.")
    parser.add_argument("--image", required=True, help="Immutable repository@sha256 digest or local sha256 Docker image ID.")
    parser.add_argument("--model-root", required=True, help="Existing administrator-controlled model directory.")
    parser.add_argument("--gpu-device", required=True, help="Explicit numeric NVIDIA GPU index.")
    parser.add_argument("--gpu-uuid", required=True, help="Stable NVIDIA GPU UUID expected for that index.")
    parser.add_argument("--min-vram-mb", required=True, type=int)
    args = parser.parse_args()
    config = SandboxConfig(
        image=args.image,
        model_directory=args.model_root,
        gpu_device=args.gpu_device,
    )
    try:
        result = run_host_preflight(
            config,
            required_vram_mb=args.min_vram_mb,
            expected_gpu_uuid=args.gpu_uuid,
        )
    except HostPreflightError as exc:
        print(exc.args[0])
        return 1
    print(json.dumps(result, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
