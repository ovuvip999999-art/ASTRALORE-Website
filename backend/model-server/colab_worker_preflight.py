"""Read-only Colab compatibility preflight for ASTRA's production worker.

This module never claims jobs, starts inference, changes GPU registration, or
enables generation. It only verifies local worker composition when run inside
a Colab runtime. The production worker remains Docker-sandboxed.
"""
from __future__ import annotations

import json
import os
import shutil
from typing import Mapping, Any


class ColabPreflightError(RuntimeError):
    """Sanitized Colab preflight failure."""


def is_colab_runtime(environ: Mapping[str, str]) -> bool:
    return bool(
        environ.get("COLAB_RELEASE_TAG", "").strip()
        or environ.get("COLAB_BACKEND_VERSION", "").strip()
        or environ.get("COLAB_GPU", "").strip()
    )


def assess_colab_worker(
    environ: Mapping[str, str] | None = None,
    *,
    which=shutil.which,
    worker_builder=None,
) -> dict[str, Any]:
    """Inspect whether this Colab session can compose the existing safe worker.

    A successful result is still only local preflight: it does not prove that
    the remote server accepted this host, that a GPU device is enabled, or that
    a heartbeat/job round trip works.
    """
    env = dict(os.environ if environ is None else environ)
    report: dict[str, Any] = {
        "runtime": "colab" if is_colab_runtime(env) else "not_colab",
        "local_worker_preflight": "blocked",
        "remote_registration": "not_verified",
        "generation_enabled": False,
        "jobs_claimed": False,
        "blockers": [],
    }

    if report["runtime"] != "colab":
        report["blockers"].append("COLAB_RUNTIME_NOT_DETECTED")
        return report

    if which("nvidia-smi") is None:
        report["blockers"].append("NVIDIA_GPU_TOOLING_UNAVAILABLE")
    if which("docker") is None:
        report["blockers"].append("DOCKER_CLI_UNAVAILABLE")

    if report["blockers"]:
        return report

    # Defer all deep checks to the same production composition root used by
    # the real worker. This validates Docker GPU passthrough, immutable runtime
    # image, model manifest/checksums/license gate, moderation, queue client,
    # private storage, and host identity without claiming a job.
    if worker_builder is None:
        from worker_process import build_worker_from_env
        worker_builder = build_worker_from_env

    try:
        worker = worker_builder(env)
        if worker is None:
            raise ColabPreflightError("WORKER_COMPOSITION_RETURNED_EMPTY")
    except Exception:
        report["blockers"].append("PRODUCTION_WORKER_PREFLIGHT_FAILED")
        return report

    report["local_worker_preflight"] = "passed"
    report["remote_registration"] = "not_verified"
    report["next_required_check"] = (
        "Verify authenticated server-side GPU registration and a fresh worker "
        "heartbeat before enabling any queue claims."
    )
    return report


def main() -> int:
    report = assess_colab_worker()
    print(json.dumps(report, separators=(",", ":")))
    return 0 if report["local_worker_preflight"] == "passed" else 2


if __name__ == "__main__":
    raise SystemExit(main())
