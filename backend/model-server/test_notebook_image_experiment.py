"""Fast CPU tests for the manual notebook runner's early safety gates."""
import tempfile
import unittest
from pathlib import Path
from notebook_image_experiment import (
    EXPERIMENT_PROMPT,
    NotebookExperimentError,
    run_experiment,
)

class NotebookExperimentGateTests(unittest.TestCase):
    def test_requires_explicit_owner_review_before_reading_model_files(self):
        with self.assertRaisesRegex(NotebookExperimentError, "Adult project owner"):
            run_experiment(
                manifest_path=Path("missing-manifest.json"),
                model_root=Path("missing-model"),
                output_root=Path("output"),
                owner_license_reviewed=False,
            )

    def test_uses_only_the_fixed_benign_experiment_prompt(self):
        self.assertIn("distant blue planet", EXPERIMENT_PROMPT)
        self.assertIn("no people, no text", EXPERIMENT_PROMPT)
        self.assertEqual(len(EXPERIMENT_PROMPT), len(EXPERIMENT_PROMPT.strip()))

    def test_runner_does_not_accept_arbitrary_prompt_arguments(self):
        with self.assertRaises(TypeError):
            run_experiment(
                manifest_path=Path("missing-manifest.json"),
                model_root=Path("missing-model"),
                output_root=Path("output"),
                owner_license_reviewed=True,
                prompt="unmoderated user content",
            )

if __name__ == "__main__":
    unittest.main()
