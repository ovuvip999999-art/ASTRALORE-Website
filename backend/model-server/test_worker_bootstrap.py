import hashlib
import json
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from safety_gate import SafetyDecision
from sandbox_executor import DockerSandboxExecutor
from sandbox_policy import SandboxConfig
from worker_bootstrap import WorkerStartupError, build_generation_worker

MODEL_ID = "astra/test-image"
REVISION = "c" * 40


class FakeModerationProvider:
    def moderate_prompt(self, prompt, modality):
        return SafetyDecision("allow", "benign", 0.99)

    def moderate_output(self, media_path, modality):
        return SafetyDecision("allow", "none", 0.99)


class FakeClient:
    def __init__(self):
        self.claim_calls = 0

    def claim(self, **kwargs):
        self.claim_calls += 1
        return []


class FakeAssetStore:
    pass


class WorkerBootstrapTests(unittest.TestCase):
    def build_manifest(self, root, *, owner_reviewed=True, model_id=MODEL_ID, revision=REVISION, license_id="test-license"):
        weight = Path(root) / "weights.bin"
        weight.write_bytes(b"ASTRA-TEST-WEIGHTS")
        payload = {
            "models": [{
                "model_id": model_id,
                "revision": revision,
                "modality": "image",
                "files": [{
                    "path": "weights.bin",
                    "sha256": hashlib.sha256(weight.read_bytes()).hexdigest(),
                    "size_bytes": weight.stat().st_size,
                }],
                "min_vram_mb": 4096,
                "max_width": 512,
                "max_height": 512,
                "max_pixels": 262144,
                "runtime": "diffusers",
                "allow_remote_code": False,
                "license_id": license_id,
                "license_reviewed_by_owner": owner_reviewed,
            }]
        }
        return json.dumps(payload)

    def build(self, root, *, owner_reviewed=True, moderation=FakeModerationProvider(), executor=None, model_id=MODEL_ID, revision=REVISION, license_id="test-license"):
        client = FakeClient()
        sandbox = executor or DockerSandboxExecutor(
            config=SandboxConfig(
                image="registry.example/astra/runtime@sha256:" + "b" * 64,
                model_directory=root,
                gpu_device="0",
            ),
            launch_lock_path=str(Path(root) / "gpu-launch.lock"),
        )
        with patch("worker_bootstrap.run_host_preflight", return_value={
            "gpu_free_vram_mb": 16000,
        }):
            worker = build_generation_worker(
                manifest_json=self.build_manifest(root, owner_reviewed=owner_reviewed, model_id=model_id, revision=revision, license_id=license_id),
                model_root=root,
                sandbox_executor=sandbox,
                moderation_provider=moderation,
                client=client,
                asset_store=FakeAssetStore(),
                worker_id="bootstrap-test-worker",
                output_root=Path(root) / "worker-output",
                expected_gpu_uuid="GPU-abcdef12-1234-1234-1234-123456789abc",
            )
        return worker, client

    def test_builds_worker_with_supervised_sandbox_adapter(self):
        with tempfile.TemporaryDirectory() as root:
            worker, client = self.build(root)
            self.assertEqual(list(worker.adapters), [(MODEL_ID, REVISION)])
            self.assertEqual(type(worker.adapters[(MODEL_ID, REVISION)]).__name__, "SandboxGenerationAdapter")
            self.assertIsNotNone(worker.safety_gate)
            self.assertEqual(client.claim_calls, 0)

    def test_startup_refuses_missing_moderation_provider(self):
        with tempfile.TemporaryDirectory() as root:
            manifest = self.build_manifest(root)
            with self.assertRaises(WorkerStartupError):
                build_generation_worker(
                    manifest_json=manifest,
                    model_root=root,
                    sandbox_executor=DockerSandboxExecutor(config=SandboxConfig(
                        image="registry.example/astra/runtime@sha256:" + "b" * 64,
                        model_directory=root,
                        gpu_device="0",
                    )),
                    moderation_provider=None,
                    client=FakeClient(),
                    asset_store=FakeAssetStore(),
                    worker_id="test",
                    output_root=Path(root) / "output",
                    expected_gpu_uuid="GPU-abcdef12-1234-1234-1234-123456789abc",
                )

    def test_startup_refuses_unreviewed_or_unavailable_model_runtime(self):
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaises(WorkerStartupError):
                self.build(root, owner_reviewed=False)
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaises(WorkerStartupError):
                self.build(root, owner_reviewed=True, executor=object())


    def test_startup_accepts_exact_pinned_wan_apache_model_without_owner_flag(self):
        with tempfile.TemporaryDirectory() as root:
            worker, _ = self.build(
                root,
                owner_reviewed=False,
                model_id="Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
                revision="0fad780a534b6463e45facd96134c9f345acfa5b",
                license_id="apache-2.0",
            )
            self.assertEqual(
                list(worker.adapters),
                [("Wan-AI/Wan2.1-T2V-1.3B-Diffusers", "0fad780a534b6463e45facd96134c9f345acfa5b")],
            )

    def test_startup_refuses_host_preflight_failure(self):
        with tempfile.TemporaryDirectory() as root:
            manifest = self.build_manifest(root)
            executor = DockerSandboxExecutor(config=SandboxConfig(
                image="registry.example/astra/runtime@sha256:" + "b" * 64,
                model_directory=root,
                gpu_device="0",
            ))
            with patch("worker_bootstrap.run_host_preflight", side_effect=RuntimeError("untrusted details")):
                with self.assertRaises(WorkerStartupError):
                    build_generation_worker(
                        manifest_json=manifest,
                        model_root=root,
                        sandbox_executor=executor,
                        moderation_provider=FakeModerationProvider(),
                        client=FakeClient(),
                        asset_store=FakeAssetStore(),
                        worker_id="test",
                        output_root=Path(root) / "output",
                        expected_gpu_uuid="GPU-abcdef12-1234-1234-1234-123456789abc",
                    )

    def test_startup_refuses_sandbox_mount_mismatch(self):
        with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as other:
            manifest = self.build_manifest(root)
            executor = DockerSandboxExecutor(config=SandboxConfig(
                image="registry.example/astra/runtime@sha256:" + "b" * 64,
                model_directory=other,
                gpu_device="0",
            ))
            with self.assertRaises(WorkerStartupError):
                build_generation_worker(
                    manifest_json=manifest,
                    model_root=root,
                    sandbox_executor=executor,
                    moderation_provider=FakeModerationProvider(),
                    client=FakeClient(),
                    asset_store=FakeAssetStore(),
                    worker_id="test",
                    output_root=Path(root) / "output",
                    expected_gpu_uuid="GPU-abcdef12-1234-1234-1234-123456789abc",
                )

    def test_startup_refuses_model_artifact_tampering(self):
        with tempfile.TemporaryDirectory() as root:
            manifest = self.build_manifest(root)
            (Path(root) / "weights.bin").write_bytes(b"TAMPERED-TEST-WEIGHTS")
            with self.assertRaises(WorkerStartupError):
                build_generation_worker(
                    manifest_json=manifest,
                    model_root=root,
                    sandbox_executor=DockerSandboxExecutor(config=SandboxConfig(
                        image="registry.example/astra/runtime@sha256:" + "b" * 64,
                        model_directory=root,
                        gpu_device="0",
                    )),
                    moderation_provider=FakeModerationProvider(),
                    client=FakeClient(),
                    asset_store=FakeAssetStore(),
                    worker_id="test",
                    output_root=Path(root) / "output",
                    expected_gpu_uuid="GPU-abcdef12-1234-1234-1234-123456789abc",
                )

    def test_startup_refuses_missing_queue_client_or_asset_store(self):
        with tempfile.TemporaryDirectory() as root:
            manifest = self.build_manifest(root)
            with self.assertRaises(WorkerStartupError):
                build_generation_worker(
                    manifest_json=manifest,
                    model_root=root,
                    sandbox_executor=DockerSandboxExecutor(config=SandboxConfig(
                        image="registry.example/astra/runtime@sha256:" + "b" * 64,
                        model_directory=root,
                        gpu_device="0",
                    )),
                    moderation_provider=FakeModerationProvider(),
                    client=None,
                    asset_store=FakeAssetStore(),
                    worker_id="test",
                    output_root=Path(root) / "output",
                    expected_gpu_uuid="GPU-abcdef12-1234-1234-1234-123456789abc",
                )


if __name__ == "__main__":
    unittest.main()
