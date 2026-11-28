import tempfile
import unittest
from pathlib import Path

from safety_gate import SafetyDecision, SafetyGate, SafetyGateError


class FakeModerationProvider:
    def __init__(self, prompt=None, output=None, error=False):
        self.prompt = prompt or SafetyDecision("allow", "benign", 0.99)
        self.output = output or SafetyDecision("allow", "none", 0.98)
        self.error = error
        self.calls = []

    def moderate_prompt(self, prompt, modality):
        self.calls.append(("prompt", prompt, modality))
        if self.error:
            raise RuntimeError("private provider detail")
        return self.prompt

    def moderate_output(self, media_path, modality):
        self.calls.append(("output", Path(media_path), modality))
        if self.error:
            raise RuntimeError("private provider detail")
        return self.output


class SafetyGateTests(unittest.TestCase):
    def test_benign_prompt_and_output_are_allowed(self):
        provider = FakeModerationProvider()
        gate = SafetyGate(provider)
        gate.check_prompt("A blue planet above the horizon", "image")
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "media.bin"
            output.write_bytes(b"test")
            gate.check_output(output, "image")
        self.assertEqual([call[0] for call in provider.calls], ["prompt", "output"])

    def test_block_review_or_low_confidence_decisions_fail_closed(self):
        for decision in (
            SafetyDecision("block", "policy", 0.99),
            SafetyDecision("review", "policy", 0.99),
            SafetyDecision("allow", "unknown", 0.99),
            SafetyDecision("allow", "benign", 0.50),
        ):
            gate = SafetyGate(FakeModerationProvider(prompt=decision))
            with self.subTest(decision=decision), self.assertRaises(SafetyGateError):
                gate.check_prompt("A neutral landscape", "image")

    def test_moderation_provider_errors_are_sanitized_and_retryable(self):
        gate = SafetyGate(FakeModerationProvider(error=True))
        with self.assertRaises(SafetyGateError) as raised:
            gate.check_prompt("A neutral landscape", "image")
        self.assertEqual(raised.exception.error_code, "MODERATION_UNAVAILABLE")
        self.assertTrue(raised.exception.retryable)
        self.assertNotIn("private provider detail", str(raised.exception))

    def test_invalid_prompt_modality_and_missing_output_are_rejected(self):
        gate = SafetyGate(FakeModerationProvider())
        for prompt in ("", "   ", "x" * 4001):
            with self.subTest(prompt_length=len(prompt)), self.assertRaises(SafetyGateError):
                gate.check_prompt(prompt, "image")
        with self.assertRaises(SafetyGateError):
            gate.check_prompt("A neutral landscape", "audio")
        with tempfile.TemporaryDirectory() as root:
            missing = Path(root) / "missing.png"
            with self.assertRaises(SafetyGateError):
                gate.check_output(missing, "image")


    def test_output_block_review_low_confidence_and_provider_errors_fail_closed(self):
        for decision in (
            SafetyDecision("block", "policy", 0.99),
            SafetyDecision("review", "policy", 0.99),
            SafetyDecision("allow", "unknown", 0.99),
            SafetyDecision("allow", "benign", 0.50),
        ):
            with tempfile.TemporaryDirectory() as root:
                output = Path(root) / "result.bin"
                output.write_bytes(b"generated")
                gate = SafetyGate(FakeModerationProvider(output=decision))
                with self.subTest(decision=decision), self.assertRaises(SafetyGateError):
                    gate.check_output(output, "video")

        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "result.bin"
            output.write_bytes(b"generated")
            gate = SafetyGate(FakeModerationProvider(error=True))
            with self.assertRaises(SafetyGateError) as raised:
                gate.check_output(output, "video")
            self.assertEqual(raised.exception.error_code, "MODERATION_UNAVAILABLE")
            self.assertTrue(raised.exception.retryable)

    def test_video_output_requires_explicit_non_truncated_result(self):
        for truncated in (None, True):
            with tempfile.TemporaryDirectory() as root:
                output = Path(root) / "clip.mp4"
                output.write_bytes(b"video")
                decision = SafetyDecision("allow", "benign", 0.99, truncated=truncated)
                gate = SafetyGate(FakeModerationProvider(output=decision))
                with self.subTest(truncated=truncated), self.assertRaises(SafetyGateError):
                    gate.check_output(output, "video")
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "clip.mp4"
            output.write_bytes(b"video")
            gate = SafetyGate(FakeModerationProvider(output=SafetyDecision("allow", "benign", 0.99, truncated=False)))
            gate.check_output(output, "video")

    def test_non_finite_and_out_of_range_confidence_never_pass(self):
        for confidence in (float("nan"), float("inf"), float("-inf"), -0.01, 1.01):
            gate = SafetyGate(FakeModerationProvider(
                prompt=SafetyDecision("allow", "benign", confidence)
            ))
            with self.subTest(confidence=confidence), self.assertRaises(SafetyGateError):
                gate.check_prompt("A neutral landscape", "image")

    def test_output_symlink_and_invalid_modality_are_rejected(self):
        gate = SafetyGate(FakeModerationProvider())
        with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as other:
            target = Path(other) / "media.bin"
            target.write_bytes(b"media")
            link = Path(root) / "media.bin"
            try:
                link.symlink_to(target)
            except (OSError, NotImplementedError):
                self.skipTest("Symlinks unavailable on this test host.")
            with self.assertRaises(SafetyGateError):
                gate.check_output(link, "image")
            with self.assertRaises(SafetyGateError):
                gate.check_output(target, "audio")

    def test_missing_provider_and_invalid_confidence_threshold_are_rejected(self):
        with self.assertRaises(ValueError):
            SafetyGate(None)
        with self.assertRaises(ValueError):
            SafetyGate(object())
        with self.assertRaises(ValueError):
            SafetyGate(FakeModerationProvider(), minimum_confidence=0.2)


if __name__ == "__main__":
    unittest.main()
