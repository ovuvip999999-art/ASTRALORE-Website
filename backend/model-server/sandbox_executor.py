"""Parent-side supervisor for isolated ASTRA model-runtime containers.

The executor owns the container lifecycle. It never enables generation by itself:
callers must still pass readiness, model-license, moderation, queue and cost gates.
The runtime image must contain the trusted astra_sandbox_entrypoint module.
"""
from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import threading
import time
import uuid
from uuid import UUID
from pathlib import Path
from typing import Any, Callable

from sandbox_policy import SandboxConfig, build_docker_command, validate_config
from gpu_launch_lock import GpuLaunchLock, GpuLaunchLockError

CONTAINER_NAME_RE = re.compile(r"^astra-[a-f0-9]{32}$")
MAX_OUTPUT_FILES = 16
MAX_RESULT_BYTES = 4096
ALLOWED_OUTPUT_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".mp4", ".webm"}


class SandboxExecutionError(RuntimeError):
    """Sanitized sandbox execution failure with a stable machine code."""

    def __init__(self, code: str, *, retryable: bool = False):
        if code not in {
            "SANDBOX_START_FAILED", "SANDBOX_TIMEOUT", "SANDBOX_CANCELLED",
            "SANDBOX_EXIT_FAILED", "SANDBOX_OUTPUT_INVALID",
            "SANDBOX_OUTPUT_TOO_LARGE", "SANDBOX_PROTOCOL_INVALID",
            "SANDBOX_CLEANUP_UNCONFIRMED", "GPU_LAUNCH_STATE_UNCONFIRMED",
            "SANDBOX_LAUNCH_STATE_REJECTED",
        }:
            raise ValueError("Unsupported sandbox error code.")
        self.error_code = code
        self.retryable = retryable
        super().__init__(code)


