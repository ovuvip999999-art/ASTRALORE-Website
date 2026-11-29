"""GenerationAdapter bridge that delegates one exact model job to Docker.

This adapter does not load model weights in the worker process. The supplied
executor must mount the same administrator-controlled model root at /models
and use a digest-pinned image containing astra_sandbox_entrypoint.
"""
from __future__ import annotations

import threading
from datetime import datetime, timedelta, timezone
from uuid import UUID
from pathlib import Path
from typing import Any

from sandbox_executor import DockerSandboxExecutor, SandboxExecutionError
from gpu_launch_lock import GpuLaunchLock, GpuLaunchLockError
from worker_client import WorkerClientError
from runtime_errors import GenerationError
from license_policy import model_license_gate_satisfied


class SandboxGenerationAdapter:
    def __init__(
        self,
        *,
        executor: DockerSandboxExecutor,
        verified_model: dict[str, Any],
        worker_client: Any | None = None,
        worker_id: str | None = None,
    ) -> None:
        if not isinstance(executor, DockerSandboxExecutor):
            raise ValueError("A configured DockerSandboxExecutor is required.")
        if not isinstance(verified_model, dict):
            raise ValueError("A verified model manifest entry is required.")
        model_id = verified_model.get("model_id")
        revision = verified_model.get("revision")
        files = verified_model.get("files")
        if (
            not isinstance(model_id, str) or not model_id
            or not isinstance(revision, str) or not revision
            or not isinstance(files, list) or not files
            or not model_license_gate_satisfied(verified_model)
        ):
            raise ValueError("Verified model metadata and its applicable licence gate are required.")
        if worker_client is not None and (
            not isinstance(worker_id, str) or not 1 <= len(worker_id.strip()) <= 100
            or not executor.launch_lock_path
        ):
            raise ValueError("Worker launch fencing requires a worker identity and shared lock path.")
        self.executor = executor
        self.worker_client = worker_client
        self.worker_id = worker_id.strip() if isinstance(worker_id, str) else None
        self.model_id = model_id
        self.revision = revision
        self.modality = verified_model.get("modality")
        runtime = verified_model.get("runtime")
        if (runtime, self.modality) not in {("diffusers", "image"), ("wan-video", "video")}:
            raise ValueError("Model runtime and modality are not supported by the trusted sandbox entrypoint.")
        self.manifest_entry = {
            key: verified_model[key]
            for key in (
                "model_id", "revision", "modality", "min_vram_mb",
                "max_width", "max_height", "max_pixels", "runtime",
                "allow_remote_code", "license_id", "license_reviewed_by_owner",
            )
        }
        self.manifest_entry["files"] = [
            {
                "path": item["path"],
                "sha256": item["sha256"],
                "size_bytes": item["size_bytes"],
            }
            for item in files
        ]

    def generate(
        self,
        job: dict[str, Any],
        *,
        output_dir: Path,
        cancel_event: threading.Event,
    ) -> Path:
        if not isinstance(job, dict) or not isinstance(job.get("request"), dict):
            raise GenerationError("INVALID_JOB_REQUEST", retryable=False)
        if job.get("model_id") != self.model_id:
            raise GenerationError("MODEL_RUNTIME_UNAVAILABLE", retryable=False)
        if job.get("modality") != self.modality:
            raise GenerationError("MODEL_RUNTIME_UNAVAILABLE", retryable=False)
        request_revision = job["request"].get("model_revision")
        if request_revision != self.revision:
            raise GenerationError("MODEL_RUNTIME_UNAVAILABLE", retryable=False)
        if cancel_event.is_set():
            raise GenerationError("CANCELLED_BY_USER", retryable=False)

        # Never forward lease tokens, owner IDs, storage metadata, or other
        # control-plane fields into the model container. The runtime receives
        # only the generation fields its code-owned adapters consume.
        allowed_request_fields = {
            "compiled_prompt", "prompt", "negative_prompt", "width", "height",
            "duration_seconds", "num_inference_steps", "guidance_scale", "seed",
        }
        request = job["request"]
        safe_request = {
            key: request[key]
            for key in allowed_request_fields
            if key in request
        }
        job_id = job.get("id")
        if not isinstance(job_id, str) or not 1 <= len(job_id) <= 128:
            raise GenerationError("INVALID_JOB_REQUEST", retryable=False)
        reservation_id = job.get("gpu_reservation_id")
        try:
            parsed_reservation_id = UUID(reservation_id)
        except (TypeError, ValueError, AttributeError):
            raise GenerationError("GPU_RESERVATION_REQUIRED", retryable=False) from None
        if str(parsed_reservation_id) != reservation_id.lower():
            raise GenerationError("GPU_RESERVATION_REQUIRED", retryable=False)
        payload = {
            "model_id": self.model_id,
            "model_revision": self.revision,
            "job": {
                "id": job_id,
                "reservation_id": reservation_id,
                "model_id": self.model_id,
                "modality": self.modality,
                "request": safe_request,
            },
            "manifest": {"models": [self.manifest_entry]},
        }
        try:
            if self.worker_client is None:
                return self.executor.execute(
                    payload,
                    output_dir=output_dir,
                    cancel_event=cancel_event,
                )

            lease_token = job.get("lease_token")
            try:
                parsed_lease_token = UUID(lease_token)
            except (TypeError, ValueError, AttributeError):
                raise GenerationError("GPU_RESERVATION_REQUIRED", retryable=False) from None
            if str(parsed_lease_token) != lease_token.lower():
                raise GenerationError("GPU_RESERVATION_REQUIRED", retryable=False)

            lock = GpuLaunchLock(self.executor.launch_lock_path)
            with lock:
                def retry_exact(operation):
                    try:
                        return operation()
                    except WorkerClientError:
                        # Retry only the identical nonce/identity. Every launch
                        # transition RPC is idempotent for that exact request.
                        return operation()

                try:
                    intent = retry_exact(lambda: self.worker_client.begin_gpu_launch_intent(
                        job_id=job_id,
                        lease_token=lease_token,
                        reservation_id=reservation_id,
                        worker_id=self.worker_id,
                    ))
                except WorkerClientError:
                    raise GenerationError(
                        "GPU_LAUNCH_STATE_UNCONFIRMED",
                        retryable=False,
                        hold_reservation=True,
                    ) from None
                nonce = intent.get("launch_intent_nonce") if isinstance(intent, dict) else None
                try:
                    parsed_nonce = UUID(nonce)
                except (TypeError, ValueError, AttributeError):
                    raise GenerationError(
                        "GPU_LAUNCH_STATE_UNCONFIRMED",
                        retryable=False,
                        hold_reservation=True,
                    ) from None
                if str(parsed_nonce) != nonce.lower():
                    raise GenerationError(
                        "GPU_LAUNCH_STATE_UNCONFIRMED",
                        retryable=False,
                        hold_reservation=True,
                    )

                def abort_intent() -> bool:
                    return abort_intent()

                expiry_value = intent.get("launch_intent_expires_at") if isinstance(intent, dict) else None
                try:
                    if not isinstance(expiry_value, str):
                        raise ValueError("missing launch intent expiry")
                    expiry = datetime.fromisoformat(expiry_value.replace("Z", "+00:00"))
                    now = datetime.now(timezone.utc)
                    if expiry.tzinfo is None or expiry.utcoffset() is None:
                        raise ValueError("launch intent expiry must include a timezone")
                    if expiry <= now:
                        if abort_intent():
                            raise GenerationError("GPU_LAUNCH_INTENT_EXPIRED", retryable=True)
                        raise GenerationError(
                            "GPU_LAUNCH_STATE_UNCONFIRMED",
                            retryable=False,
                            hold_reservation=True,
                        )
                    if expiry > now + timedelta(minutes=5):
                        raise ValueError("launch intent expiry exceeds the accepted bound")
                except GenerationError:
                    raise
                except WorkerClientError:
                    raise GenerationError(
                        "GPU_LAUNCH_STATE_UNCONFIRMED",
                        retryable=False,
                        hold_reservation=True,
                    ) from None
                except (TypeError, ValueError, OverflowError):
                    raise GenerationError(
                        "GPU_LAUNCH_STATE_UNCONFIRMED",
                        retryable=False,
                        hold_reservation=True,
                    ) from None

                payload["launch_intent_nonce"] = nonce
                running_called = False
                stopped_called = False
                abort_called = False

                def mark_running(container_id: str) -> bool:
                    nonlocal running_called
                    running_called = True
                    return retry_exact(lambda: self.worker_client.mark_gpu_container_running(
                        job_id=job_id, lease_token=lease_token,
                        reservation_id=reservation_id,
                        launch_intent_nonce=nonce, container_id=container_id,
                    ))

                def mark_stopped(container_id: str) -> bool:
                    nonlocal stopped_called
                    stopped_called = True
                    return retry_exact(lambda: self.worker_client.mark_gpu_container_stopped(
                        job_id=job_id, lease_token=lease_token,
                        reservation_id=reservation_id,
                        launch_intent_nonce=nonce, container_id=container_id,
                    ))

                def abort() -> bool:
                    nonlocal abort_called
                    abort_called = True
                    return retry_exact(lambda: self.worker_client.abort_gpu_launch_intent(
                        job_id=job_id, lease_token=lease_token,
                        reservation_id=reservation_id,
                        launch_intent_nonce=nonce,
                    ))

                try:
                    return self.executor.execute(
                        payload,
                        output_dir=output_dir,
                        cancel_event=cancel_event,
                        launch_lock=lock,
                        mark_running_callback=mark_running,
                        mark_stopped_callback=mark_stopped,
                        abort_callback=abort,
                    )
                except SandboxExecutionError as exc:
                    if (
                        not abort_called and not running_called and not stopped_called
                        and exc.error_code != "SANDBOX_CLEANUP_UNCONFIRMED"
                    ):
                        try:
                            if not abort():
                                raise GenerationError(
                                    "GPU_LAUNCH_STATE_UNCONFIRMED",
                                    retryable=False,
                                    hold_reservation=True,
                                ) from None
                        except WorkerClientError:
                            raise GenerationError(
                                "GPU_LAUNCH_STATE_UNCONFIRMED",
                                retryable=False,
                                hold_reservation=True,
                            ) from None
                    raise

        except GpuLaunchLockError:
            raise GenerationError("GPU_LAUNCH_LOCK_UNAVAILABLE", retryable=True) from None
        except SandboxExecutionError as exc:
            if exc.error_code in {"SANDBOX_CLEANUP_UNCONFIRMED", "GPU_LAUNCH_STATE_UNCONFIRMED"}:
                # A host reconciliation must prove the exact container is gone
                # before this reservation can be released.
                raise GenerationError(
                    exc.error_code,
                    retryable=False,
                    hold_reservation=True,
                ) from None
            code_map = {
                "SANDBOX_TIMEOUT": ("INFERENCE_TIMEOUT", True),
                "SANDBOX_CANCELLED": ("CANCELLED_BY_USER", False),
                "SANDBOX_OUTPUT_TOO_LARGE": ("OUTPUT_VALIDATION_FAILED", False),
                "SANDBOX_OUTPUT_INVALID": ("OUTPUT_VALIDATION_FAILED", False),
                "SANDBOX_PROTOCOL_INVALID": ("INVALID_JOB_REQUEST", False),
                "SANDBOX_LAUNCH_STATE_REJECTED": ("GPU_LAUNCH_STATE_UNCONFIRMED", False),
            }
            code, retryable = code_map.get(exc.error_code, ("INFERENCE_FAILED", exc.retryable))
            if code == "GPU_LAUNCH_STATE_UNCONFIRMED":
                raise GenerationError(code, retryable=False, hold_reservation=True) from None
            raise GenerationError(code, retryable=retryable) from None



