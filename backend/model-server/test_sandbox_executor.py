import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from sandbox_executor import DockerSandboxExecutor, SandboxExecutionError
from sandbox_policy import SandboxConfig, SandboxLimits

IMAGE = "registry.example/astra/runtime@sha256:" + "b" * 64


class GpuLaunchLock:
    """In-process test double; interprocess flock is tested in test_gpu_launch_lock."""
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


class FakeProcess:
    def __init__(self, *, returncode=0, never_exit=False, stdout_data=None):
        self.returncode = returncode
        self.never_exit = never_exit
        self.stdin = Mock()
        if stdout_data is None:
            stdout_data = json.dumps({"ok": True, "filename": "result.png"}).encode("utf-8")
        self.stdout = io.BytesIO(stdout_data)
        self.pid = 12345
        self.killed = False

    def poll(self):
        return None if self.never_exit and not self.killed else self.returncode

    def wait(self, timeout=None):
        self.killed = True
        return self.returncode

    def kill(self):
        self.killed = True


class GateStdin:
    def __init__(self):
        self.data = bytearray()
        self.closed = False

    def write(self, value):
        self.data.extend(value)
        return len(value)

    def flush(self):
        return None

    def close(self):
        self.closed = True


class GateProcess:
    def __init__(self):
        self.returncode = 0
        self.stdin = GateStdin()
        self.stdout = io.BytesIO(json.dumps({"ok": True, "filename": "result.png"}).encode("utf-8"))
        self.pid = 12346
        self.killed = False

    def poll(self):
        return self.returncode if self.stdin.closed or self.killed else None

    def wait(self, timeout=None):
        self.killed = True
        return self.returncode

    def kill(self):
        self.killed = True


class SandboxExecutorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.models = self.root / "models"
        self.models.mkdir()
        self.output = self.root / "output"
        self.output.mkdir()
        self.commands = []
        self.launch_commands = []
        self.process = FakeProcess()

        def run_command(command, **kwargs):
            self.commands.append(command)
            if command[1:3] == ["cp", command[2]] and len(command) == 4:
                destination = Path(command[3])
                (destination / "result.png").write_bytes(b"valid-test-image")
            return Mock(returncode=0)

        self.run_command = run_command

    def executor(self, *, process=None, timeout=30, image=IMAGE):
        selected = process or self.process
        return DockerSandboxExecutor(
            config=SandboxConfig(
                image=image,
                model_directory=self.models,
                gpu_device="0",
                limits=SandboxLimits(timeout_seconds=timeout),
            ),
            popen_factory=lambda command, **kwargs: self.launch_commands.append(command) or selected,
            run_command=self.run_command,
            poll_interval=0.01,
            cleanup_timeout=0.5,
        )

    def test_executes_with_immutable_local_docker_image_id(self):
        image_id = "sha256:" + "c" * 64
        executor = self.executor(image=image_id)
        result = executor.execute(
            {"model_id": "test-model"},
            output_dir=self.output,
            cancel_event=threading.Event(),
        )
        self.assertEqual(result, self.output.resolve() / "result.png")
        self.assertIn(image_id, self.launch_commands[0])
        self.assertIn("--network", self.launch_commands[0])
        self.assertIn("none", self.launch_commands[0])
        self.assertIn("--read-only", self.launch_commands[0])
        self.assertIn("--cap-drop", self.launch_commands[0])

    def test_fenced_launch_marks_running_before_sending_payload_and_marks_stopped_after_removal(self):
        lock_dir = self.root / "locks"
        lock_dir.mkdir(mode=0o700)
        lock_path = lock_dir / "gpu-launch.lock"
        lock = GpuLaunchLock(lock_path).acquire()
        nonce = "66666666-6666-4666-8666-666666666666"
        job_id = "22222222-2222-4222-8222-222222222222"
        reservation_id = "55555555-5555-4555-8555-555555555555"
        container_id = "a" * 64
        events = []
        process = GateProcess()

        def run_command(command, **kwargs):
            self.commands.append(command)
            if command[1] == "inspect":
                return Mock(returncode=0, stdout=f"{container_id}|true\n")
            if command[1] == "cp":
                Path(command[3], "result.png").write_bytes(b"valid-test-image")
            return Mock(returncode=0, stdout="")

        executor = DockerSandboxExecutor(
            config=SandboxConfig(
                image=IMAGE, model_directory=self.models, gpu_device="0",
                limits=SandboxLimits(timeout_seconds=30),
            ),
            popen_factory=lambda command, **kwargs: self.launch_commands.append(command) or process,
            run_command=run_command,
            poll_interval=0.01,
            cleanup_timeout=0.5,
            launch_lock_path=lock_path,
        )
        result = executor.execute(
            {
                "model_id": "test-model",
                "launch_intent_nonce": nonce,
                "job": {"id": job_id, "reservation_id": reservation_id},
            },
            output_dir=self.output,
            cancel_event=threading.Event(),
            launch_lock=lock,
            mark_running_callback=lambda value: events.append(("running", value)) or True,
            mark_stopped_callback=lambda value: events.append(("stopped", value)) or True,
            abort_callback=lambda: events.append(("aborted", None)) or True,
        )
        self.assertEqual(result, self.output.resolve() / "result.png")
        self.assertEqual(events, [("running", container_id), ("stopped", container_id)])
        self.assertFalse(lock.is_held)
        command = self.launch_commands[0]
        self.assertIn("ASTRA_LAUNCH_INTENT_NONCE=" + nonce, command)
        self.assertIn("ASTRA_LAUNCH_JOB_ID=" + job_id, command)
        self.assertIn("ASTRA_LAUNCH_RESERVATION_ID=" + reservation_id, command)
        sent = json.loads(bytes(process.stdin.data).decode("utf-8"))
        self.assertEqual(sent["launch_intent_nonce"], nonce)

    def test_fenced_prelaunch_failure_aborts_pending_intent_after_confirmed_cleanup(self):
        lock_dir = self.root / "locks"
        lock_dir.mkdir(mode=0o700)
        lock = GpuLaunchLock(lock_dir / "gpu-launch.lock").acquire()
        nonce = "66666666-6666-4666-8666-666666666666"
        job_id = "22222222-2222-4222-8222-222222222222"
        reservation_id = "55555555-5555-4555-8555-555555555555"
        events = []
        process = GateProcess()

        def run_command(command, **kwargs):
            self.commands.append(command)
            if command[1] == "inspect":
                return Mock(returncode=1, stdout="")
            return Mock(returncode=0, stdout="")

        executor = DockerSandboxExecutor(
            config=SandboxConfig(
                image=IMAGE, model_directory=self.models, gpu_device="0",
                limits=SandboxLimits(timeout_seconds=30),
            ),
            popen_factory=lambda command, **kwargs: process,
            run_command=run_command,
            poll_interval=0.01,
            cleanup_timeout=0.5,
            launch_lock_path=lock.path,
        )
        with patch("sandbox_executor.time.monotonic", side_effect=[0.0, 31.0]):
            with self.assertRaises(SandboxExecutionError) as caught:
                executor.execute(
                    {
                        "model_id": "test-model", "launch_intent_nonce": nonce,
                        "job": {"id": job_id, "reservation_id": reservation_id},
                    },
                    output_dir=self.output,
                    cancel_event=threading.Event(),
                    launch_lock=lock,
                    mark_running_callback=lambda _value: self.fail("must not mark running"),
                    mark_stopped_callback=lambda _value: self.fail("must not mark stopped"),
                    abort_callback=lambda: events.append("aborted") or True,
                )
        self.assertEqual(caught.exception.error_code, "SANDBOX_START_FAILED")
        self.assertEqual(events, ["aborted"])
        self.assertFalse(lock.is_held)

    def test_fenced_cleanup_requires_database_stop_confirmation(self):
        lock_dir = self.root / "locks"
        lock_dir.mkdir(mode=0o700)
        lock = GpuLaunchLock(lock_dir / "gpu-launch.lock").acquire()
        nonce = "66666666-6666-4666-8666-666666666666"
        job_id = "22222222-2222-4222-8222-222222222222"
        reservation_id = "55555555-5555-4555-8555-555555555555"
        container_id = "a" * 64
        process = GateProcess()

        def run_command(command, **kwargs):
            self.commands.append(command)
            if command[1] == "inspect":
                return Mock(returncode=0, stdout=f"{container_id}|true\n")
            if command[1] == "cp":
                Path(command[3], "result.png").write_bytes(b"valid-test-image")
            return Mock(returncode=0, stdout="")

        executor = DockerSandboxExecutor(
            config=SandboxConfig(
                image=IMAGE, model_directory=self.models, gpu_device="0",
                limits=SandboxLimits(timeout_seconds=30),
            ),
            popen_factory=lambda command, **kwargs: process,
            run_command=run_command,
            poll_interval=0.01,
            cleanup_timeout=0.5,
            launch_lock_path=lock.path,
        )
        with self.assertRaises(SandboxExecutionError) as caught:
            executor.execute(
                {
                    "model_id": "test-model", "launch_intent_nonce": nonce,
                    "job": {"id": job_id, "reservation_id": reservation_id},
                },
                output_dir=self.output,
                cancel_event=threading.Event(),
                launch_lock=lock,
                mark_running_callback=lambda _value: True,
                mark_stopped_callback=lambda _value: False,
                abort_callback=lambda: self.fail("running container must not be aborted"),
            )
        self.assertEqual(caught.exception.error_code, "GPU_LAUNCH_STATE_UNCONFIRMED")
        self.assertFalse(lock.is_held)

    def test_success_collects_one_regular_output_and_removes_container(self):
        result = self.executor().execute(
            {"model_id": "test-model", "prompt": "test"},
            output_dir=self.output,
            cancel_event=threading.Event(),
        )
        self.assertEqual(result, self.output.resolve() / "result.png")
        self.assertTrue(result.is_file())
        self.assertTrue(any(command[1:3] == ["rm", "-f"] for command in self.commands))

    def test_job_sandbox_is_labeled_with_its_reservation_for_host_reconciliation(self):
        reservation_id = "55555555-5555-4555-8555-555555555555"
        job_id = "22222222-2222-4222-8222-222222222222"
        self.executor().execute(
            {"job": {"id": job_id, "reservation_id": reservation_id}},
            output_dir=self.output,
            cancel_event=threading.Event(),
        )
        command = self.launch_commands[0]
        self.assertIn("astra.job_id=" + job_id, command)
        self.assertIn("astra.reservation_id=" + reservation_id, command)
    def test_cancel_kills_container_and_returns_sanitized_error(self):
        event = threading.Event()
        event.set()
        with self.assertRaises(SandboxExecutionError) as caught:
            self.executor(process=FakeProcess(never_exit=True)).execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=event,
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_CANCELLED")
        self.assertTrue(any(command[1:2] == ["kill"] for command in self.commands))
        self.assertTrue(any(command[1:3] == ["rm", "-f"] for command in self.commands))

    def test_execution_timeout_kills_container_and_returns_retryable_error(self):
        with patch("sandbox_executor.time.monotonic", side_effect=[0.0, 31.0]):
            with self.assertRaises(SandboxExecutionError) as caught:
                self.executor(process=FakeProcess(never_exit=True), timeout=30).execute(
                    {"model_id": "test-model"},
                    output_dir=self.output,
                    cancel_event=threading.Event(),
                )
        self.assertEqual(caught.exception.error_code, "SANDBOX_TIMEOUT")
        self.assertTrue(caught.exception.retryable)
        self.assertTrue(any(command[1:2] == ["kill"] for command in self.commands))
        self.assertTrue(any(command[1:3] == ["rm", "-f"] for command in self.commands))

    def test_unconfirmed_docker_removal_overrides_success_or_failure(self):
        def failed_removal(command, **kwargs):
            self.commands.append(command)
            if command[1:3] == ["rm", "-f"]:
                return Mock(returncode=1)
            if command[1:2] == ["cp"]:
                (self.output / "result.png").write_bytes(b"valid-test-image")
            return Mock(returncode=0)

        executor = self.executor()
        executor.run_command = failed_removal
        with self.assertRaises(SandboxExecutionError) as caught:
            executor.execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_CLEANUP_UNCONFIRMED")
        self.assertFalse(caught.exception.retryable)
        self.assertTrue(any(command[1:3] == ["rm", "-f"] for command in self.commands))

    def test_nonzero_container_exit_is_rejected(self):
        with self.assertRaises(SandboxExecutionError) as caught:
            self.executor(process=FakeProcess(returncode=17)).execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_EXIT_FAILED")

    def test_nonempty_output_directory_is_rejected_before_launch(self):
        (self.output / "unexpected.png").write_bytes(b"x")
        with self.assertRaises(SandboxExecutionError) as caught:
            self.executor().execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_OUTPUT_INVALID")

    def test_reported_filename_must_match_collected_output(self):
        process = FakeProcess(stdout_data=json.dumps({
            "ok": True, "filename": "different.png"
        }).encode("utf-8"))
        with self.assertRaises(SandboxExecutionError) as caught:
            self.executor(process=process).execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_PROTOCOL_INVALID")

    def test_oversized_result_protocol_is_rejected(self):
        process = FakeProcess(stdout_data=b"x" * 5000)
        with self.assertRaises(SandboxExecutionError) as caught:
            self.executor(process=process).execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_PROTOCOL_INVALID")

    def test_failed_docker_copy_is_rejected_even_if_partial_file_exists(self):
        def failed_copy(command, **kwargs):
            self.commands.append(command)
            if command[1] == "cp":
                (self.output / "result.png").write_bytes(b"partial")
                return Mock(returncode=1)
            return Mock(returncode=0)

        executor = self.executor()
        executor.run_command = failed_copy
        with self.assertRaises(SandboxExecutionError) as caught:
            executor.execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_OUTPUT_INVALID")

    def test_unsupported_output_file_is_rejected(self):
        def bad_copy(command, **kwargs):
            self.commands.append(command)
            if command[1] == "cp":
                (self.output / "payload.py").write_text("not media")
            return Mock(returncode=0)

        executor = self.executor()
        executor.run_command = bad_copy
        with self.assertRaises(SandboxExecutionError) as caught:
            executor.execute(
                {"model_id": "test-model"},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_OUTPUT_INVALID")

    def test_payload_must_be_json_serializable_and_bounded(self):
        with self.assertRaises(SandboxExecutionError) as caught:
            self.executor().execute(
                {"not_json": object()},
                output_dir=self.output,
                cancel_event=threading.Event(),
            )
        self.assertEqual(caught.exception.error_code, "SANDBOX_PROTOCOL_INVALID")


if __name__ == "__main__":
    unittest.main()
