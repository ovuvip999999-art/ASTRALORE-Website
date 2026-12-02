import unittest

from runtime_registry import RuntimeRegistryError, build_adapter_registry

MODEL = {
    "model_id": "astra/test-image",
    "revision": "a" * 40,
    "runtime": "diffusers",
    "license_id": "apache-2.0",
    "license_reviewed_by_owner": True,
    "files": [{"path": "weights.bin", "resolved_path": "/private/models/weights.bin"}],
}


class FakeAdapter:
    def __init__(self, model_id, revision):
        self.model_id = model_id
        self.revision = revision

    def generate(self, job, *, output_dir, cancel_event):
        return output_dir / "result.png"


class RuntimeRegistryTests(unittest.TestCase):
    def test_unreviewed_license_cannot_register_an_adapter(self):
        pending = dict(MODEL)
        pending["license_reviewed_by_owner"] = False
        registry = build_adapter_registry(
            [pending],
            factories={"diffusers": lambda model: FakeAdapter(model["model_id"], model["revision"])},
        )
        self.assertEqual(registry, {})


    def test_exact_pinned_wan_apache_model_does_not_need_owner_attestation(self):
        wan = dict(MODEL)
        wan.update({
            "model_id": "Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
            "revision": "0fad780a534b6463e45facd96134c9f345acfa5b",
            "runtime": "wan-video",
            "license_id": "apache-2.0",
            "license_reviewed_by_owner": False,
        })
        registry = build_adapter_registry(
            [wan],
            factories={"wan-video": lambda model: FakeAdapter(model["model_id"], model["revision"])},
        )
        self.assertEqual(list(registry), [(wan["model_id"], wan["revision"])])

    def test_wan_licence_exception_does_not_apply_to_other_revision_or_model(self):
        for changes in (
            {"revision": "b" * 40},
            {"model_id": "Wan-AI/another-model"},
            {"license_id": "custom-license"},
        ):
            wan = dict(MODEL)
            wan.update({
                "model_id": "Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
                "revision": "0fad780a534b6463e45facd96134c9f345acfa5b",
                "runtime": "wan-video",
                "license_id": "apache-2.0",
                "license_reviewed_by_owner": False,
            })
            wan.update(changes)
            registry = build_adapter_registry(
                [wan],
                factories={"wan-video": lambda model: FakeAdapter(model["model_id"], model["revision"])},
            )
            self.assertEqual(registry, {})

    def test_no_trusted_factory_means_model_is_not_available(self):
        self.assertEqual(build_adapter_registry([MODEL], factories={}), {})

    def test_code_owned_factory_registers_exact_model_revision(self):
        registry = build_adapter_registry(
            [MODEL],
            factories={"diffusers": lambda model: FakeAdapter(model["model_id"], model["revision"])},
        )
        self.assertEqual(list(registry), [(MODEL["model_id"], MODEL["revision"])])

    def test_factory_cannot_substitute_another_model_or_revision(self):
        with self.assertRaises(RuntimeRegistryError):
            build_adapter_registry(
                [MODEL],
                factories={"diffusers": lambda model: FakeAdapter(model["model_id"], "b" * 40)},
            )

    def test_factory_cannot_return_an_object_without_generate(self):
        with self.assertRaises(RuntimeRegistryError):
            build_adapter_registry([MODEL], factories={"diffusers": lambda model: object()})

    def test_manifest_cannot_register_unverified_artifact_paths(self):
        invalid = dict(MODEL)
        invalid["files"] = [{"path": "weights.bin"}]
        with self.assertRaises(RuntimeRegistryError):
            build_adapter_registry([invalid], factories={"diffusers": lambda model: FakeAdapter(MODEL["model_id"], MODEL["revision"])})

    def test_duplicate_model_revision_is_rejected(self):
        with self.assertRaises(RuntimeRegistryError):
            build_adapter_registry([MODEL, MODEL], factories={})


if __name__ == "__main__":
    unittest.main()