class DockerSandboxExecutor:
    """Run one trusted runtime container and collect bounded regular-file outputs.

    popen_factory and run_command are injectable solely for deterministic tests.
    Production defaults use the Docker CLI without a shell.
    """

    def __init__(
        self,
        *,
        config: SandboxConfig,
        popen_factory: Callable[..., Any] = subprocess.Popen,
        run_command: Callable[..., Any] = subprocess.run,
        poll_interval: float = 0.05,
        cleanup_timeout: float = 5.0,
        launch_lock_path: str | Path | None = None,
    ) -> None:
        validate_config(config)
        if not 0.01 <= poll_interval <= 1:
            raise ValueError("poll_interval must be between 0.01 and 1 second.")
        if not 0.5 <= cleanup_timeout <= 30:
            raise ValueError("cleanup_timeout must be between 0.5 and 30 seconds.")
        if launch_lock_path is not None and not Path(launch_lock_path).is_absolute():
            raise ValueError("GPU launch lock path must be absolute.")
        self.config = config
        self.launch_lock_path = str(launch_lock_path) if launch_lock_path is not None else None
        self.popen_factory = popen_factory
        self.run_command = run_command
        self.poll_interval = poll_interval
        self.cleanup_timeout = cleanup_timeout

    def _docker(self, *args: str) -> bool:
        """Run a bounded Docker control command and report its real exit status."""
        command = [self.config.docker_executable, *args]
        try:
            result = self.run_command(
                command,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=self.cleanup_timeout,
                check=False,
                shell=False,
            )
            return getattr(result, "returncode", 1) == 0
        except Exception:
            return False

    def _inspect_container(self, name: str) -> tuple[str, bool] | None:
        try:
            result = self.run_command(
                [
                    self.config.docker_executable, "inspect",
                    "--format={{.Id}}|{{.State.Running}}", name,
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=min(self.cleanup_timeout, 2.0),
                check=False,
                shell=False,
                text=True,
            )
        except Exception:
            return None
        if getattr(result, "returncode", 1) != 0:
            return None
        output = getattr(result, "stdout", "")
        if not isinstance(output, str) or len(output) > 256:
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        parts = output.strip().split("|")
        if len(parts) != 2 or not re.fullmatch(r"[a-f0-9]{12,64}", parts[0]) or parts[1] not in {"true", "false"}:
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        return parts[0], parts[1] == "true"

    def _prepare_output_dir(self, value: str | Path) -> Path:
        raw = Path(value)
        if raw.is_symlink():
            raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID")
        try:
            root = raw.resolve(strict=True)
        except (OSError, RuntimeError):
            raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID") from None
        if not root.is_dir() or any(root.iterdir()):
            raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID")
        return root

    def _start_result_reader(self, process: Any):
        """Start draining stdout before stdin is written to prevent pipe deadlocks."""
        stream = getattr(process, "stdout", None)
        if stream is None:
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        state: dict[str, Any] = {"data": bytearray(), "overflow": False, "failed": False}

        def drain() -> None:
            try:
                while True:
                    chunk = stream.read(1024)
                    if not chunk:
                        return
                    if len(state["data"]) + len(chunk) > MAX_RESULT_BYTES:
                        state["overflow"] = True
                    elif not state["overflow"]:
                        state["data"].extend(chunk)
            except Exception:
                state["failed"] = True

        reader = threading.Thread(target=drain, name="astra-sandbox-result", daemon=True)
        reader.start()
        return reader, state

    def _finish_result_reader(self, reader: threading.Thread, state: dict[str, Any]) -> str:
        reader.join(timeout=self.cleanup_timeout)
        if reader.is_alive() or state["overflow"] or state["failed"]:
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        try:
            result = json.loads(bytes(state["data"]).decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID") from None
        if (
            not isinstance(result, dict)
            or set(result) != {"ok", "filename"}
            or result.get("ok") is not True
            or not isinstance(result.get("filename"), str)
            or not result["filename"]
            or Path(result["filename"]).name != result["filename"]
            or "/" in result["filename"]
            or "\\" in result["filename"]
        ):
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        return result["filename"]

    def _collect_outputs(self, name: str, output_root: Path) -> Path:
        # docker cp can fail while leaving a partial destination. Never infer
        # success merely because a file happens to exist in the output folder.
        if not self._docker("cp", f"{name}:/outputs/.", str(output_root)):
            raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID", retryable=True)
        total = 0
        files: list[Path] = []
        try:
            for path in output_root.rglob("*"):
                if path.is_symlink():
                    raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID")
                if path.is_dir():
                    continue
                if not path.is_file() or path.suffix.lower() not in ALLOWED_OUTPUT_SUFFIXES:
                    raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID")
                resolved = path.resolve(strict=True)
                resolved.relative_to(output_root)
                size = resolved.stat().st_size
                total += size
                if size <= 0:
                    raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID")
                if total > self.config.limits.output_bytes:
                    raise SandboxExecutionError("SANDBOX_OUTPUT_TOO_LARGE")
                files.append(resolved)
                if len(files) > MAX_OUTPUT_FILES:
                    raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID")
        except SandboxExecutionError:
            raise
        except (OSError, ValueError, RuntimeError):
            raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID") from None
        if len(files) != 1:
            raise SandboxExecutionError("SANDBOX_OUTPUT_INVALID")
        return files[0]

    def execute(
        self,
        payload: dict[str, Any],
        *,
        output_dir: str | Path,
        cancel_event: threading.Event,
        launch_lock: GpuLaunchLock | None = None,
        mark_running_callback: Callable[[str], bool] | None = None,
        mark_stopped_callback: Callable[[str], bool] | None = None,
        abort_callback: Callable[[], bool] | None = None,
    ) -> Path:
        if not isinstance(payload, dict) or not isinstance(cancel_event, threading.Event):
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        try:
            encoded = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
        except (TypeError, ValueError):
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID") from None
        if len(encoded) > 1_000_000:
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        fenced_launch = launch_lock is not None
        if fenced_launch and (
            not isinstance(payload.get("job"), dict)
            or self.launch_lock_path is None
            or str(Path(self.launch_lock_path)) != str(launch_lock.path)
            or not launch_lock.is_held
            or not all(callable(item) for item in (
                mark_running_callback, mark_stopped_callback, abort_callback,
            ))
        ):
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
        if not fenced_launch and any(item is not None for item in (
            mark_running_callback, mark_stopped_callback, abort_callback,
        )):
            raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")

        output_root = self._prepare_output_dir(output_dir)
        name = "astra-" + uuid.uuid4().hex
        if not CONTAINER_NAME_RE.fullmatch(name):
            raise SandboxExecutionError("SANDBOX_START_FAILED")

        command = build_docker_command(self.config)
        command.remove("--rm")
        labels = ["--name", name]
        sandbox_job = payload.get("job")
        if sandbox_job is not None:
            if not isinstance(sandbox_job, dict):
                raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
            job_id = sandbox_job.get("id")
            reservation_id = sandbox_job.get("reservation_id")
            try:
                parsed_job_id = UUID(job_id)
                parsed_reservation_id = UUID(reservation_id)
            except (TypeError, ValueError, AttributeError):
                raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID") from None
            if str(parsed_job_id) != job_id.lower() or str(parsed_reservation_id) != reservation_id.lower():
                raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
            labels.extend([
                "--label", "astra.job_id=" + str(parsed_job_id),
                "--label", "astra.reservation_id=" + str(parsed_reservation_id),
            ])
        if fenced_launch:
            launch_nonce = payload.get("launch_intent_nonce")
            if not isinstance(launch_nonce, str) or not re.fullmatch(
                r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
                launch_nonce,
            ):
                raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
            labels.extend([
                "--env", "ASTRA_LAUNCH_INTENT_NONCE=" + launch_nonce,
                "--env", "ASTRA_LAUNCH_JOB_ID=" + str(parsed_job_id),
                "--env", "ASTRA_LAUNCH_RESERVATION_ID=" + str(parsed_reservation_id),
            ])
        command[2:2] = labels
        process = None
        container_id: str | None = None
        launch_state_marked = False
        launch_lock_released = False
        try:
            process = self.popen_factory(
                command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                shell=False,
                start_new_session=(os.name != "nt"),
            )
            result_reader, result_state = self._start_result_reader(process)
            if fenced_launch:
                launch_deadline = time.monotonic() + min(30.0, self.config.limits.timeout_seconds)
                while True:
                    if process.poll() is not None:
                        raise SandboxExecutionError("SANDBOX_START_FAILED", retryable=True)
                    inspected = self._inspect_container(name)
                    if inspected is not None and inspected[1]:
                        container_id = inspected[0]
                        break
                    if time.monotonic() >= launch_deadline:
                        raise SandboxExecutionError("SANDBOX_START_FAILED", retryable=True)
                    if cancel_event.is_set():
                        raise SandboxExecutionError("SANDBOX_CANCELLED")
                    cancel_event.wait(self.poll_interval)
                try:
                    if not mark_running_callback(container_id):
                        raise SandboxExecutionError("SANDBOX_LAUNCH_STATE_REJECTED")
                    launch_state_marked = True
                    process.stdin.write(encoded)
                    process.stdin.flush()
                    process.stdin.close()
                    launch_lock.release()
                    launch_lock_released = True
                except SandboxExecutionError:
                    raise
                except Exception:
                    raise SandboxExecutionError("SANDBOX_START_FAILED", retryable=True) from None
            else:
                try:
                    process.stdin.write(encoded)
                    process.stdin.close()
                except (BrokenPipeError, OSError):
                    raise SandboxExecutionError("SANDBOX_START_FAILED", retryable=True) from None

            deadline = time.monotonic() + self.config.limits.timeout_seconds
            while process.poll() is None:
                if cancel_event.is_set():
                    raise SandboxExecutionError("SANDBOX_CANCELLED")
                if time.monotonic() >= deadline:
                    raise SandboxExecutionError("SANDBOX_TIMEOUT", retryable=True)
                cancel_event.wait(self.poll_interval)

            if process.returncode != 0:
                raise SandboxExecutionError("SANDBOX_EXIT_FAILED", retryable=True)
            reported_filename = self._finish_result_reader(result_reader, result_state)
            output_path = self._collect_outputs(name, output_root)
            if output_path.name != reported_filename:
                raise SandboxExecutionError("SANDBOX_PROTOCOL_INVALID")
            # The finally block performs the single authoritative force-remove
            # and refuses to return this output unless Docker confirms removal.
            return output_path
        except SandboxExecutionError:
            raise
        except Exception:
            raise SandboxExecutionError("SANDBOX_START_FAILED", retryable=True) from None
        finally:
            # CLI exit is not proof that the container is gone. Force-remove
            # by its unpredictable name and require Docker to acknowledge it.
            if process is not None and process.poll() is None:
                self._docker("kill", name)
                try:
                    process.wait(timeout=self.cleanup_timeout)
                except Exception:
                    try:
                        if os.name == "nt":
                            process.kill()
                        else:
                            os.killpg(process.pid, signal.SIGKILL)
                    except Exception:
                        try:
                            process.kill()
                        except Exception:
                            pass
            if not self._docker("rm", "-f", name):
                if launch_lock is not None and not launch_lock_released:
                    launch_lock.release()
                    launch_lock_released = True
                raise SandboxExecutionError(
                    "SANDBOX_CLEANUP_UNCONFIRMED",
                    retryable=False,
                )
            if fenced_launch:
                try:
                    if container_id is not None and launch_state_marked:
                        stopped = mark_stopped_callback(container_id)
                    else:
                        stopped = abort_callback()
                except Exception:
                    stopped = False
                if not stopped:
                    if launch_lock is not None and not launch_lock_released:
                        launch_lock.release()
                        launch_lock_released = True
                    raise SandboxExecutionError("GPU_LAUNCH_STATE_UNCONFIRMED", retryable=False)
            if launch_lock is not None and not launch_lock_released:
                launch_lock.release()
                launch_lock_released = True
