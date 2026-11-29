import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from host_preflight import HostPreflightError, run_host_preflight
from sandbox_policy import SandboxConfig

IMAGE = "registry.example/astra/runtime@sha256:" + "d" * 64
LOCAL_IMAGE_ID = "sha256:" + "e" * 64
GPU_UUID = "GPU-abcdef12-1234-1234-1234-123456789abc"


class HostPreflightTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.model_root = Path(self.temp.name) / "models"
        self.model_root.mkdir()
        self.config = SandboxConfig(image=IMAGE, model_directory=self.model_root, gpu_device="0")

    def runners(self, *, total=24576, free=20000, gpu_uuid=GPU_UUID, digests=None,
                image_id=LOCAL_IMAGE_ID, probe_output="ASTRA_CUDA_GPU_OK", probe_returncode=0):
        docker_calls = []
        gpu_calls = []

        def docker(command, **kwargs):
            docker_calls.append(command)
            if command[1:2] == ["info"]:
                output, code = "27.4.1", 0
            elif command[1:2] == ["image"]:
                if "{{.Id}}" in command:
                    output, code = image_id, 0
                else:
                    output, code = json.dumps(digests or [IMAGE]), 0
            else:
                output, code = probe_output, probe_returncode
            return Mock(returncode=code, stdout=output)

        def gpu(command, **kwargs):
            gpu_calls.append(command)
            return Mock(returncode=0, stdout=f"0, {gpu_uuid}, {total}, {free}\n")

        return docker, gpu, docker_calls, gpu_calls

    def preflight(self, docker, gpu):
        return run_host_preflight(
            self.config, required_vram_mb=16000, expected_gpu_uuid=GPU_UUID,
            docker_runner=docker, gpu_runner=gpu,
        )

    def test_passes_only_when_daemon_digest_gpu_identity_and_cuda_are_ready(self):
        docker, gpu, calls, gpu_calls = self.runners()
        result = self.preflight(docker, gpu)
        self.assertEqual(result["gpu_free_vram_mb"], 20000)
        self.assertEqual(result["gpu_uuid"], GPU_UUID)
        self.assertEqual(result["runtime_image_digest"], IMAGE)
        self.assertEqual(result["runtime_image_reference"], IMAGE)
        self.assertEqual(result["cuda_container_probe"], "passed")
        self.assertEqual(len(calls), 3)
        self.assertIn("--query-gpu=index,uuid,memory.total,memory.free", gpu_calls[0])
        probe = calls[2]
        self.assertIn("--gpus", probe)
        self.assertIn("device=0", probe)
        self.assertIn("--network", probe)
        self.assertIn("none", probe)
        self.assertIn(IMAGE, probe)

    def test_preflights_local_image_by_exact_immutable_docker_id(self):
        self.config = SandboxConfig(
            image=LOCAL_IMAGE_ID, model_directory=self.model_root, gpu_device="0"
        )
        docker, gpu, calls, _ = self.runners(image_id=LOCAL_IMAGE_ID)
        result = self.preflight(docker, gpu)
        self.assertEqual(result["runtime_image_id"], LOCAL_IMAGE_ID)
        self.assertEqual(result["runtime_image_reference"], LOCAL_IMAGE_ID)
        self.assertNotIn("runtime_image_digest", result)
        inspect = calls[1]
        self.assertIn("{{.Id}}", inspect)
        self.assertEqual(inspect[-1], LOCAL_IMAGE_ID)
        self.assertIn(LOCAL_IMAGE_ID, calls[2])

    def test_rejects_local_image_id_when_docker_reports_a_different_id(self):
        self.config = SandboxConfig(
            image=LOCAL_IMAGE_ID, model_directory=self.model_root, gpu_device="0"
        )
        docker, gpu, calls, _ = self.runners(image_id="sha256:" + "f" * 64)
        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(docker, gpu)
        self.assertEqual(caught.exception.args[0], "RUNTIME_IMAGE_ID_UNVERIFIED")
        self.assertEqual(len(calls), 2)

    def test_rejects_uuid_that_does_not_match_configured_index(self):
        docker, gpu, calls, _ = self.runners(gpu_uuid="GPU-11111111-2222-3333-4444-555555555555")
        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(docker, gpu)
        self.assertEqual(caught.exception.args[0], "GPU_DEVICE_UUID_MISMATCH")
        self.assertEqual(len(calls), 2)

    def test_rejects_invalid_expected_uuid(self):
        docker, gpu, _, _ = self.runners()
        with self.assertRaises(HostPreflightError) as caught:
            run_host_preflight(self.config, required_vram_mb=16000, expected_gpu_uuid="0",
                               docker_runner=docker, gpu_runner=gpu)
        self.assertEqual(caught.exception.args[0], "GPU_UUID_REQUIREMENT_INVALID")

    def test_rejects_unverified_runtime_image_digest(self):
        docker, gpu, _, _ = self.runners(digests=["registry.example/astra/runtime:latest"])
        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(docker, gpu)
        self.assertEqual(caught.exception.args[0], "RUNTIME_IMAGE_DIGEST_UNVERIFIED")

    def test_rejects_insufficient_free_gpu_memory(self):
        docker, gpu, _, _ = self.runners(total=24576, free=8000)
        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(docker, gpu)
        self.assertEqual(caught.exception.args[0], "GPU_VRAM_INSUFFICIENT")

    def test_rejects_missing_gpu_device(self):
        docker, _, _, _ = self.runners()

        def missing_gpu(command, **kwargs):
            return Mock(returncode=0, stdout="1, GPU-abcdef12-1234-1234-1234-123456789abc, 24576, 20000\n")

        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(docker, missing_gpu)
        self.assertEqual(caught.exception.args[0], "GPU_DEVICE_UNAVAILABLE")

    def test_rejects_cuda_probe_without_success_marker(self):
        docker, gpu, _, _ = self.runners(probe_output="CUDA unavailable")
        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(docker, gpu)
        self.assertEqual(caught.exception.args[0], "CUDA_CONTAINER_PROBE_FAILED")

    def test_rejects_cuda_container_execution_failure(self):
        docker, gpu, _, _ = self.runners(probe_returncode=1)
        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(docker, gpu)
        self.assertEqual(caught.exception.args[0], "CUDA_CONTAINER_PROBE_FAILED")

    def test_never_runs_when_docker_daemon_is_unavailable(self):
        def failed(command, **kwargs):
            return Mock(returncode=1, stdout="")
        with self.assertRaises(HostPreflightError) as caught:
            self.preflight(failed, failed)
        self.assertEqual(caught.exception.args[0], "HOST_PREFLIGHT_COMMAND_FAILED")


if __name__ == "__main__":
    unittest.main()
