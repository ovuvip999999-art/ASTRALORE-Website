"""Client for ASTRA's short-lived worker presence enrollment protocol.

This client only enrolls and sends heartbeats. It never claims jobs.
"""
from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Callable
from urllib.parse import urlparse

import httpx


class WorkerPresenceError(RuntimeError):
    pass


@dataclass(frozen=True)
class WorkerPresenceSession:
    base_url: str
    session_token: str
    session_nonce: str
    host_id: str
    gpu_uuid: str
    expires_at: str


class WorkerPresenceClient:
    def __init__(self, base_url: str, *, transport=None, timeout_seconds: float = 10.0):
        parsed = urlparse(base_url.rstrip("/"))
        loopback_http = parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost"}
        if (parsed.scheme != "https" and not loopback_http) or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise WorkerPresenceError("Worker presence API URL must be HTTPS.")
        if not 1 <= timeout_seconds <= 30:
            raise WorkerPresenceError("Worker presence timeout is outside supported bounds.")
        self.base_url = base_url.rstrip("/")
        self.transport = transport
        self.timeout_seconds = timeout_seconds

    def _post(self, path: str, *, body: dict, token: str | None = None) -> dict:
        headers = {"Accept": "application/json", "Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        try:
            with httpx.Client(timeout=self.timeout_seconds, transport=self.transport, follow_redirects=False) as client:
                response = client.post(self.base_url + path, headers=headers, json=body)
            if response.status_code < 200 or response.status_code >= 300:
                raise WorkerPresenceError(f"ASTRA worker presence API rejected the request (HTTP {response.status_code}).")
            result = response.json()
            if not isinstance(result, dict):
                raise WorkerPresenceError("ASTRA worker presence API returned invalid JSON.")
            return result
        except WorkerPresenceError:
            raise
        except (httpx.HTTPError, ValueError, TypeError):
            raise WorkerPresenceError("ASTRA worker presence API is unavailable.") from None

    def enroll(self, *, enrollment_code: str, gpu_uuid: str, runtime_label: str) -> WorkerPresenceSession:
        if not isinstance(enrollment_code, str) or not 32 <= len(enrollment_code) <= 128:
            raise WorkerPresenceError("A valid one-time enrollment code is required.")
        if not isinstance(gpu_uuid, str) or not gpu_uuid.startswith("GPU-") or len(gpu_uuid) > 84:
            raise WorkerPresenceError("A stable NVIDIA GPU UUID is required.")
        if not isinstance(runtime_label, str) or not 1 <= len(runtime_label.strip()) <= 64:
            raise WorkerPresenceError("A runtime label is required.")
        result = self._post("/internal/v1/worker/presence/enroll", body={
            "enrollment_code": enrollment_code,
            "gpu_uuid": gpu_uuid,
            "runtime_label": runtime_label.strip(),
        })
        if result.get("presence_only") is not True or result.get("can_claim_jobs") is not False:
            raise WorkerPresenceError("ASTRA returned an invalid or unsafe worker enrollment response.")
        fields = ("session_token", "session_nonce", "host_id", "gpu_uuid", "expires_at")
        if any(not isinstance(result.get(field), str) or not result[field] for field in fields):
            raise WorkerPresenceError("ASTRA returned incomplete worker session details.")
        return WorkerPresenceSession(self.base_url, result["session_token"], result["session_nonce"],
                                     result["host_id"], result["gpu_uuid"], result["expires_at"])

    def heartbeat(self, session: WorkerPresenceSession) -> dict:
        if not isinstance(session, WorkerPresenceSession) or session.base_url != self.base_url:
            raise WorkerPresenceError("Worker presence session does not belong to this API.")
        result = self._post("/internal/v1/worker/presence/heartbeat",
                            body={"session_nonce": session.session_nonce},
                            token=session.session_token)
        if result.get("status") != "online" or result.get("can_claim_jobs") is not False:
            raise WorkerPresenceError("ASTRA returned an invalid worker presence heartbeat.")
        return result

    def run_heartbeat_loop(
        self,
        session: WorkerPresenceSession,
        stop_event,
        *,
        interval_seconds: int = 20,
        wait: Callable[[float], None] = time.sleep,
    ) -> None:
        if isinstance(interval_seconds, bool) or not isinstance(interval_seconds, int) or not 10 <= interval_seconds <= 45:
            raise WorkerPresenceError("Heartbeat interval must be between 10 and 45 seconds.")
        while not stop_event.is_set():
            self.heartbeat(session)
            if stop_event.wait(interval_seconds):
                break
