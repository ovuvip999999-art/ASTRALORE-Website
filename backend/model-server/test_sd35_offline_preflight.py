import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from sd35_offline_preflight import EXPECTED_PACKAGES, run_preflight

MODEL_ID = "stabilityai/stable-diffusion-3.5-medium"
REVISION = "b940f670f0eda2d07fbb75229e779da1ad11eb80"


class FakeCuda:
    def is_available(self):
        return True

    def device_count(self):
        return 1

    def get_device_properties(self, index):
        return SimpleNamespace(name="Fake T4", total_memory=16 * 1024**3)

    def mem_get_info(self, index=0):
        return 12 * 1024**3, 16 * 1024**3


class FakeTorch:
    __version__ = "2.5.1+cu124"
    version = SimpleNamespace(cuda="12.4")
    cuda = FakeCuda()


class SD35OfflinePreflightTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.model_root = root / "model"
        self.model_root.mkdir()
        artifact = self.model_root / "model_index.json"
        artifact.write_text('{"_class_name":"StableDiffusion3Pipeline"}', encoding="utf-8")
        raw = artifact.read_bytes()
        self.manifest = root / "manifest.json"
        self.manifest.write_text(json.dumps({
            "models": [{
                "model_id": MODEL_ID,
                "revision": REVISION,
                "modality": "image",
                "files": [{
                    "path": "model_index.json",
                    "sha256": hashlib.sha256(raw).hexdigest(),
                    "size_bytes": len(raw),
                }],
                "min_vram_mb": 10240,
                "max_width": 1024,
                "max_height": 1024,
                "max_pixels": 1048576,
                "runtime": "diffusers",
                "allow_remote_code": False,
                "license_id": "stabilityai-community-license",
                "license_reviewed_by_owner": False,
            }]
        }), encoding="utf-8")
        self.packages = dict(EXPECTED_PACKAGES)

    def run_check(self, **kwargs):
        return run_preflight(
            manifest_path=self.manifest,
            model_root=self.model_root,
            python_version=kwargs.pop("python_version", (3, 12)),
            package_versions=kwargs.pop("package_versions", self.packages),
            torch_module=kwargs.pop("torch_module", FakeTorch()),
            **kwargs,
        )

    def test_passes_compatibility_without_attesting_license_or_authorizing_inference(self):
        report = self.run_check()
        self.assertTrue(report["compatibility_preflight_passed"])
        self.assertTrue(report["artifact_integrity_passed"])
        self.assertTrue(report["gpu_runtime_verified"])
        self.assertTrue(report["model"]["verified"])
        self.assertFalse(report["model"]["manifest_license_review_flag"])
        self.assertFalse(report["inference_performed"])
        self.assertFalse(report["production_worker_approved"])
        self.assertFalse(report["generation_enabled"])

    def test_cpu_only_verifies_artifacts_without_gpu_or_package_checks(self):
        report = self.run_check(cpu_only=True, python_version=(3, 99), package_versions={})
        self.assertTrue(report["cpu_artifact_check_passed"])
        self.assertTrue(report["artifact_integrity_passed"])
        self.assertFalse(report["compatibility_preflight_passed"])
        self.assertFalse(report["gpu_runtime_verified"])
        self.assertFalse(report["cuda"]["checked"])
        self.assertTrue(report["model"]["verified"])
        self.assertEqual(report["model"]["artifact_count"], 1)
        self.assertFalse(report["inference_performed"])
        self.assertFalse(report["network_used"])

    def test_runtime_mismatch_does_not_skip_artifact_integrity_check(self):
        report = self.run_check(python_version=(3, 13))
        self.assertFalse(report["compatibility_preflight_passed"])
        self.assertTrue(report["model"]["verified"])
        self.assertTrue(report["artifact_integrity_passed"])
        self.assertIn("PYTHON_VERSION_MISMATCH", report["failures"])

        packages = dict(self.packages)
        packages["diffusers"] = "0.42.1"
        report = self.run_check(package_versions=packages)
        self.assertFalse(report["compatibility_preflight_passed"])
        self.assertTrue(report["model"]["verified"])
        self.assertIn("PACKAGE_VERSION_MISMATCH:diffusers", report["failures"])

    def test_cuda_or_vram_mismatch_blocks_gpu_preflight_but_still_checks_artifacts(self):
        no_cuda = SimpleNamespace(
            __version__="2.5.1+cu124",
            version=SimpleNamespace(cuda="12.4"),
            cuda=SimpleNamespace(is_available=lambda: False, device_count=lambda: 0),
        )
        report = self.run_check(torch_module=no_cuda)
        self.assertFalse(report["compatibility_preflight_passed"])
        self.assertTrue(report["artifact_integrity_passed"])
        self.assertIn("CUDA_GPU_UNAVAILABLE", report["failures"])

        low_vram = FakeTorch()
        low_vram.cuda = SimpleNamespace(
            is_available=lambda: True,
            device_count=lambda: 1,
            get_device_properties=lambda index: SimpleNamespace(name="Small GPU"),
            mem_get_info=lambda index=0: (4 * 1024**3, 8 * 1024**3),
        )
        report = self.run_check(torch_module=low_vram)
        self.assertFalse(report["compatibility_preflight_passed"])
        self.assertTrue(report["artifact_integrity_passed"])
        self.assertIn("GPU_TOTAL_VRAM_BELOW_MANIFEST_REQUIREMENT", report["failures"])

    def test_modified_artifact_fails_checksum_verification_in_cpu_mode(self):
        (self.model_root / "model_index.json").write_text("tampered", encoding="utf-8")
        report = self.run_check(cpu_only=True)
        self.assertFalse(report["cpu_artifact_check_passed"])
        self.assertFalse(report["artifact_integrity_passed"])
        self.assertTrue(any(
            item.startswith("MODEL_MANIFEST_OR_CHECKSUM_FAILED")
            for item in report["failures"]
        ))


if __name__ == "__main__":
    unittest.main()
