"""Authenticated HTTP client for ASTRA's private worker control plane."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

import httpx

ERROR_CODE_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")
GPU_UUID_RE = re.compile(r"^GPU-[A-Fa-f0-9-]{16,80}$")


class WorkerClientError(RuntimeError):
    """Sanitized private worker API client error."""


class WorkerLeaseLost(WorkerClientError):
    """The API confirmed that the current lease cannot be used."""


@dataclass(frozen=True)
class WorkerClientConfig:
    base_url: str
    token: str
    host_id: str = ""
    gpu_uuid: str = ""

    @classmethod
    def from_env(cls, environ: dict[str, str] | None = None) -> "WorkerClientConfig":
        import os
        source = os.environ if environ is None else environ
        base_url = source.get("ASTRA_WORKER_API_URL", "").strip().rstrip("/")
        token = source.get("ASTRA_WORKER_TOKEN", "").strip()
        parsed = urlparse(base_url)
        loopback_http = parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost"}
        if (
            (parsed.scheme != "https" and not loopback_http)
            or not parsed.hostname or parsed.username or parsed.password
            or parsed.path not in {"", "/"} or parsed.query or parsed.fragment
        ):
            raise WorkerClientError("ASTRA_WORKER_API_URL must be HTTPS (loopback HTTP is allowed for local tests).")
        if len(token) < 32 or len(token) > 512:
            raise WorkerClientError("ASTRA_WORKER_TOKEN must contain 32–512 characters.")
        host_id = source.get("ASTRA_GPU_HOST_ID", "").strip()
        gpu_uuid = source.get("ASTRA_GPU_UUID", "").strip()
        if not 1 <= len(host_id) <= 128 or not GPU_UUID_RE.fullmatch(gpu_uuid):
            raise WorkerClientError("ASTRA_GPU_HOST_ID and ASTRA_GPU_UUID must identify one registered GPU.")
        return cls(base_url, token, host_id, gpu_uuid)


class PrivateWorkerClient:
    def __init__(
        self,
        config: WorkerClientConfig,
        *,
        transport: httpx.BaseTransport | None = None,
        timeout_seconds: float = 15.0,
    ) -> None:
        if not 1 <= timeout_seconds <= 60:
            raise WorkerClientError("Worker API timeout must be between 1 and 60 seconds.")
        self.config = config
        self.transport = transport
        self.timeout_seconds = timeout_seconds

    @staticmethod
    def _uuid(value: str, field: str) -> str:
        try:
            parsed = UUID(value)
        except (TypeError, ValueError, AttributeError):
            raise WorkerClientError(f"{field} must be a UUID.") from None
        if str(parsed) != value.lower():
            raise WorkerClientError(f"{field} must be a canonical UUID.")
        return str(parsed)

    def _post(self, path: str, body: dict[str, Any]) -> Any:
        try:
            with httpx.Client(
                timeout=self.timeout_seconds,
                transport=self.transport,
                follow_redirects=False,
            ) as client:
                response = client.post(
                    self.config.base_url + path,
                    headers={
                        "X-ASTRA-Worker-Token": self.config.token,
                        "Accept": "application/json",
                        "Content-Type": "application/json",
                    },
                    json=body,
                )
            if response.status_code == 409:
                raise WorkerLeaseLost("ASTRA worker lease is no longer valid.")
            if response.status_code < 200 or response.status_code >= 300:
                raise WorkerClientError(f"ASTRA worker API rejected the request (HTTP {response.status_code}).")
            return response.json()
        except WorkerClientError:
            raise
        except (httpx.HTTPError, ValueError, TypeError):
            raise WorkerClientError("ASTRA worker API is unavailable or returned invalid JSON.") from None

    def claim(self, *, worker_id: str, batch_size: int = 1, lease_seconds: int = 120) -> list[dict[str, Any]]:
        if not isinstance(worker_id, str) or not 1 <= len(worker_id.strip()) <= 100:
            raise WorkerClientError("worker_id must contain 1–100 characters.")
        if isinstance(batch_size, bool) or not isinstance(batch_size, int) or batch_size != 1:
            raise WorkerClientError("GPU-bound worker claims must request exactly one job.")
        if not 1 <= len(self.config.host_id) <= 128 or not GPU_UUID_RE.fullmatch(self.config.gpu_uuid):
            raise WorkerClientError("A configured GPU host ID and stable GPU UUID are required.")
        if isinstance(lease_seconds, bool) or not isinstance(lease_seconds, int) or not 30 <= lease_seconds <= 600:
            raise WorkerClientError("lease_seconds must be between 30 and 600.")
        result = self._post("/internal/v1/worker/claim", {
            "worker_id": worker_id.strip(),
            "host_id": self.config.host_id,
            "gpu_uuid": self.config.gpu_uuid,
            "lease_seconds": lease_seconds,
        })
        jobs = result.get("jobs") if isinstance(result, dict) else None
        if not isinstance(jobs, list) or len(jobs) > batch_size or any(not isinstance(job, dict) for job in jobs):
            raise WorkerClientError("ASTRA worker API returned an invalid claim response.")
        for job in jobs:
            self._uuid(job.get("id"), "job_id")
            self._uuid(job.get("lease_token"), "lease_token")
            self._uuid(job.get("gpu_reservation_id"), "gpu_reservation_id")
            if job.get("modality") not in {"image", "video"} or not isinstance(job.get("request"), dict):
                raise WorkerClientError("ASTRA worker API returned an invalid claimed job.")
        return jobs

    def begin_gpu_launch_intent(
        self, *, job_id: str, lease_token: str, reservation_id: str, worker_id: str,
    ) -> dict[str, str]:
        job_id = self._uuid(job_id, "job_id")
        lease_token = self._uuid(lease_token, "lease_token")
        reservation_id = self._uuid(reservation_id, "reservation_id")
        if not isinstance(worker_id, str) or not 1 <= len(worker_id.strip()) <= 100:
            raise WorkerClientError("worker_id must contain 1–100 characters.")
        result = self._post("/internal/v1/worker/gpu/launch-intent/begin", {
            "job_id": job_id, "lease_token": lease_token,
            "reservation_id": reservation_id, "worker_id": worker_id.strip(),
            "host_id": self.config.host_id, "gpu_uuid": self.config.gpu_uuid,
        })
        if not isinstance(result, dict):
            raise WorkerClientError("ASTRA returned an invalid GPU launch intent.")
        nonce = self._uuid(result.get("launch_intent_nonce"), "launch_intent_nonce")
        expires = result.get("launch_intent_expires_at")
        if not isinstance(expires, str) or not expires:
            raise WorkerClientError("ASTRA returned an invalid GPU launch intent expiry.")
        return {"launch_intent_nonce": nonce, "launch_intent_expires_at": expires}

    def abort_gpu_launch_intent(
        self, *, job_id: str, lease_token: str, reservation_id: str,
        launch_intent_nonce: str,
    ) -> bool:
        job_id = self._uuid(job_id, "job_id")
        lease_token = self._uuid(lease_token, "lease_token")
        reservation_id = self._uuid(reservation_id, "reservation_id")
        launch_intent_nonce = self._uuid(launch_intent_nonce, "launch_intent_nonce")
        result = self._post("/internal/v1/worker/gpu/launch-intent/abort", {
            "job_id": job_id, "lease_token": lease_token,
            "reservation_id": reservation_id,
            "launch_intent_nonce": launch_intent_nonce,
            "host_id": self.config.host_id, "gpu_uuid": self.config.gpu_uuid,
        })
        if not isinstance(result, dict) or result.get("status") != "aborted":
            raise WorkerClientError("ASTRA returned an invalid GPU launch abort response.")
        return True

    def mark_gpu_container_running(
        self, *, job_id: str, lease_token: str, reservation_id: str,
        launch_intent_nonce: str, container_id: str,
    ) -> bool:
        return self._mark_gpu_container_state(
            "/internal/v1/worker/gpu/launch-intent/running",
            job_id=job_id, lease_token=lease_token, reservation_id=reservation_id,
            launch_intent_nonce=launch_intent_nonce, container_id=container_id,
        )

    def mark_gpu_container_stopped(
        self, *, job_id: str, lease_token: str, reservation_id: str,
        launch_intent_nonce: str, container_id: str,
    ) -> bool:
        return self._mark_gpu_container_state(
            "/internal/v1/worker/gpu/launch-intent/stopped",
            job_id=job_id, lease_token=lease_token, reservation_id=reservation_id,
            launch_intent_nonce=launch_intent_nonce, container_id=container_id,
        )

    def _mark_gpu_container_state(
        self, path: str, *, job_id: str, lease_token: str, reservation_id: str,
        launch_intent_nonce: str, container_id: str,
    ) -> bool:
        job_id = self._uuid(job_id, "job_id")
        lease_token = self._uuid(lease_token, "lease_token")
        reservation_id = self._uuid(reservation_id, "reservation_id")
        launch_intent_nonce = self._uuid(launch_intent_nonce, "launch_intent_nonce")
        if not isinstance(container_id, str) or not re.fullmatch(r"[a-f0-9]{12,64}", container_id):
            raise WorkerClientError("container_id must be a verified Docker container ID.")
        result = self._post(path, {
            "job_id": job_id, "lease_token": lease_token,
            "reservation_id": reservation_id,
            "launch_intent_nonce": launch_intent_nonce,
            "container_id": container_id,
            "host_id": self.config.host_id, "gpu_uuid": self.config.gpu_uuid,
        })
        expected = "container_running" if path.endswith("/running") else "stopped"
        if not isinstance(result, dict) or result.get("status") != expected:
            raise WorkerClientError("ASTRA returned an invalid GPU container transition.")
        return True

    def heartbeat(self, *, job_id: str, lease_token: str, lease_seconds: int = 120) -> dict[str, Any]:
        job_id = self._uuid(job_id, "job_id")
        lease_token = self._uuid(lease_token, "lease_token")
        if isinstance(lease_seconds, bool) or not isinstance(lease_seconds, int) or not 30 <= lease_seconds <= 600:
            raise WorkerClientError("lease_seconds must be between 30 and 600.")
        result = self._post("/internal/v1/worker/heartbeat", {
            "job_id": job_id,
            "lease_token": lease_token,
            "lease_seconds": lease_seconds,
        })
        if not isinstance(result, dict) or not isinstance(result.get("cancel_requested"), bool):
            raise WorkerClientError("ASTRA worker API returned an invalid heartbeat response.")
        return result

    def complete(self, *, job_id: str, lease_token: str, output_asset: dict[str, Any]) -> bool:
        job_id = self._uuid(job_id, "job_id")
        lease_token = self._uuid(lease_token, "lease_token")
        if not isinstance(output_asset, dict):
            raise WorkerClientError("output_asset must be an object.")
        result = self._post("/internal/v1/worker/complete", {
            "job_id": job_id,
            "lease_token": lease_token,
            "output_asset": output_asset,
        })
        if not isinstance(result, dict) or result.get("status") != "succeeded":
            raise WorkerClientError("ASTRA worker API returned an invalid completion response.")
        return True

    def fail(
        self,
        *,
        job_id: str,
        lease_token: str,
        error_code: str,
        retryable: bool = False,
    ) -> str:
        job_id = self._uuid(job_id, "job_id")
        lease_token = self._uuid(lease_token, "lease_token")
        if not isinstance(error_code, str) or not ERROR_CODE_RE.fullmatch(error_code):
            raise WorkerClientError("error_code must be a safe machine-readable code.")
        if not isinstance(retryable, bool):
            raise WorkerClientError("retryable must be a boolean.")
        result = self._post("/internal/v1/worker/fail", {
            "job_id": job_id,
            "lease_token": lease_token,
            "error_code": error_code,
            "retryable": retryable,
        })
        if not isinstance(result, dict) or result.get("status") not in {"queued", "failed", "cancelled"}:
            raise WorkerClientError("ASTRA worker API returned an invalid failure response.")
        return result["status"]
