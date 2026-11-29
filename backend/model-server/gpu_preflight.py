"""Read-only GPU host preflight for ASTRA.

This script never installs packages, downloads model weights, starts containers,
or contacts external services. It reports whether the current runtime is suitable
for a temporary CUDA smoke test and whether it can host ASTRA's Docker sandbox.
"""
from __future__ import annotations

import json
import os
import platform
import shutil
import subprocess
import sys
from typing import Any


def _run(command: list[str], timeout: int = 8) -> dict[str, Any]:
    try:
        result = subprocess.run(
            command,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return {
            "available": result.returncode == 0,
            "returncode": result.returncode,
            "stdout": result.stdout.strip()[-4000:],
            "stderr": result.stderr.strip()[-2000:],
        }
    except FileNotFoundError:
        return {"available": False, "reason": "command_not_found"}
    except subprocess.TimeoutExpired:
        return {"available": False, "reason": "command_timeout"}
    except OSError as exc:
        return {"available": False, "reason": type(exc).__name__}


def collect_preflight() -> dict[str, Any]:
    report: dict[str, Any] = {
        "schema": "astra.gpu-preflight.v1",
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "machine": platform.machine(),
        "cuda": {"torch_installed": False, "available": False, "devices": []},
        "nvidia_smi": {"available": False},
        "docker": {"cli_available": False, "daemon_available": False},
    }

    try:
        import torch  # type: ignore[import-not-found]
    except ImportError:
        report["cuda"]["reason"] = "pytorch_not_installed"
    except Exception as exc:  # Runtime can fail during import on mismatched builds.
        report["cuda"]["reason"] = f"torch_import_error:{type(exc).__name__}"
    else:
        report["cuda"]["torch_installed"] = True
        report["cuda"]["torch_version"] = str(torch.__version__)
        report["cuda"]["torch_cuda_build"] = torch.version.cuda
        try:
            is_available = bool(torch.cuda.is_available())
            report["cuda"]["available"] = is_available
            if is_available:
                for index in range(torch.cuda.device_count()):
                    props = torch.cuda.get_device_properties(index)
                    report["cuda"]["devices"].append({
                        "index": index,
                        "name": props.name,
                        "total_vram_bytes": int(props.total_memory),
                        "compute_capability": (
                            f"{props.major}.{props.minor}"
                        ),
                    })
                    try:
                        free_bytes, total_bytes = torch.cuda.mem_get_info(index)
                        report["cuda"]["devices"][-1]["free_vram_bytes"] = int(free_bytes)
                        report["cuda"]["devices"][-1]["reported_total_vram_bytes"] = int(total_bytes)
                    except Exception:
                        pass
        except Exception as exc:
            report["cuda"]["reason"] = f"cuda_probe_error:{type(exc).__name__}"

    nvidia_smi = shutil.which("nvidia-smi")
    if nvidia_smi:
        report["nvidia_smi"] = _run([
            nvidia_smi,
            "--query-gpu=name,memory.total,driver_version",
            "--format=csv,noheader",
        ])

    docker = shutil.which("docker")
    report["docker"]["cli_available"] = docker is not None
    if docker:
        docker_info = _run([docker, "info", "--format", "{{.ServerVersion}}"])
        report["docker"]["daemon_available"] = docker_info["available"]
        if docker_info["available"]:
            report["docker"]["server_version"] = docker_info["stdout"]
        else:
            report["docker"]["daemon_reason"] = docker_info.get("reason", "docker_info_failed")

    cuda_devices = report["cuda"]["devices"]
    report["assessment"] = {
        "cuda_smoke_test_ready": bool(report["cuda"]["available"] and cuda_devices),
        "docker_sandbox_host_ready": bool(
            report["cuda"]["available"]
            and cuda_devices
            and report["docker"]["cli_available"]
            and report["docker"]["daemon_available"]
        ),
        "note": (
            "A CUDA notebook may be suitable for a temporary model smoke test "
            "without being suitable for ASTRA's Docker-isolated worker host."
        ),
    }
    return report


def main() -> int:
    print(json.dumps(collect_preflight(), indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
