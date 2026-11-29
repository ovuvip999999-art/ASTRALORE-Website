"""Fast CPU tests for the manual notebook runner's early safety gates."""
import tempfile
import unittest
from pathlib import Path
from notebook_image_experiment import NotebookExperimentError, run_experiment

class NotebookExperimentGateTests(unittest.TestCase):
    def test_requires_explicit_owner_review_before_reading_model_files(self):
        with self.assertRaisesRegex(NotebookExperimentError, "Adult project owner"):
            run_experiment(
                manifest_path=Path("missing-manifest.json"),
                model_root=Path("missing-model"),
                output_root=Path("output"),
                prompt="A calm cosmic observatory",
                owner_license_reviewed=False,
            )

    def test_rejects_empty_prompt_before_loading_dependencies(self):
        with self.assertRaisesRegex(NotebookExperimentError, "Prompt"):
            run_experiment(
                manifest_path=Path("missing-manifest.json"),
                model_root=Path("missing-model"),
                output_root=Path("output"),
                prompt=" ",
                owner_license_reviewed=True,
            )

if __name__ == "__main__":
    unittest.main()
