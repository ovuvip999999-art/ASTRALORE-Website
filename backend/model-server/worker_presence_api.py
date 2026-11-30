"""Short-lived, fail-closed enrollment and heartbeat API for ephemeral ASTRA workers.

Enrollment codes are one-time, host/GPU-bound secrets. Session tokens are only
returned once and are stored as SHA-256 hashes. Presence never enables a GPU or
authorizes job claims.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictStr

from queue_api import create_store
from queue_store import QueueStoreError

router = APIRouter()


class EnrollRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enrollment_code: StrictStr = Field(min_length=32, max_length=128)
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")
    runtime_label: StrictStr = Field(min_length=1, max_length=64)


class HeartbeatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_nonce: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")


def _enabled() -> None:
    if os.environ.get("ASTRA_WORKER_PRESENCE_API_ENABLED", "").strip().lower() != "true":
        raise HTTPException(status_code=503, detail="ASTRA worker presence API is disabled.")


def _store():
    try:
        return create_store()
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA private worker storage is unavailable.") from None


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _session_token(value: str | None) -> str:
    if not value or len(value) < 40 or len(value) > 256:
        raise HTTPException(status_code=401, detail="Unauthorized.")
    return value


def _server_auth(value: str | None) -> None:
    expected = os.environ.get("ASTRA_MODEL_SERVER_TOKEN", "")
    if len(expected) < 32:
        raise HTTPException(status_code=503, detail="ASTRA presence status authentication is not configured.")
    if not value or not hmac.compare_digest(value, expected):
        raise HTTPException(status_code=401, detail="Unauthorized.")


@router.post("/internal/v1/worker/presence/enroll", status_code=201)
def enroll_worker(body: EnrollRequest):
    _enabled()
    # No arbitrary host ID is accepted from the notebook. The one-time code
    # carries the host and exact GPU identity assigned by the server.
    session_token = secrets.token_urlsafe(48)
    session_nonce = str(uuid4())
    try:
        rows = _store()._call("POST", "/rest/v1/rpc/astra_enroll_ephemeral_worker", body={
            "p_enrollment_code_hash": _sha256(body.enrollment_code),
            "p_session_token_hash": _sha256(session_token),
            "p_session_nonce": session_nonce,
            "p_gpu_uuid": body.gpu_uuid,
            "p_runtime_label": body.runtime_label.strip(),
        })
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not complete worker enrollment.") from None
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        raise HTTPException(status_code=403, detail="Enrollment code is invalid, expired, used, or bound to another GPU.")
    row = rows[0]
    return {
        "session_token": session_token,
        "session_nonce": session_nonce,
        "host_id": row["host_id"],
        "gpu_uuid": row["gpu_uuid"],
        "expires_at": row["expires_at"],
        "heartbeat_interval_seconds": 20,
        "presence_only": True,
        "can_claim_jobs": False,
    }


@router.post("/internal/v1/worker/presence/heartbeat")
def worker_presence_heartbeat(
    body: HeartbeatRequest,
    authorization: str | None = Header(default=None),
):
    _enabled()
    token = _session_token(authorization[7:].strip() if authorization and authorization.startswith("Bearer ") else None)
    try:
        rows = _store()._call("POST", "/rest/v1/rpc/astra_worker_presence_heartbeat", body={
            "p_session_token_hash": _sha256(token),
            "p_session_nonce": body.session_nonce,
        })
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not record the worker heartbeat.") from None
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        raise HTTPException(status_code=401, detail="Worker session expired or was revoked.")
    return {
        "status": "online",
        "server_time": datetime.now(timezone.utc).isoformat(),
        "online_until": rows[0]["online_until"],
        "can_claim_jobs": False,
    }


@router.get("/internal/v1/worker/presence/{host_id}")
def get_worker_presence(
    host_id: str,
    x_astra_server_token: str | None = Header(default=None),
):
    _enabled()
    _server_auth(x_astra_server_token)
    if not 1 <= len(host_id) <= 128:
        raise HTTPException(status_code=422, detail="Invalid worker host identifier.")
    try:
        rows = _store()._call("POST", "/rest/v1/rpc/astra_get_ephemeral_worker_presence", body={
            "p_host_id": host_id,
        })
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not read worker presence.") from None
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        raise HTTPException(status_code=503, detail="ASTRA returned an invalid worker presence response.")
    row = rows[0]
    return {
        "host_id": host_id,
        "status": "online" if row["is_online"] else "offline",
        "last_heartbeat_at": row["last_heartbeat_at"],
        "can_claim_jobs": False,
    }
