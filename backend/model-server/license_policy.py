"""Narrow, code-owned model licence gate exceptions.

The Wan2.1 Diffusers model card identifies this exact pinned model revision as
Apache-2.0. Apache-2.0 itself does not require a separate adult signature or
gated click-through acceptance. This exception removes ASTRA's redundant
owner-attestation flag for this one exact model revision only.

This is not legal advice or a blanket approval to acquire/use the model. It
does not waive source-platform age/terms, third-party component licences,
attribution/NOTICE obligations, safety policy, or infrastructure approval.
All other models still require an explicit owner attestation.
"""
from __future__ import annotations

WAN_APACHE2_MODEL = (
    "Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
    "0fad780a534b6463e45facd96134c9f345acfa5b",
    "apache-2.0",
)


def model_license_gate_satisfied(model: object) -> bool:
    """Return whether ASTRA's model-specific licence gate is satisfied."""
    if not isinstance(model, dict):
        return False
    if model.get("license_reviewed_by_owner") is True:
        return True
    license_id = model.get("license_id")
    identity = (
        model.get("model_id"),
        model.get("revision"),
        license_id.strip().lower() if isinstance(license_id, str) else None,
    )
    return identity == WAN_APACHE2_MODEL
