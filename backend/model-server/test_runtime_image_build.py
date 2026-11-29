import subprocess
import unittest
from unittest.mock import Mock

from runtime_image_build import RuntimeBuildError, build_runtime_image


BASE = "pytorch/pytorch@sha256:" + "a" * 64
IMAGE_ID = "sha256:" + "c" * 64


class RuntimeImageBuildTests(unittest.TestCase):
    def test_builds_and_smoke_tests_digest_pinned_image_without_push(self):
        runner = Mock(side_effect=[
            subprocess.CompletedProcess([], 0, "build ok"),
            subprocess.CompletedProcess([], 0, "ASTRA_RUNTIME_COMPAT_OK"),
            subprocess.CompletedProcess([], 0, IMAGE_ID + "\\n"),
        ])
        result = build_runtime_image(
            base_image=BASE,
            local_tag="astra-model-runtime:test",
            runner=runner,
        )
        self.assertEqual(result["status"], "build_and_import_smoke_test_passed")
        self.assertEqual(result["image_id"], IMAGE_ID)
        self.assertEqual(result["registry_digest"], "not_published")
        self.assertEqual(result["wan_precision"], "bf16")
        self.assertEqual(runner.call_count, 3)
        build_args = runner.call_args_list[0].args[0]
        smoke_args = runner.call_args_list[1].args[0]
        inspect_args = runner.call_args_list[2].args[0]
        self.assertEqual(inspect_args[-1], "astra-model-runtime:test")
        self.assertIn("{{.Id}}", inspect_args)
        self.assertIn("--no-cache", build_args)
        self.assertIn("ASTRA_WAN_PRECISION=bf16", build_args)
        self.assertIn("--network", smoke_args)
        self.assertIn("none", smoke_args)
        self.assertNotIn("push", build_args)
        smoke_code = smoke_args[smoke_args.index("-c") + 1]
        for symbol in (
            "StableDiffusion3Pipeline", "WanPipeline", "AutoencoderKLWan",
            "UniPCMultistepScheduler", "export_to_video",
            "diffusers.__version__ == '0.33.0'", "ASTRA_RUNTIME_COMPAT_OK",
        ):
            with self.subTest(symbol=symbol):
                self.assertIn(symbol, smoke_code)
        self.assertNotIn("from_pretrained(", smoke_code)

    def test_fp16_is_explicitly_passed_as_a_trusted_image_build_arg(self):
        runner = Mock(side_effect=[
            subprocess.CompletedProcess([], 0, "build ok"),
            subprocess.CompletedProcess([], 0, "ASTRA_RUNTIME_COMPAT_OK"),
            subprocess.CompletedProcess([], 0, IMAGE_ID + "\\n"),
        ])
        result = build_runtime_image(
            base_image=BASE,
            local_tag="astra-model-runtime:fp16-test",
            wan_precision="fp16",
            runner=runner,
        )
        build_args = runner.call_args_list[0].args[0]
        self.assertIn("ASTRA_WAN_PRECISION=fp16", build_args)
        self.assertEqual(result["wan_precision"], "fp16")

    def test_rejects_invalid_or_missing_image_id(self):
        for output in ("", "sha256:abc", "sha256:" + "G" * 64):
            with self.subTest(output=output):
                runner = Mock(side_effect=[
                    subprocess.CompletedProcess([], 0, "build ok"),
                    subprocess.CompletedProcess([], 0, "ASTRA_RUNTIME_COMPAT_OK"),
                    subprocess.CompletedProcess([], 0, output),
                ])
                with self.assertRaises(RuntimeBuildError):
                    build_runtime_image(base_image=BASE, local_tag="astra-model-runtime:test", runner=runner)

    def test_sanitizes_image_id_inspection_failure(self):
        runner = Mock(side_effect=[
            subprocess.CompletedProcess([], 0, "build ok"),
            subprocess.CompletedProcess([], 0, "ASTRA_RUNTIME_COMPAT_OK"),
            OSError("private docker detail"),
        ])
        with self.assertRaisesRegex(RuntimeBuildError, "RUNTIME_IMAGE_ID_INSPECTION_FAILED"):
            build_runtime_image(base_image=BASE, local_tag="astra-model-runtime:test", runner=runner)

    def test_rejects_invalid_precision_before_docker(self):
        runner = Mock()
        for precision in ("fp32", "", None):
            with self.subTest(precision=precision):
                with self.assertRaises(RuntimeBuildError):
                    build_runtime_image(
                        base_image=BASE,
                        local_tag="astra-model-runtime:test",
                        wan_precision=precision,
                        runner=runner,
                    )
        runner.assert_not_called()

    def test_rejects_mutable_or_placeholder_base_image_before_docker(self):
        runner = Mock()
        for image in ("pytorch/pytorch:latest", "pytorch/pytorch@sha256:<digest>", ""):
            with self.subTest(image=image):
                with self.assertRaises(RuntimeBuildError):
                    build_runtime_image(
                        base_image=image,
                        local_tag="astra-model-runtime:test",
                        runner=runner,
                    )
        runner.assert_not_called()

    def test_rejects_invalid_tag(self):
        runner = Mock()
        with self.assertRaises(RuntimeBuildError):
            build_runtime_image(
                base_image=BASE,
                local_tag="latest",
                runner=runner,
            )
        runner.assert_not_called()

    def test_fails_closed_when_import_smoke_output_is_missing(self):
        runner = Mock(side_effect=[
            subprocess.CompletedProcess([], 0, "build ok"),
            subprocess.CompletedProcess([], 0, "unexpected output"),
        ])
        with self.assertRaises(RuntimeBuildError):
            build_runtime_image(
                base_image=BASE,
                local_tag="astra-model-runtime:test",
                runner=runner,
            )

    def test_sanitizes_docker_failure(self):
        runner = Mock(side_effect=OSError("secret host detail"))
        with self.assertRaisesRegex(RuntimeBuildError, "RUNTIME_BUILD_OR_SMOKE_TEST_FAILED"):
            build_runtime_image(
                base_image=BASE,
                local_tag="astra-model-runtime:test",
                runner=runner,
            )


if __name__ == "__main__":
    unittest.main()
