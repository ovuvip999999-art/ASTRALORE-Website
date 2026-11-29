"""One-shot trusted GPU inventory publisher and Docker crash reconciler.

Run on the GPU host itself. This process requires local nvidia-smi and Docker
access; it never launches model workloads. Quarantine is cleared only after
Docker reports that every container labeled with the reservation is stopped.
"""
from __future__ import annotations

import csv
import io
import os
import re
import subprocess
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import httpx

GPU_UUID_RE = re.compile(r"^GPU-[A-Fa-f0-9-]{16,80}$")
CONTAINER_ID_RE = re.compile(r"^[a-f0-9]{12,64}$")


class GpuHostAgentError(RuntimeError):
    """Sanitized host-agent failure."""


@dataclass(frozen=True)
class GpuHostAgentConfig:
    api_url: str
    token: str
    docker_executable: str = "docker"
    nvidia_smi_executable: str = "nvidia-smi"

    @classmethod
    def from_env(cls, environ: dict[str, str] | None = None) -> "GpuHostAgentConfig":
        source = os.environ if environ is None else environ
        api_url = source.get("ASTRA_WORKER_API_URL", "").strip().rstrip("/")
        token = source.get("ASTRA_GPU_AGENT_TOKEN", "").strip()
        docker = source.get("ASTRA_DOCKER_EXECUTABLE", "docker").strip()
        nvidia_smi = source.get("ASTRA_NVIDIA_SMI_EXECUTABLE", "nvidia-smi").strip()
        parsed = urlparse(api_url)
        loopback_http = parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost"}
        if (
            (parsed.scheme != "https" and not loopback_http)
            or not parsed.hostname or parsed.username or parsed.password
            or parsed.path not in {"", "/"} or parsed.query or parsed.fragment
        ):
            raise GpuHostAgentError("GPU agent API URL must be HTTPS (loopback HTTP is allowed for tests).")
        if not 32 <= len(token) <= 512 or not docker or not nvidia_smi:
            raise GpuHostAgentError("GPU host agent credentials or executables are not configured.")
        return cls(api_url, token, docker, nvidia_smi)


def parse_nvidia_smi_csv(raw: str) -> list[dict[str, Any]]:
    if not isinstance(raw, str) or not raw.strip() or len(raw) > 65536:
        raise GpuHostAgentError("GPU inventory output is empty or too large.")
    observations: list[dict[str, Any]] = []
    try:
        rows = list(csv.reader(io.StringIO(raw)))
        for row in rows:
            if len(row) != 6:
                raise ValueError("wrong field count")
            gpu_uuid, model_name, total_text, free_text, driver, index_text = [item.strip() for item in row]
            total = int(total_text)
            free = int(free_text)
            index = int(index_text)
            if (
                not GPU_UUID_RE.fullmatch(gpu_uuid)
                or not 1 <= len(model_name) <= 128
                or not 1 <= len(driver) <= 64
                or not 1024 <= total <= 1048576
                or not 0 <= free <= total
                or not 0 <= index <= 255
            ):
                raise ValueError("invalid GPU fields")
            observations.append({
                "gpu_uuid": gpu_uuid,
                "model_name": model_name,
                "total_vram_mb": total,
                "free_vram_mb": free,
                "driver_version": driver,
                "index": index,
            })
    except (ValueError, csv.Error):
        raise GpuHostAgentError("GPU inventory output is malformed.") from None
    if not observations or len({item["gpu_uuid"] for item in observations}) != len(observations):
        raise GpuHostAgentError("GPU inventory contains no devices or duplicate UUIDs.")
    return observations


