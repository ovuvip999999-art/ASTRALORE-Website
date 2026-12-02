import builtins
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import astra_sandbox_entrypoint as entrypoint


class EntrypointProtocolTests(unittest.TestCase):
    def authorized_request(self):
        return {
            "model_id": "astra-image",
            "model_revision": "a" * 40,
            "job": {
                "id": "22222222-2222-4222-8222-222222222222",
                "reservation_id": "55555555-5555-4555-8555-555555555555",
            },
            "manifest": {"models": []},
            "launch_intent_nonce": "66666666-6666-4666-8666-666666666666",
        }

    def launch_environment(self):
        return {
            "ASTRA_LAUNCH_INTENT_NONCE": "66666666-6666-4666-8666-666666666666",
            "ASTRA_LAUNCH_JOB_ID": "22222222-2222-4222-8222-222222222222",
            "ASTRA_LAUNCH_RESERVATION_ID": "55555555-5555-4555-8555-555555555555",
        }

    def test_accepts_exact_bounded_request_shape_only_with_matching_launch_identity(self):
        request = self.authorized_request()
        with patch.dict("os.environ", self.launch_environment()), patch.object(
            entrypoint.sys, "stdin", io.TextIOWrapper(io.BytesIO(json.dumps(request).encode("utf-8")))
        ):
            self.assertEqual(entrypoint._read_request(), request)

    def test_launch_nonce_must_match_the_exact_container_job_and_reservation(self):
        request = self.authorized_request()
        request["launch_intent_nonce"] = "77777777-7777-4777-8777-777777777777"
        with patch.dict("os.environ", self.launch_environment()), patch.object(
            entrypoint.sys, "stdin", io.TextIOWrapper(io.BytesIO(json.dumps(request).encode("utf-8")))
        ):
            with self.assertRaises(entrypoint.EntrypointError):
                entrypoint._read_request()

    def test_invalid_launch_identity_is_rejected_before_any_model_runtime_import(self):
        request = self.authorized_request()
        request["job"]["id"] = "job-1"
        attempted = []
        original_import = builtins.__import__
        def tracked_import(name, *args, **kwargs):
            if name in {"runtime_manifest", "runtime_registry", "sd35_adapter", "wan21_adapter"}:
                attempted.append(name)
                raise AssertionError("model runtime import attempted before launch authorization")
            return original_import(name, *args, **kwargs)
        with patch.dict("os.environ", self.launch_environment()), patch.object(
            entrypoint.sys, "stdin", io.TextIOWrapper(io.BytesIO(json.dumps(request).encode("utf-8")))
        ), patch("builtins.__import__", side_effect=tracked_import), patch.object(
            entrypoint.sys, "stderr", io.StringIO()
        ):
            self.assertEqual(entrypoint.main(), 1)
        self.assertEqual(attempted, [])

    def test_rejects_unknown_request_fields(self):
        request = self.authorized_request()
        request["extra"] = True
        with patch.object(entrypoint.sys, "stdin", io.TextIOWrapper(io.BytesIO(
            json.dumps(request).encode("utf-8")
        ))):
            with self.assertRaises(entrypoint.EntrypointError):
                entrypoint._read_request()

    def test_wan_factory_uses_code_owned_factory_name(self):
        expected = object()
        model = {"runtime": "wan-video"}
        with patch.object(entrypoint, "_model_directory", return_value=Path("/models/wan")), \
             patch.object(entrypoint, "make_wan_factory", return_value=lambda _model: expected) as factory:
            self.assertIs(entrypoint._factory("wan-video", model), expected)
        factory.assert_called_once_with(model_dir=Path("/models/wan"), precision="bf16")

    def test_wan_factory_fp16_is_selected_only_by_trusted_image_environment(self):
        expected = object()
        model = {"runtime": "wan-video"}
        with patch.dict("os.environ", {"ASTRA_WAN_PRECISION": "fp16"}), \
             patch.object(entrypoint, "_model_directory", return_value=Path("/models/wan")), \
             patch.object(entrypoint, "make_wan_factory", return_value=lambda _model: expected) as factory:
            self.assertIs(entrypoint._factory("wan-video", model), expected)
        factory.assert_called_once_with(model_dir=Path("/models/wan"), precision="fp16")

    def test_wan_factory_rejects_invalid_trusted_precision_configuration(self):
        model = {"runtime": "wan-video"}
        with patch.dict("os.environ", {"ASTRA_WAN_PRECISION": "tf32"}), \
             patch.object(entrypoint, "_model_directory", return_value=Path("/models/wan")), \
             patch.object(entrypoint, "make_wan_factory") as factory:
            with self.assertRaises(entrypoint.EntrypointError):
                entrypoint._factory("wan-video", model)
        factory.assert_not_called()

    def test_exact_pinned_wan_apache_revision_passes_narrow_license_gate_without_owner_flag(self):
        model = {
            "model_id": "Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
            "revision": "0fad780a534b6463e45facd96134c9f345acfa5b",
            "license_id": "apache-2.0",
            "license_reviewed_by_owner": False,
        }
        self.assertTrue(entrypoint._model_license_gate_satisfied(model))

    def test_narrow_wan_license_gate_rejects_other_model_revision_or_license(self):
        base = {
            "model_id": "Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
            "revision": "0fad780a534b6463e45facd96134c9f345acfa5b",
            "license_id": "apache-2.0",
            "license_reviewed_by_owner": False,
        }
        for changes in (
            {"revision": "a" * 40},
            {"model_id": "Wan-AI/another-model"},
            {"license_id": "custom-license"},
        ):
            model = {**base, **changes}
            with self.subTest(changes=changes):
                self.assertFalse(entrypoint._model_license_gate_satisfied(model))

    def test_other_models_still_require_owner_review(self):
        model = {
            "model_id": "astra/test-image", "revision": "a" * 40,
            "license_id": "apache-2.0", "license_reviewed_by_owner": False,
        }
        self.assertFalse(entrypoint._model_license_gate_satisfied(model))

    def test_model_directory_must_remain_inside_model_root(self):
        with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as outside:
            root_path = Path(root)
            outside_file = Path(outside) / "weights.safetensors"
            outside_file.write_bytes(b"x")
            model = {"files": [{"resolved_path": str(outside_file)}]}
            with patch.object(entrypoint, "MODEL_ROOT", root_path):
                with self.assertRaises(entrypoint.EntrypointError):
                    entrypoint._model_directory(model)


if __name__ == "__main__":
    unittest.main()
