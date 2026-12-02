import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from worker_client import WorkerClientError
from worker_bootstrap import WorkerStartupError
from worker_process import (_read_manifest, build_worker_from_env, enroll_ephemeral_worker_from_env, run_worker_loop, start_presence_heartbeat)


class FakeStopEvent:
    def __init__(self, stop_after_waits=1):
        self.stopped = False
        self.stop_after_waits = stop_after_waits
        self.waits = []

    def set(self):
        self.stopped = True

    def is_set(self):
        return self.stopped

    def wait(self, seconds):
        self.waits.append(seconds)
        if len(self.waits) >= self.stop_after_waits:
            self.stopped = True
        return self.stopped


class FakeWorker:
    def __init__(self, results):
        self.results = list(results)
        self.calls = 0

    def run_once(self):
        self.calls += 1
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        return result


class WorkerProcessTests(unittest.TestCase):
    def test_enrollment_binds_session_credentials_before_worker_startup(self):
        from worker_presence_client import WorkerPresenceSession
        env = {"ASTRA_WORKER_API_URL": "https://worker.example",
               "ASTRA_WORKER_ENROLLMENT_CODE": "e" * 64,
               "ASTRA_GPU_UUID": "GPU-abcdef12-1234-1234-1234-123456789abc"}
        session = WorkerPresenceSession("https://worker.example", "s" * 64,
            "66666666-6666-4666-8666-666666666666", "approved-host",
            env["ASTRA_GPU_UUID"], "2026-12-01T12:00:00+00:00")
        fake_client = Mock()
        fake_client.enroll.return_value = session
        with patch("worker_presence_client.WorkerPresenceClient", return_value=fake_client):
            result = enroll_ephemeral_worker_from_env(env)
        self.assertIs(result, session)
        self.assertEqual(env["ASTRA_WORKER_TOKEN"], "s" * 64)
        self.assertEqual(env["ASTRA_WORKER_PRESENCE_SESSION_NONCE"], session.session_nonce)
        self.assertEqual(env["ASTRA_WORKER_PRESENCE_SESSION_EXPIRES_AT"], session.expires_at)
        self.assertEqual(env["ASTRA_GPU_HOST_ID"], "approved-host")
        self.assertNotIn("ASTRA_WORKER_ENROLLMENT_CODE", env)

    def test_enrollment_rejects_gpu_identity_mismatch(self):
        from worker_presence_client import WorkerPresenceSession
        env = {"ASTRA_WORKER_API_URL": "https://worker.example",
               "ASTRA_WORKER_ENROLLMENT_CODE": "e" * 64,
               "ASTRA_GPU_UUID": "GPU-abcdef12-1234-1234-1234-123456789abc"}
        session = WorkerPresenceSession("https://worker.example", "s" * 64,
            "66666666-6666-4666-8666-666666666666", "approved-host",
            "GPU-11111111-1111-1111-1111-111111111111", "later")
        fake_client = Mock()
        fake_client.enroll.return_value = session
        with patch("worker_presence_client.WorkerPresenceClient", return_value=fake_client):
            with self.assertRaises(WorkerStartupError):
                enroll_ephemeral_worker_from_env(env)
        self.assertNotIn("ASTRA_WORKER_TOKEN", env)

    def test_static_worker_does_not_start_ephemeral_presence_loop(self):
        self.assertIsNone(start_presence_heartbeat(FakeStopEvent(), {}))

    def test_ephemeral_worker_must_heartbeat_before_starting_presence_thread(self):
        from worker_presence_client import WorkerPresenceError
        env = {
            "ASTRA_WORKER_API_URL": "https://worker.example",
            "ASTRA_WORKER_TOKEN": "t" * 64,
            "ASTRA_GPU_HOST_ID": "test-host",
            "ASTRA_GPU_UUID": "GPU-abcdef12-1234-1234-1234-123456789abc",
            "ASTRA_WORKER_PRESENCE_SESSION_NONCE": "66666666-6666-4666-8666-666666666666",
        }
        class FakePresenceClient:
            def __init__(self, url):
                self.url = url
                self.heartbeats = 0
            def heartbeat(self, session):
                self.heartbeats += 1
                self.session = session
            def run_heartbeat_loop(self, session, stop_event, *, interval_seconds):
                self.loop_args = (session, interval_seconds)
                stop_event.set()
        fake = FakePresenceClient("https://worker.example")
        with patch("worker_presence_client.WorkerPresenceClient", return_value=fake):
            stop = FakeStopEvent()
            thread = start_presence_heartbeat(stop, env)
            thread.join(timeout=2)
        self.assertEqual(fake.heartbeats, 1)
        self.assertEqual(fake.loop_args[1], 20)
        self.assertTrue(stop.is_set())

        class FailingPresenceClient(FakePresenceClient):
            def heartbeat(self, session):
                raise WorkerPresenceError("private error")
        with patch("worker_presence_client.WorkerPresenceClient", FailingPresenceClient):
            with self.assertRaises(WorkerStartupError):
                start_presence_heartbeat(FakeStopEvent(), env)

    def test_idle_worker_polls_and_stops_gracefully(self):
        worker = FakeWorker([0])
        stop = FakeStopEvent(stop_after_waits=1)
        run_worker_loop(worker, stop, idle_seconds=2)
        self.assertEqual(worker.calls, 1)
        self.assertEqual(stop.waits, [2.0])

    def test_network_failures_use_bounded_exponential_backoff(self):
        worker = FakeWorker([
            WorkerClientError("temporary"),
            WorkerClientError("temporary"),
            0,
        ])
        stop = FakeStopEvent(stop_after_waits=3)
        run_worker_loop(worker, stop, idle_seconds=2, max_backoff_seconds=5)
        self.assertEqual(stop.waits, [2.0, 4.0, 2.0])
        self.assertEqual(worker.calls, 3)

    def test_already_stopped_worker_does_not_claim_jobs(self):
        worker = FakeWorker([0])
        stop = FakeStopEvent()
        stop.stopped = True
        run_worker_loop(worker, stop)
        self.assertEqual(worker.calls, 0)
        self.assertEqual(stop.waits, [])

    def test_worker_batch_size_cannot_be_configured_above_one(self):
        with tempfile.TemporaryDirectory() as root:
            model_root = Path(root) / "models"
            model_root.mkdir()
            manifest_path = Path(root) / "manifest.json"
            manifest_path.write_text(json.dumps({"models": []}), encoding="utf-8")
            env = {
                "ASTRA_MODEL_ROOT": str(model_root),
                "ASTRA_RUNTIME_MANIFEST_PATH": str(manifest_path),
                "ASTRA_RUNTIME_IMAGE": "registry.example/astra/runtime@sha256:" + "a" * 64,
                "ASTRA_GPU_DEVICE": "0",
                "ASTRA_GPU_HOST_ID": "test-host",
                "ASTRA_GPU_UUID": "GPU-abcdef12-1234-1234-1234-123456789abc",
                "ASTRA_GPU_LAUNCH_LOCK_PATH": str(Path(root) / "gpu-launch.lock"),
                "ASTRA_WORKER_API_URL": "https://worker.example",
                "ASTRA_WORKER_TOKEN": "w" * 40,
                "SUPABASE_URL": "https://project.supabase.co",
                "SUPABASE_SERVICE_ROLE_KEY": "s" * 40,
                "ASTRA_MODERATION_URL": "https://moderation.example",
                "ASTRA_MODERATION_TOKEN": "m" * 40,
                "ASTRA_WORKER_ID": "test-worker",
                "ASTRA_WORKER_OUTPUT_ROOT": str(Path(root) / "output"),
                "ASTRA_WORKER_BATCH_SIZE": "2",
            }
            with self.assertRaises(WorkerStartupError):
                build_worker_from_env(env)

    def test_startup_requires_all_worker_configuration(self):
        with self.assertRaises(WorkerStartupError):
            build_worker_from_env({})

    def test_manifest_reader_rejects_symlinks_and_oversized_files(self):
        with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as other:
            target = Path(other) / "manifest.json"
            target.write_text('{"models":[]}', encoding="utf-8")
            link = Path(root) / "manifest.json"
            try:
                link.symlink_to(target)
            except (OSError, NotImplementedError):
                self.skipTest("Symlinks unavailable on this test host.")
            with self.assertRaises(WorkerStartupError):
                _read_manifest(str(link))
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "manifest.json"
            path.write_text("x" * 1_000_001, encoding="utf-8")
            with self.assertRaises(WorkerStartupError):
                _read_manifest(str(path))

    def test_worker_startup_checks_moderation_readiness_before_worker_build(self):
        with tempfile.TemporaryDirectory() as root:
            model_root = Path(root) / "models"
            model_root.mkdir()
            manifest_path = Path(root) / "manifest.json"
            manifest_path.write_text(json.dumps({"models": []}), encoding="utf-8")
            env = {
                "ASTRA_MODEL_ROOT": str(model_root),
                "ASTRA_RUNTIME_MANIFEST_PATH": str(manifest_path),
                "ASTRA_RUNTIME_IMAGE": "registry.example/astra/runtime@sha256:" + "a" * 64,
                "ASTRA_GPU_DEVICE": "0",
                "ASTRA_GPU_HOST_ID": "test-host",
                "ASTRA_GPU_UUID": "GPU-abcdef12-1234-1234-1234-123456789abc",
                "ASTRA_GPU_LAUNCH_LOCK_PATH": str(Path(root) / "gpu-launch.lock"),
                "ASTRA_WORKER_API_URL": "https://worker.example",
                "ASTRA_WORKER_TOKEN": "w" * 40,
                "SUPABASE_URL": "https://project.supabase.co",
                "SUPABASE_SERVICE_ROLE_KEY": "s" * 40,
                "ASTRA_MODERATION_URL": "https://moderation.example",
                "ASTRA_MODERATION_TOKEN": "m" * 40,
                "ASTRA_WORKER_ID": "test-worker",
                "ASTRA_WORKER_OUTPUT_ROOT": str(Path(root) / "output"),
            }
            moderation = Mock()
            sentinel = object()
            with patch("worker_process.DockerSandboxExecutor"), \
                 patch("worker_process.PrivateWorkerClient"), \
                 patch("worker_process.SupabasePrivateAssetStore"), \
                 patch("worker_process.moderation_provider_from_env", return_value=moderation), \
                 patch("worker_process.build_generation_worker", return_value=sentinel) as build:
                result = build_worker_from_env(env)
            self.assertIs(result, sentinel)
            moderation.check_ready.assert_called_once_with()
            build.assert_called_once()

    def test_unexpected_worker_errors_use_bounded_backoff_without_leaking_details(self):
        worker = FakeWorker([RuntimeError("sensitive backend response"), 0])
        stop = FakeStopEvent(stop_after_waits=2)
        with patch("builtins.print") as output:
            run_worker_loop(worker, stop, idle_seconds=2, max_backoff_seconds=5)
        self.assertEqual(worker.calls, 2)
        self.assertEqual(stop.waits, [2.0, 2.0])
        output.assert_called_once_with("ASTRA_WORKER_LOOP_ERROR", flush=True)

    def test_invalid_worker_result_and_invalid_bounds_are_rejected(self):
        worker = FakeWorker([True])
        with self.assertRaises(RuntimeError):
            run_worker_loop(worker, FakeStopEvent(), idle_seconds=1)
        with self.assertRaises(ValueError):
            run_worker_loop(FakeWorker([0]), FakeStopEvent(), idle_seconds=0)
        with self.assertRaises(ValueError):
            run_worker_loop(FakeWorker([0]), FakeStopEvent(), idle_seconds=2, max_backoff_seconds=1)


if __name__ == "__main__":
    unittest.main()
