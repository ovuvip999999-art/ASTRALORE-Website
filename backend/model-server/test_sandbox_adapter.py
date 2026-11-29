import json
import tempfile
from datetime import datetime, timedelta, timezone
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from sandbox_adapter import SandboxGenerationAdapter
from sandbox_executor import DockerSandboxExecutor, SandboxExecutionError
from sandbox_policy import SandboxConfig
from worker_runner import GenerationError


def future_launch_expiry():
    return (datetime.now(timezone.utc) + timedelta(seconds=60)).isoformat()


class FakeGpuLaunchLock:
    """In-process test double; real flock behavior is tested separately on POSIX."""
    def __init__(self, path, *, timeout_seconds=30.0):
        self.path = Path(path)
        self._held = False

    @property
    def is_held(self):
        return self._held

    def acquire(self):
        self._held = True
        return self

    def release(self):
        self._held = False

    def __enter__(self):
        return self.acquire()

    def __exit__(self, exc_type, exc, traceback):
        self.release()


class SandboxGenerationAdapterTests(unittest.TestCase):
    def setUp(self):
        self.lock_patcher = patch("sandbox_adapter.GpuLaunchLock", FakeGpuLaunchLock)
        self.lock_patcher.start()
        self.addCleanup(self.lock_patcher.stop)
        self.executor = Mock(spec=DockerSandboxExecutor)
        self.model = {
            "model_id": "astra-test-image",
            "revision": "a" * 40,
            "modality": "image",
            "runtime": "diffusers",
            "license_id": "test-license",
            "license_reviewed_by_owner": True,
            "allow_remote_code": False,
            "min_vram_mb": 4096,
            "max_width": 1024,
            "max_height": 1024,
            "max_pixels": 1_000_000,
            "files": [{
                "path": "weights/model.safetensors",
                "sha256": "b" * 64,
                "size_bytes": 12,
                "resolved_path": "/models/weights/model.safetensors",
            }],
        }
        self.adapter = SandboxGenerationAdapter(executor=self.executor, verified_model=self.model)

    def job(self):
        return {
            "id": "22222222-2222-4222-8222-222222222222",
            "gpu_reservation_id": "55555555-5555-4555-8555-555555555555",
            "user_id": "owner-secret",
            "lease_token": "lease-secret",
            "storage_path": "private/internal/path",
            "model_id": self.model["model_id"],
            "modality": "image",
            "request": {
                "model_revision": self.model["revision"],
                "compiled_prompt": "A test image",
                "width": 512,
                "height": 512,
                "internal_control": "must-not-cross-boundary",
            },
        }

    def test_passes_exact_model_and_minimal_verified_manifest_to_executor(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "result.png"
            self.executor.execute.return_value = output
            result = self.adapter.generate(
                self.job(),
                output_dir=Path(temp),
                cancel_event=threading.Event(),
            )
        self.assertEqual(result, output)
        payload = self.executor.execute.call_args.args[0]
        self.assertEqual(payload["model_id"], self.model["model_id"])
        self.assertEqual(payload["model_revision"], self.model["revision"])
        self.assertEqual(payload["manifest"]["models"][0]["files"][0], {
            "path": "weights/model.safetensors",
            "sha256": "b" * 64,
            "size_bytes": 12,
        })
        self.assertNotIn("resolved_path", payload["manifest"]["models"][0]["files"][0])
        self.assertEqual(payload["job"], {
            "id": "22222222-2222-4222-8222-222222222222",
            "reservation_id": "55555555-5555-4555-8555-555555555555",
            "model_id": self.model["model_id"],
            "modality": "image",
            "request": {
                "compiled_prompt": "A test image",
                "width": 512,
                "height": 512,
            },
        })
        self.assertNotIn("lease_token", json.dumps(payload))
        self.assertNotIn("owner-secret", json.dumps(payload))
        self.assertNotIn("internal_control", json.dumps(payload))


    def test_expired_launch_intent_is_aborted_before_docker_is_called(self):
        nonce = "66666666-6666-4666-8666-666666666666"
        class ExpiredIntentClient:
            def __init__(self):
                self.abort_calls = 0
            def begin_gpu_launch_intent(self, **kwargs):
                return {
                    "launch_intent_nonce": nonce,
                    "launch_intent_expires_at": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),
                }
            def abort_gpu_launch_intent(self, **kwargs):
                self.abort_calls += 1
                return True

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            lock_dir = root / "locks"
            lock_dir.mkdir(mode=0o700)
            executor = DockerSandboxExecutor(
                config=SandboxConfig(
                    image="registry.example/astra/runtime@sha256:" + "b" * 64,
                    model_directory=root,
                    gpu_device="0",
                ),
                launch_lock_path=lock_dir / "gpu-launch.lock",
            )
            client = ExpiredIntentClient()
            adapter = SandboxGenerationAdapter(
                executor=executor, verified_model=self.model,
                worker_client=client, worker_id="expired-intent-worker",
            )
            with patch.object(executor, "execute") as execute:
                with self.assertRaises(GenerationError) as caught:
                    adapter.generate(
                        {**self.job(), "lease_token": "22222222-2222-4222-8222-222222222222"},
                        output_dir=root,
                        cancel_event=threading.Event(),
                    )
            self.assertEqual(caught.exception.error_code, "GPU_LAUNCH_INTENT_EXPIRED")
            self.assertFalse(caught.exception.hold_reservation)
            execute.assert_not_called()
            self.assertEqual(client.abort_calls, 1)

    def test_missing_or_unbounded_launch_intent_expiry_holds_reservation(self):
        nonce = "66666666-6666-4666-8666-666666666666"
        class InvalidIntentClient:
            def begin_gpu_launch_intent(self, **kwargs):
                return {"launch_intent_nonce": nonce, "launch_intent_expires_at": None}

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            lock_dir = root / "locks"
            lock_dir.mkdir(mode=0o700)
            executor = DockerSandboxExecutor(
                config=SandboxConfig(
                    image="registry.example/astra/runtime@sha256:" + "b" * 64,
                    model_directory=root,
                    gpu_device="0",
                ),
                launch_lock_path=lock_dir / "gpu-launch.lock",
            )
            adapter = SandboxGenerationAdapter(
                executor=executor, verified_model=self.model,
                worker_client=InvalidIntentClient(), worker_id="invalid-intent-worker",
            )
            with patch.object(executor, "execute") as execute:
                with self.assertRaises(GenerationError) as caught:
                    adapter.generate(
                        {**self.job(), "lease_token": "22222222-2222-4222-8222-222222222222"},
                        output_dir=root,
                        cancel_event=threading.Event(),
                    )
            self.assertEqual(caught.exception.error_code, "GPU_LAUNCH_STATE_UNCONFIRMED")
            self.assertTrue(caught.exception.hold_reservation)
            execute.assert_not_called()

    def test_worker_adapter_begins_and_completes_launch_intent_under_shared_lock(self):
        nonce = "66666666-6666-4666-8666-666666666666"
        container_id = "a" * 64
        class FakeWorkerClient:
            def __init__(self):
                self.calls = []
            def begin_gpu_launch_intent(self, **kwargs):
                self.calls.append(("begin", kwargs))
                return {"launch_intent_nonce": nonce, "launch_intent_expires_at": future_launch_expiry()}
            def mark_gpu_container_running(self, **kwargs):
                self.calls.append(("running", kwargs))
                return True
            def mark_gpu_container_stopped(self, **kwargs):
                self.calls.append(("stopped", kwargs))
                return True
            def abort_gpu_launch_intent(self, **kwargs):
                self.calls.append(("abort", kwargs))
                return True

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            lock_dir = root / "locks"
            lock_dir.mkdir(mode=0o700)
            lock_path = lock_dir / "gpu-launch.lock"
            executor = DockerSandboxExecutor(
                config=SandboxConfig(
                    image="registry.example/astra/runtime@sha256:" + "b" * 64,
                    model_directory=root,
                    gpu_device="0",
                ),
                launch_lock_path=lock_path,
            )
            client = FakeWorkerClient()
            adapter = SandboxGenerationAdapter(
                executor=executor, verified_model=self.model,
                worker_client=client, worker_id="adapter-test-worker",
            )
            output = root / "result.png"
            captured_locks = []
            def execute(payload, **kwargs):
                captured_locks.append(kwargs["launch_lock"])
                self.assertTrue(kwargs["launch_lock"].is_held)
                self.assertEqual(payload["launch_intent_nonce"], nonce)
                self.assertTrue(kwargs["mark_running_callback"](container_id))
                self.assertTrue(kwargs["mark_stopped_callback"](container_id))
                return output
            with patch.object(executor, "execute", side_effect=execute):
                result = adapter.generate(
                    {**self.job(), "lease_token": "22222222-2222-4222-8222-222222222222"},
                    output_dir=root,
                    cancel_event=threading.Event(),
                )
            self.assertEqual(result, output)
            self.assertEqual([name for name, _ in client.calls], ["begin", "running", "stopped"])
            self.assertEqual(client.calls[1][1]["launch_intent_nonce"], nonce)
            self.assertFalse(captured_locks[0].is_held)

    def test_worker_adapter_retries_only_the_same_idempotent_launch_rpc_after_uncertain_response(self):
        from worker_client import WorkerClientError

        nonce = "66666666-6666-4666-8666-666666666666"
        container_id = "a" * 64
        class FlakyWorkerClient:
            def __init__(self):
                self.counts = {"begin": 0, "running": 0, "stopped": 0, "abort": 0}
            def begin_gpu_launch_intent(self, **kwargs):
                self.counts["begin"] += 1
                if self.counts["begin"] == 1:
                    raise WorkerClientError("response lost")
                return {"launch_intent_nonce": nonce, "launch_intent_expires_at": future_launch_expiry()}
            def mark_gpu_container_running(self, **kwargs):
                self.counts["running"] += 1
                if self.counts["running"] == 1:
                    raise WorkerClientError("response lost")
                return True
            def mark_gpu_container_stopped(self, **kwargs):
                self.counts["stopped"] += 1
                if self.counts["stopped"] == 1:
                    raise WorkerClientError("response lost")
                return True
            def abort_gpu_launch_intent(self, **kwargs):
                self.counts["abort"] += 1
                if self.counts["abort"] == 1:
                    raise WorkerClientError("response lost")
                return True

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            lock_dir = root / "locks"
            lock_dir.mkdir(mode=0o700)
            executor = DockerSandboxExecutor(
                config=SandboxConfig(
                    image="registry.example/astra/runtime@sha256:" + "b" * 64,
                    model_directory=root,
                    gpu_device="0",
                ),
                launch_lock_path=lock_dir / "gpu-launch.lock",
            )
            client = FlakyWorkerClient()
            adapter = SandboxGenerationAdapter(
                executor=executor, verified_model=self.model,
                worker_client=client, worker_id="adapter-retry-worker",
            )
            def execute(payload, **kwargs):
                self.assertEqual(payload["launch_intent_nonce"], nonce)
                self.assertTrue(kwargs["mark_running_callback"](container_id))
                self.assertTrue(kwargs["mark_stopped_callback"](container_id))
                return root / "result.png"
            with patch.object(executor, "execute", side_effect=execute):
                result = adapter.generate(
                    {**self.job(), "lease_token": "22222222-2222-4222-8222-222222222222"},
                    output_dir=root,
                    cancel_event=threading.Event(),
                )
            self.assertEqual(result, root / "result.png")
            self.assertEqual(client.counts, {
                "begin": 2, "running": 2, "stopped": 2, "abort": 0,
            })

    def test_worker_adapter_retries_exact_prelaunch_abort_after_uncertain_response(self):
        from worker_client import WorkerClientError

        nonce = "66666666-6666-4666-8666-666666666666"
        class FlakyAbortClient:
            def __init__(self):
                self.abort_count = 0
            def begin_gpu_launch_intent(self, **kwargs):
                return {"launch_intent_nonce": nonce, "launch_intent_expires_at": future_launch_expiry()}
            def abort_gpu_launch_intent(self, **kwargs):
                self.abort_count += 1
                if self.abort_count == 1:
                    raise WorkerClientError("response lost")
                return True

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            lock_dir = root / "locks"
            lock_dir.mkdir(mode=0o700)
            executor = DockerSandboxExecutor(
                config=SandboxConfig(
                    image="registry.example/astra/runtime@sha256:" + "b" * 64,
                    model_directory=root,
                    gpu_device="0",
                ),
                launch_lock_path=lock_dir / "gpu-launch.lock",
            )
            client = FlakyAbortClient()
            adapter = SandboxGenerationAdapter(
                executor=executor, verified_model=self.model,
                worker_client=client, worker_id="adapter-abort-retry-worker",
            )
            def execute(payload, **kwargs):
                self.assertTrue(kwargs["abort_callback"]())
                raise SandboxExecutionError("SANDBOX_START_FAILED", retryable=True)
            with patch.object(executor, "execute", side_effect=execute):
                with self.assertRaises(GenerationError) as caught:
                    adapter.generate(
                        {**self.job(), "lease_token": "22222222-2222-4222-8222-222222222222"},
                        output_dir=root,
                        cancel_event=threading.Event(),
                    )
            self.assertEqual(caught.exception.error_code, "INFERENCE_FAILED")
            self.assertFalse(caught.exception.hold_reservation)
            self.assertEqual(client.abort_count, 2)

    def test_exact_pinned_wan_apache_model_can_be_adapted_without_owner_flag(self):
        wan = dict(self.model)
        wan.update({
            "model_id": "Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
            "revision": "0fad780a534b6463e45facd96134c9f345acfa5b",
            "modality": "video",
            "runtime": "wan-video",
            "license_id": "apache-2.0",
            "license_reviewed_by_owner": False,
        })
        adapter = SandboxGenerationAdapter(executor=self.executor, verified_model=wan)
        self.assertEqual(adapter.model_id, wan["model_id"])
        self.assertEqual(adapter.revision, wan["revision"])

    def test_rejects_runtime_modality_mismatch(self):
        invalid_model = dict(self.model)
        invalid_model["runtime"] = "wan-video"
        with self.assertRaises(ValueError):
            SandboxGenerationAdapter(executor=self.executor, verified_model=invalid_model)

    def test_rejects_model_revision_mismatch_before_container_launch(self):
        job = self.job()
        job["request"]["model_revision"] = "c" * 40
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(GenerationError) as caught:
                self.adapter.generate(job, output_dir=Path(temp), cancel_event=threading.Event())
        self.assertEqual(caught.exception.error_code, "MODEL_RUNTIME_UNAVAILABLE")
        self.executor.execute.assert_not_called()

    def test_unconfirmed_container_cleanup_marks_gpu_reservation_for_hold(self):
        self.executor.execute.side_effect = SandboxExecutionError(
            "SANDBOX_CLEANUP_UNCONFIRMED"
        )
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(GenerationError) as caught:
                self.adapter.generate(
                    self.job(),
                    output_dir=Path(temp),
                    cancel_event=threading.Event(),
                )
        self.assertEqual(caught.exception.error_code, "SANDBOX_CLEANUP_UNCONFIRMED")
        self.assertTrue(caught.exception.hold_reservation)
        self.assertFalse(caught.exception.retryable)

    def test_maps_container_cancellation_to_worker_cancellation(self):
        self.executor.execute.side_effect = SandboxExecutionError("SANDBOX_CANCELLED")
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(GenerationError) as caught:
                self.adapter.generate(self.job(), output_dir=Path(temp), cancel_event=threading.Event())
        self.assertEqual(caught.exception.error_code, "CANCELLED_BY_USER")


if __name__ == "__main__":
    unittest.main()