class GpuHostAgent:
    def __init__(
        self,
        config: GpuHostAgentConfig,
        *,
        transport: httpx.BaseTransport | None = None,
        run_command=subprocess.run,
        timeout_seconds: float = 10.0,
    ) -> None:
        if not 1 <= timeout_seconds <= 30:
            raise GpuHostAgentError("GPU host-agent timeout is outside safe bounds.")
        self.config = config
        self.transport = transport
        self.run_command = run_command
        self.timeout_seconds = timeout_seconds

    def _command(self, args: list[str], *, max_output: int = 65536) -> str:
        try:
            result = self.run_command(
                args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=self.timeout_seconds,
                check=False,
                shell=False,
                text=True,
            )
        except Exception:
            raise GpuHostAgentError("A required host inventory or Docker check failed.") from None
        if getattr(result, "returncode", 1) != 0:
            raise GpuHostAgentError("A required host inventory or Docker check failed.")
        output = getattr(result, "stdout", "")
        if not isinstance(output, str) or len(output) > max_output:
            raise GpuHostAgentError("A host command returned invalid or oversized output.")
        return output

    def _api(self, method: str, path: str, *, body: dict[str, Any] | None = None) -> Any:
        try:
            with httpx.Client(
                timeout=self.timeout_seconds,
                transport=self.transport,
                follow_redirects=False,
            ) as client:
                response = client.request(
                    method,
                    self.config.api_url + path,
                    headers={
                        "X-ASTRA-GPU-Agent-Token": self.config.token,
                        "Accept": "application/json",
                        "Content-Type": "application/json",
                    },
                    json=body,
                )
            if response.status_code < 200 or response.status_code >= 300:
                raise GpuHostAgentError("ASTRA GPU agent API rejected the request.")
            return response.json()
        except GpuHostAgentError:
            raise
        except (httpx.HTTPError, ValueError, TypeError):
            raise GpuHostAgentError("ASTRA GPU agent API is unavailable or returned invalid JSON.") from None

    def _reservation_containers_are_stopped(self, reservation_id: str) -> bool:
        if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", reservation_id):
            raise GpuHostAgentError("GPU reconciliation returned an invalid reservation ID.")
        raw = self._command([
            self.config.docker_executable, "ps", "-aq", "--all",
            "--filter", "label=astra.reservation_id=" + reservation_id,
        ])
        container_ids = [line.strip() for line in raw.splitlines() if line.strip()]
        if len(container_ids) > 64 or any(not CONTAINER_ID_RE.fullmatch(item) for item in container_ids):
            raise GpuHostAgentError("Docker returned an invalid reservation container list.")
        for container_id in container_ids:
            state = self._command([
                self.config.docker_executable, "inspect",
                "--format={{.State.Running}}", container_id,
            ], max_output=128).strip().lower()
            if state not in {"true", "false"}:
                raise GpuHostAgentError("Docker container state could not be verified.")
            if state == "true":
                return False
        return True

    def reconcile_quarantined_devices(self) -> int:
        result = self._api("GET", "/internal/v1/gpu/reconcile/pending")
        rows = result.get("reservations") if isinstance(result, dict) else None
        if not isinstance(rows, list) or len(rows) > 10000:
            raise GpuHostAgentError("ASTRA returned an invalid reconciliation list.")
        confirmed = 0
        for row in rows:
            if not isinstance(row, dict):
                raise GpuHostAgentError("ASTRA returned an invalid reconciliation record.")
            reservation_id = row.get("reservation_id")
            gpu_uuid = row.get("gpu_uuid")
            if not isinstance(gpu_uuid, str) or not GPU_UUID_RE.fullmatch(gpu_uuid):
                raise GpuHostAgentError("ASTRA returned an invalid GPU identity.")
            if not isinstance(reservation_id, str):
                raise GpuHostAgentError("ASTRA returned an invalid reservation identity.")
            if not self._reservation_containers_are_stopped(reservation_id):
                continue
            response = self._api(
                "POST",
                "/internal/v1/gpu/reconcile/confirm",
                body={"reservation_id": reservation_id, "gpu_uuid": gpu_uuid},
            )
            if not isinstance(response, dict) or response.get("status") != "confirmed_stopped":
                raise GpuHostAgentError("ASTRA did not confirm GPU reconciliation.")
            confirmed += 1
        return confirmed

    def publish_inventory(self) -> int:
        raw = self._command([
            self.config.nvidia_smi_executable,
            "--query-gpu=uuid,name,memory.total,memory.free,driver_version,index",
            "--format=csv,noheader,nounits",
        ])
        observations = parse_nvidia_smi_csv(raw)
        timestamp = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        for item in observations:
            body = dict(item)
            body.pop("index", None)
            body["observed_at"] = timestamp
            self._api("POST", "/internal/v1/gpu/observe", body=body)
        return len(observations)

    def run_once(self) -> dict[str, int]:
        reconciled = self.reconcile_quarantined_devices()
        published = self.publish_inventory()
        return {"reconciled_reservations": reconciled, "published_devices": published}


def main() -> int:
    try:
        agent = GpuHostAgent(GpuHostAgentConfig.from_env())
        result = agent.run_once()
    except GpuHostAgentError:
        print("ASTRA_GPU_HOST_AGENT_BLOCKED", flush=True)
        return 1
    print(
        "ASTRA_GPU_HOST_AGENT_OK "
        + str(result["reconciled_reservations"])
        + " "
        + str(result["published_devices"]),
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
