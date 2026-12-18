import hashlib
import json
import tempfile
import struct
import unittest
from unittest.mock import patch
from pathlib import Path

from runtime_manifest import verify_model_artifacts
from model_readiness import (
    ModelReadinessError,
    inspect_manifest,
    inspect_model_package,
    SD35_ID,
    WAN_ID,
    PROFILES,
)


def write_json(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def write_safetensors(path: Path, *, tensor_name="fixture", dtype="F32", shape=None, payload=bytes(4)):
    shape = [1] if shape is None else shape
    header = json.dumps({
        tensor_name: {"dtype": dtype, "shape": shape, "data_offsets": [0, len(payload)]}
    }, separators=(",", ":")).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack("<Q", len(header)) + header + payload)


class ModelReadinessTests(unittest.TestCase):
    def _manifest_model_from_package(self, root: Path, model_id: str):
        profile = PROFILES[model_id]
        is_image = model_id == SD35_ID
        files = []
        for path in sorted(p for p in root.rglob("*") if p.is_file()):
            files.append({
                "path": path.relative_to(root).as_posix(),
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                "size_bytes": path.stat().st_size,
                "resolved_path": str(path.resolve()),
            })
        return {
            "model_id": model_id,
            "revision": profile["pinned_revision"],
            "modality": "image" if is_image else "video",
            "files": files,
            "min_vram_mb": 16000,
            "max_width": 1024 if is_image else 832,
            "max_height": 1024 if is_image else 480,
            "max_pixels": 1_000_000 if is_image else 399360,
            "runtime": "diffusers" if is_image else "wan-video",
            "license_reviewed_by_owner": True,
        }

    def build_package(self, root: Path, model_id: str, *, reviewed=False):
        is_image = model_id == SD35_ID
        pipeline = "StableDiffusion3Pipeline" if is_image else "WanPipeline"
        profile = PROFILES[model_id]
        components = (
            {
                "scheduler": ("scheduler_config.json",),
                "text_encoder": ("config.json",),
                "text_encoder_2": ("config.json",),
                "text_encoder_3": ("config.json",),
                "tokenizer": ("tokenizer_config.json",),
                "tokenizer_2": ("tokenizer_config.json",),
                "tokenizer_3": ("tokenizer_config.json",),
                "transformer": ("config.json",),
                "vae": ("config.json",),
            } if is_image else {
                "scheduler": ("scheduler_config.json",),
                "text_encoder": ("config.json",),
                "tokenizer": ("tokenizer_config.json",),
                "transformer": ("config.json",),
                "vae": ("config.json",),
            }
        )
        model_index = {
            "_class_name": pipeline,
            "_diffusers_version": "0.30.3.dev0" if is_image else "0.33.0.dev0",
            **profile["model_index_components"],
        }
        write_json(root / "model_index.json", model_index)
        files = []
        for component, names in components.items():
            for name in names:
                path = root / component / name
                if name.endswith(".json"):
                    write_json(path, {"fixture": True})
                else:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    write_safetensors(path, tensor_name="fixture_" + component)
        weight_components = ("text_encoder", "text_encoder_2", "text_encoder_3", "transformer", "vae") if is_image else ("text_encoder", "transformer", "vae")
        for component in weight_components:
            write_safetensors(root / component / "model-00001-of-00001.safetensors", tensor_name="weight_" + component)
        for path in sorted(p for p in root.rglob("*") if p.is_file()):
            relative = path.relative_to(root).as_posix()
            files.append({
                "path": relative,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                "size_bytes": path.stat().st_size,
            })
        model = {
            "model_id": model_id,
            "revision": profile["pinned_revision"],
            "modality": "image" if is_image else "video",
            "files": files,
            "min_vram_mb": 16000,
            "max_width": 1024 if is_image else 832,
            "max_height": 1024 if is_image else 480,
            "max_pixels": 1_000_000 if is_image else 399360,
            "runtime": "diffusers" if is_image else "wan-video",
            "allow_remote_code": False,
            "license_id": "stabilityai-community-license" if is_image else "apache-2.0",
            "license_reviewed_by_owner": reviewed,
        }
        return verify_model_artifacts([model], model_root=root)[0]

    def test_sd35_structure_valid_but_unreviewed_license_is_not_inference_eligible(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, SD35_ID, reviewed=False)
            report = inspect_model_package(model, model_root=root)
        self.assertTrue(report["structure_valid"])
        self.assertFalse(report["inference_eligible"])
        self.assertFalse(report["inference_performed"])
        self.assertEqual(len(report["checked_components"]), 9)

    def test_wan_structure_valid_only_after_explicit_license_review(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            report = inspect_model_package(model, model_root=root)
        self.assertTrue(report["structure_valid"])
        self.assertTrue(report["inference_eligible"])
        self.assertFalse(report["inference_performed"])

    def test_rejects_missing_component_metadata(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            (root / "vae" / "config.json").unlink()
            with self.assertRaises(ModelReadinessError):
                inspect_model_package(model, model_root=root)

    def test_accepts_sharded_safetensors_and_requires_every_shard_in_manifest(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            transformer = root / "transformer"
            write_safetensors(transformer / "model-00002-of-00002.safetensors", tensor_name="second_shard")
            # The new shard is deliberately absent from the manifest.
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_WEIGHT_FILE_NOT_IN_MANIFEST"):
                inspect_model_package(model, model_root=root)

    def test_rejects_aggregate_safetensors_header_budget_exhaustion(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            with patch("model_readiness.MAX_TOTAL_SAFETENSORS_HEADER_BYTES", 1):
                with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_AGGREGATE_HEADER_LIMIT"):
                    inspect_model_package(model, model_root=root)

    def test_rejects_aggregate_safetensors_tensor_count_exhaustion(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            with patch("model_readiness.MAX_TOTAL_SAFETENSORS_TENSORS", 1):
                with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_AGGREGATE_TENSOR_LIMIT"):
                    inspect_model_package(model, model_root=root)

    def test_rejects_shard_index_entry_limit(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.build_package(root, WAN_ID, reviewed=True)
            shard = root / "transformer" / "model-00001-of-00001.safetensors"
            from model_readiness import _read_safetensors_header
            tensor_names = list(_read_safetensors_header(shard))
            write_json(root / "transformer" / "diffusion_pytorch_model.safetensors.index.json", {
                "weight_map": {name: shard.name for name in tensor_names},
            })
            model = self._manifest_model_from_package(root, WAN_ID)
            with patch("model_readiness.MAX_SAFETENSORS_INDEX_ENTRIES", 0):
                with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_INDEX_ENTRY_LIMIT"):
                    inspect_model_package(model, model_root=root)

    def test_accepts_consistent_safetensors_shard_index(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.build_package(root, WAN_ID, reviewed=True)
            shard = root / "transformer" / "model-00001-of-00001.safetensors"
            from model_readiness import _read_safetensors_header
            tensor_names = list(_read_safetensors_header(shard))
            write_json(root / "transformer" / "diffusion_pytorch_model.safetensors.index.json", {
                "metadata": {"total_size": "4"},
                "weight_map": {name: shard.name for name in tensor_names},
            })
            model = self._manifest_model_from_package(root, WAN_ID)
            report = inspect_model_package(model, model_root=root)
            self.assertTrue(report["structure_valid"])

    def test_rejects_safetensors_shard_index_tensor_mismatch(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.build_package(root, WAN_ID, reviewed=True)
            shard = root / "transformer" / "model-00001-of-00001.safetensors"
            write_json(root / "transformer" / "diffusion_pytorch_model.safetensors.index.json", {
                "weight_map": {"not_in_shard": shard.name},
            })
            model = self._manifest_model_from_package(root, WAN_ID)
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_WEIGHT_MAP_MISMATCH"):
                inspect_model_package(model, model_root=root)

    def test_rejects_symlinked_model_metadata_file(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            target = root / "target.json"
            write_json(target, {"safe": True})
            link = root / "model_index.json"
            link.symlink_to(target)
            from model_readiness import _read_json_object
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_METADATA_FILE_UNSAFE"):
                _read_json_object(link)

    def test_rejects_symlinked_safetensors_file(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            target = root / "target.safetensors"
            write_safetensors(target)
            link = root / "linked.safetensors"
            link.symlink_to(target)
            from model_readiness import _read_safetensors_header
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_WEIGHT_FILE_UNSAFE"):
                _read_safetensors_header(link)

    def test_rejects_duplicate_keys_in_model_metadata(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "model_index.json"
            path.write_text('{"_class_name":"WanPipeline","_class_name":"Other"}', encoding="utf-8")
            from model_readiness import _read_json_object
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_METADATA_FILE_INVALID"):
                _read_json_object(path)

    def test_rejects_truncated_safetensors_header(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.build_package(root, WAN_ID, reviewed=True)
            shard = root / "transformer" / "model-00001-of-00001.safetensors"
            shard.write_bytes(struct.pack("<Q", 500) + b"{}" + bytes(20))
            model = self._manifest_model_from_package(root, WAN_ID)
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_HEADER_TRUNCATED"):
                inspect_model_package(model, model_root=root)

    def test_rejects_safetensors_tensor_payload_size_mismatch(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "bad.safetensors"
            write_safetensors(path, shape=[2], payload=bytes(4))
            from model_readiness import _read_safetensors_header
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_TENSOR_SIZE_MISMATCH"):
                _read_safetensors_header(path)

    def test_rejects_safetensors_duplicate_json_keys(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "duplicate.safetensors"
            header = b'{"x":{"dtype":"F32","shape":[1],"data_offsets":[0,4]},"x":{"dtype":"F32","shape":[1],"data_offsets":[0,4]}}'
            path.write_bytes(struct.pack("<Q", len(header)) + header + bytes(4))
            from model_readiness import _read_safetensors_header
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_HEADER_JSON_INVALID"):
                _read_safetensors_header(path)

    def test_rejects_safetensors_data_gap(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "gap.safetensors"
            header = json.dumps({
                "x": {"dtype": "F32", "shape": [1], "data_offsets": [1, 5]}
            }, separators=(",", ":")).encode("utf-8")
            path.write_bytes(struct.pack("<Q", len(header)) + header + bytes(5))
            from model_readiness import _read_safetensors_header
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_SAFETENSORS_DATA_GAP_OR_OVERLAP"):
                _read_safetensors_header(path)

    def test_rejects_model_index_with_wrong_diffusers_metadata_version(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            index = json.loads((root / "model_index.json").read_text(encoding="utf-8"))
            index["_diffusers_version"] = "0.32.2"
            write_json(root / "model_index.json", index)
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_DIFFUSERS_METADATA_VERSION_MISMATCH"):
                inspect_model_package(model, model_root=root)

    def test_rejects_model_index_fingerprint_drift(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            index = json.loads((root / "model_index.json").read_text(encoding="utf-8"))
            index["scheduler"] = ["diffusers", "EulerDiscreteScheduler"]
            write_json(root / "model_index.json", index)
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_COMPONENT_CLASS_MISMATCH"):
                inspect_model_package(model, model_root=root)

    def test_rejects_model_revision_outside_pinned_upstream_commit(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            model["revision"] = "b" * 40
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_REVISION_NOT_PINNED"):
                inspect_model_package(model, model_root=root)

    def test_rejects_wrong_pipeline_class(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            write_json(root / "model_index.json", {"_class_name": "WrongPipeline"})
            with self.assertRaises(ModelReadinessError):
                inspect_model_package(model, model_root=root)

    def test_rejects_wrong_component_class_even_when_pipeline_class_matches(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            index = json.loads((root / "model_index.json").read_text(encoding="utf-8"))
            index["vae"] = ["diffusers", "AutoencoderKL"]
            write_json(root / "model_index.json", index)
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_COMPONENT_CLASS_MISMATCH"):
                inspect_model_package(model, model_root=root)

    def test_rejects_missing_model_index_component_declaration(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, SD35_ID, reviewed=True)
            index = json.loads((root / "model_index.json").read_text(encoding="utf-8"))
            del index["text_encoder_3"]
            write_json(root / "model_index.json", index)
            with self.assertRaisesRegex(ModelReadinessError, "MODEL_COMPONENT_CLASS_MISMATCH"):
                inspect_model_package(model, model_root=root)

    def test_inspect_manifest_verifies_checksums_before_package_inspection(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model = self.build_package(root, WAN_ID, reviewed=True)
            manifest_model_keys = (
                "model_id", "revision", "modality", "min_vram_mb",
                "max_width", "max_height", "max_pixels", "runtime",
                "allow_remote_code", "license_id", "license_reviewed_by_owner",
            )
            raw_model = {
                **{key: model[key] for key in manifest_model_keys},
                "files": [
                    {key: item[key] for key in ("path", "sha256", "size_bytes")}
                    for item in model["files"]
                ],
            }
            raw = json.dumps({"models": [raw_model]})
            reports = inspect_manifest(raw, model_root=root)
        self.assertEqual(len(reports), 1)
        self.assertTrue(reports[0]["structure_valid"])
        self.assertFalse(reports[0]["inference_performed"])


if __name__ == "__main__":
    unittest.main()