def build_sandbox_adapter_registry(
    verified_models: list[dict[str, Any]],
    *,
    executor: DockerSandboxExecutor,
    worker_client: Any | None = None,
    worker_id: str | None = None,
) -> dict[tuple[str, str], SandboxGenerationAdapter]:
    """Bind verified model revisions only to the supervised container adapter."""
    if not isinstance(verified_models, list) or not isinstance(executor, DockerSandboxExecutor):
        raise ValueError("Verified models and a Docker sandbox executor are required.")
    model_root = Path(executor.config.model_directory).resolve(strict=True)
    registry: dict[tuple[str, str], SandboxGenerationAdapter] = {}
    for model in verified_models:
        if not isinstance(model, dict) or not model_license_gate_satisfied(model):
            continue
        model_id, revision = model.get("model_id"), model.get("revision")
        files = model.get("files")
        if not isinstance(model_id, str) or not model_id or not isinstance(revision, str) or not revision:
            raise ValueError("Verified model identity is incomplete.")
        if not isinstance(files, list) or not files:
            raise ValueError("Verified model artifacts are required.")
        for item in files:
            if not isinstance(item, dict) or not isinstance(item.get("resolved_path"), str):
                raise ValueError("Model artifact paths must be verified before sandbox registration.")
            resolved = Path(item["resolved_path"]).resolve(strict=True)
            resolved.relative_to(model_root)
        key = (model_id, revision)
        if key in registry:
            raise ValueError("Duplicate model ID and revision in sandbox adapter registry.")
        registry[key] = SandboxGenerationAdapter(
            executor=executor, verified_model=model,
            worker_client=worker_client, worker_id=worker_id,
        )
    return registry
