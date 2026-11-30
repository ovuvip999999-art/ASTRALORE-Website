import unittest
from unittest.mock import Mock

from colab_worker_preflight import assess_colab_worker


class ColabWorkerPreflightTests(unittest.TestCase):
    def test_non_colab_runtime_is_blocked_without_starting_worker(self):
        builder = Mock()
        report = assess_colab_worker({}, which=lambda _name: "/usr/bin/fake", worker_builder=builder)
        self.assertEqual(report["runtime"], "not_colab")
        self.assertEqual(report["local_worker_preflight"], "blocked")
        self.assertIn("COLAB_RUNTIME_NOT_DETECTED", report["blockers"])
        self.assertFalse(report["generation_enabled"])
        self.assertFalse(report["jobs_claimed"])
        builder.assert_not_called()

    def test_colab_without_docker_is_blocked_before_worker_startup(self):
        builder = Mock()
        env = {"COLAB_RELEASE_TAG": "release"}
        report = assess_colab_worker(
            env,
            which=lambda name: "/usr/bin/nvidia-smi" if name == "nvidia-smi" else None,
            worker_builder=builder,
        )
        self.assertEqual(report["runtime"], "colab")
        self.assertIn("DOCKER_CLI_UNAVAILABLE", report["blockers"])
        self.assertEqual(report["remote_registration"], "not_verified")
        builder.assert_not_called()

    def test_colab_without_nvidia_tooling_is_blocked(self):
        builder = Mock()
        env = {"COLAB_GPU": "1"}
        report = assess_colab_worker(env, which=lambda _name: None, worker_builder=builder)
        self.assertIn("NVIDIA_GPU_TOOLING_UNAVAILABLE", report["blockers"])
        self.assertIn("DOCKER_CLI_UNAVAILABLE", report["blockers"])
        builder.assert_not_called()

    def test_local_worker_composition_pass_does_not_claim_or_enable_generation(self):
        builder = Mock(return_value=object())
        env = {"COLAB_BACKEND_VERSION": "test"}
        report = assess_colab_worker(
            env,
            which=lambda _name: "/usr/bin/fake",
            worker_builder=builder,
        )
        self.assertEqual(report["local_worker_preflight"], "passed")
        self.assertEqual(report["remote_registration"], "not_verified")
        self.assertFalse(report["generation_enabled"])
        self.assertFalse(report["jobs_claimed"])
        self.assertIn("heartbeat", report["next_required_check"])
        builder.assert_called_once_with(env)

    def test_worker_composition_failure_is_sanitized_and_fail_closed(self):
        builder = Mock(side_effect=RuntimeError("private credentials leaked"))
        env = {"COLAB_RELEASE_TAG": "release"}
        report = assess_colab_worker(
            env,
            which=lambda _name: "/usr/bin/fake",
            worker_builder=builder,
        )
        self.assertEqual(report["local_worker_preflight"], "blocked")
        self.assertEqual(report["blockers"], ["PRODUCTION_WORKER_PREFLIGHT_FAILED"])
        self.assertNotIn("private credentials leaked", str(report))
        self.assertFalse(report["generation_enabled"])
        self.assertFalse(report["jobs_claimed"])


if __name__ == "__main__":
    unittest.main()
