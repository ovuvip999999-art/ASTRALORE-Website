import unittest
from datetime import datetime, timedelta, timezone

from gpu_resources import GPUDeviceObservation, GPUResourceError, ModelExecutionProfile

NOW = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)


class GPUDeviceObservationTests(unittest.TestCase):
    def observation(self, **overrides):
        values = dict(
            host_id="worker-host-01",
            gpu_uuid="GPU-12345678-1234-1234-1234-123456789abc",
            model_name="NVIDIA Test GPU",
            total_vram_mb=24576,
            free_vram_mb=20000,
            observed_at=NOW,
            driver_version="550.90",
        )
        values.update(overrides)
        return GPUDeviceObservation(**values)

    def test_fresh_device_with_enough_free_vram_is_eligible(self):
        device = self.observation()
        self.assertTrue(device.is_fresh(now=NOW))
        self.assertTrue(device.can_fit(18000, now=NOW))

    def test_stale_future_or_low_memory_observation_is_not_eligible(self):
        self.assertFalse(self.observation(observed_at=NOW - timedelta(seconds=31)).is_fresh(now=NOW))
        self.assertFalse(self.observation(observed_at=NOW + timedelta(seconds=1)).is_fresh(now=NOW))
        self.assertFalse(self.observation(free_vram_mb=4000).can_fit(5000, now=NOW))

    def test_rejects_invalid_gpu_identity_memory_and_naive_time(self):
        for values in (
            {"gpu_uuid": "0"},
            {"free_vram_mb": 25000},
            {"total_vram_mb": True},
            {"observed_at": datetime(2026, 11, 28, 12, 0)},
        ):
            with self.subTest(values=values), self.assertRaises(GPUResourceError):
                self.observation(**values)

    def test_rejects_invalid_freshness_bounds(self):
        with self.assertRaises(GPUResourceError):
            self.observation().is_fresh(now=NOW, max_age_seconds=0)


class ModelExecutionProfileTests(unittest.TestCase):
    def base(self, **overrides):
        values = dict(
            model_id="astra-image-test",
            revision="a" * 40,
            runtime_image_digest="registry.example/astra@sha256:" + "b" * 64,
            modality="image",
            minimum_vram_mb=8000,
            safety_headroom_mb=2000,
        )
        values.update(overrides)
        return values

    def test_unbenchmarked_profile_is_never_schedulable(self):
        profile = ModelExecutionProfile(**self.base())
        self.assertIsNone(profile.schedulable_vram_mb)

    def test_measured_profile_adds_safety_headroom(self):
        profile = ModelExecutionProfile(**self.base(
            measured_peak_vram_mb=11000,
            benchmark_sample_count=5,
            benchmark_gpu_model="NVIDIA Test GPU",
            benchmark_driver_version="550.90",
            benchmark_settings_sha256="c" * 64,
            measured_at=NOW,
        ))
        self.assertEqual(profile.schedulable_vram_mb, 13000)

    def test_minimum_threshold_can_exceed_measured_peak_plus_headroom(self):
        profile = ModelExecutionProfile(**self.base(
            minimum_vram_mb=20000,
            measured_peak_vram_mb=11000,
            benchmark_sample_count=3,
            benchmark_gpu_model="NVIDIA Test GPU",
            benchmark_driver_version="550.90",
            benchmark_settings_sha256="c" * 64,
            measured_at=NOW,
        ))
        self.assertEqual(profile.schedulable_vram_mb, 20000)

    def test_rejects_partial_or_insufficient_benchmark_evidence(self):
        for values in (
            {"benchmark_sample_count": 2, "measured_peak_vram_mb": 11000},
            {"benchmark_sample_count": 3, "measured_peak_vram_mb": 11000},
            {"benchmark_sample_count": 3, "measured_peak_vram_mb": 11000,
             "benchmark_gpu_model": "GPU", "benchmark_driver_version": "550",
             "benchmark_settings_sha256": "bad", "measured_at": NOW},
        ):
            with self.subTest(values=values), self.assertRaises(GPUResourceError):
                ModelExecutionProfile(**self.base(**values))

    def test_rejects_mutable_revision_and_runtime_tag(self):
        with self.assertRaises(GPUResourceError):
            ModelExecutionProfile(**self.base(revision="main"))
        with self.assertRaises(GPUResourceError):
            ModelExecutionProfile(**self.base(runtime_image_digest="registry.example/astra:latest"))


if __name__ == "__main__":
    unittest.main()
