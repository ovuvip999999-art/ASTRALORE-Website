"""Private, disabled-by-default worker control API for ASTRA's durable queue."""
from __future__ import annotations

import hmac
import os
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr

from queue_api import create_store
from queue_store import QueueStoreError

router = APIRouter()


class ClaimRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    worker_id: StrictStr = Field(min_length=1, max_length=100)
    host_id: StrictStr = Field(min_length=1, max_length=128)
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")
    lease_seconds: StrictInt = Field(default=120, ge=30, le=600)


class LaunchIntentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    lease_token: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    reservation_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    worker_id: StrictStr = Field(min_length=1, max_length=100)
    host_id: StrictStr = Field(min_length=1, max_length=128)
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")


class LaunchAbortRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    lease_token: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    reservation_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    launch_intent_nonce: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    host_id: StrictStr = Field(min_length=1, max_length=128)
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")


class LaunchTransitionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    lease_token: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    reservation_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    launch_intent_nonce: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    container_id: StrictStr = Field(min_length=12, max_length=64, pattern=r"^[a-f0-9]{12,64}$")
    host_id: StrictStr = Field(min_length=1, max_length=128)
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")


class GpuLaunchRevokeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reservation_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    launch_intent_nonce: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")


class GpuObservationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")
    model_name: StrictStr = Field(min_length=1, max_length=128)
    total_vram_mb: StrictInt = Field(ge=1024, le=1048576)
    free_vram_mb: StrictInt = Field(ge=0, le=1048576)
    driver_version: StrictStr = Field(min_length=1, max_length=64)
    observed_at: StrictStr = Field(min_length=20, max_length=40)

class GpuReconcileRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reservation_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    gpu_uuid: StrictStr = Field(min_length=20, max_length=84, pattern=r"^GPU-[A-Fa-f0-9-]{16,80}$")

class LeaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    lease_token: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    lease_seconds: StrictInt = Field(default=120, ge=30, le=600)


class CompleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    lease_token: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    output_asset: dict


class FailRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    lease_token: StrictStr = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    error_code: StrictStr = Field(min_length=2, max_length=64, pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    retryable: StrictBool = False


def _gpu_agent_host(value: str | None) -> str:
    if os.environ.get("ASTRA_GPU_AGENT_API_ENABLED", "").strip().lower() != "true":
        raise HTTPException(status_code=503, detail="ASTRA GPU agent API is disabled.")
    expected = os.environ.get("ASTRA_GPU_AGENT_TOKEN", "")
    host_id = os.environ.get("ASTRA_GPU_AGENT_HOST_ID", "").strip()
    if len(expected) < 32 or not 1 <= len(host_id) <= 128:
        raise HTTPException(status_code=503, detail="ASTRA GPU agent identity is not configured.")
    if not value or not hmac.compare_digest(value, expected):
        raise HTTPException(status_code=401, detail="Unauthorized.")
    return host_id

def _worker_auth(value: str | None) -> str | dict[str, str]:
    if os.environ.get("ASTRA_WORKER_API_ENABLED", "").strip().lower() != "true":
        raise HTTPException(status_code=503, detail="ASTRA private worker API is disabled.")
    internal = os.environ.get("ASTRA_INTERNAL_WORKER_TOKEN", "")
    public = os.environ.get("ASTRA_PUBLIC_WORKER_TOKEN", "")
    static_configured = (
        len(internal) >= 32 and len(public) >= 32
        and not hmac.compare_digest(internal, public)
    )
    if value and static_configured and hmac.compare_digest(value, internal):
        return "internal"
    if value and static_configured and hmac.compare_digest(value, public):
        return "public"

    # Ephemeral sessions are a separate, opt-in auth path. Every API request
    # revalidates token hash, heartbeat freshness, expiry, revocation and GPU
    # approval in Postgres. Presence alone never bypasses the queue's GPU claim.
    if os.environ.get("ASTRA_EPHEMERAL_WORKER_AUTH_ENABLED", "").strip().lower() != "true":
        if not static_configured:
            raise HTTPException(status_code=503, detail="ASTRA worker identities are not configured separately.")
        raise HTTPException(status_code=401, detail="Unauthorized.")
    if not value or len(value) < 40 or len(value) > 256:
        raise HTTPException(status_code=401, detail="Unauthorized.")
    import hashlib
    try:
        rows = _store()._call(
            "POST",
            "/rest/v1/rpc/astra_authenticate_ephemeral_worker",
            body={"p_session_token_hash": hashlib.sha256(value.encode("utf-8")).hexdigest()},
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not validate the ephemeral worker session.") from None
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        raise HTTPException(status_code=401, detail="Unauthorized.")
    row = rows[0]
    if row.get("request_origin") not in {"internal", "public"}:
        raise HTTPException(status_code=401, detail="Unauthorized.")
    host_id, gpu_uuid = row.get("host_id"), row.get("gpu_uuid")
    if not isinstance(host_id, str) or not 1 <= len(host_id) <= 128:
        raise HTTPException(status_code=401, detail="Unauthorized.")
    if not isinstance(gpu_uuid, str) or not __import__("re").fullmatch(r"GPU-[A-Fa-f0-9-]{16,80}", gpu_uuid):
        raise HTTPException(status_code=401, detail="Unauthorized.")
    return {"request_origin": row["request_origin"], "host_id": host_id, "gpu_uuid": gpu_uuid}


def _worker_origin(identity: str | dict[str, str]) -> str:
    return identity["request_origin"] if isinstance(identity, dict) else identity


def _worker_gpu_identity(
    request_origin: str | dict[str, str], host_id: str, gpu_uuid: str,
) -> tuple[str, str]:
    if isinstance(request_origin, dict):
        expected_host = request_origin["host_id"]
        expected_uuid = request_origin["gpu_uuid"]
    else:
        prefix = "ASTRA_INTERNAL" if request_origin == "internal" else "ASTRA_PUBLIC"
        expected_host = os.environ.get(prefix + "_GPU_HOST_ID", "").strip()
        expected_uuid = os.environ.get(prefix + "_GPU_UUID", "").strip()
        if not expected_host or not expected_uuid:
            raise HTTPException(status_code=503, detail="ASTRA worker GPU identity is not configured.")
    if not hmac.compare_digest(host_id, expected_host) or not hmac.compare_digest(gpu_uuid, expected_uuid):
        raise HTTPException(status_code=403, detail="Worker is not authorized for this GPU identity.")
    return expected_host, expected_uuid

def _store():
    try:
        return create_store()
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA private queue storage is not configured.") from None


def _job_id(value: str) -> str:
    from uuid import UUID
    try:
        parsed = UUID(value)
    except (TypeError, ValueError, AttributeError):
        raise HTTPException(status_code=422, detail="Invalid generation job identifier.") from None
    if str(parsed) != value.lower():
        raise HTTPException(status_code=422, detail="Invalid generation job identifier.")
    return str(parsed)


def _lease_token(value: str) -> str:
    from uuid import UUID
    try:
        parsed = UUID(value)
    except (TypeError, ValueError, AttributeError):
        raise HTTPException(status_code=422, detail="Invalid worker lease token.") from None
    if str(parsed) != value.lower():
        raise HTTPException(status_code=422, detail="Invalid worker lease token.")
    return str(parsed)


@router.get("/internal/v1/gpu/reconcile/launch-intents/pending")
def list_gpu_launch_intent_candidates(
    x_astra_gpu_agent_token: str | None = Header(default=None),
):
    host_id = _gpu_agent_host(x_astra_gpu_agent_token)
    try:
        candidates = _store().list_gpu_launch_intent_candidates(host_id=host_id)
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely list GPU launch intents.") from None
    return {"reservations": candidates}


@router.post("/internal/v1/gpu/reconcile/launch-intents/revoke")
def revoke_abandoned_gpu_launch_intent(
    body: GpuLaunchRevokeRequest,
    x_astra_gpu_agent_token: str | None = Header(default=None),
):
    host_id = _gpu_agent_host(x_astra_gpu_agent_token)
    try:
        revoked = _store().revoke_abandoned_gpu_launch_intent(
            host_id=host_id, gpu_uuid=body.gpu_uuid,
            reservation_id=_job_id(body.reservation_id),
            launch_intent_nonce=_job_id(body.launch_intent_nonce),
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely revoke the GPU launch intent.") from None
    if not revoked:
        raise HTTPException(status_code=409, detail="GPU launch intent is no longer eligible for revocation.")
    return {"reservation_id": body.reservation_id, "status": "revoked"}


@router.post("/internal/v1/worker/gpu/launch-intent/begin")
def begin_gpu_launch_intent(
    body: LaunchIntentRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    origin = _worker_auth(x_astra_worker_token)
    host_id, gpu_uuid = _worker_gpu_identity(origin, body.host_id, body.gpu_uuid)
    try:
        intent = _store().begin_gpu_launch_intent(
            job_id=_job_id(body.job_id), lease_token=_lease_token(body.lease_token),
            reservation_id=_job_id(body.reservation_id), worker_id=body.worker_id,
            host_id=host_id, gpu_uuid=gpu_uuid,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely begin the GPU launch intent.") from None
    return intent


@router.post("/internal/v1/worker/gpu/launch-intent/abort")
def abort_gpu_launch_intent(
    body: LaunchAbortRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    origin = _worker_auth(x_astra_worker_token)
    _worker_gpu_identity(origin, body.host_id, body.gpu_uuid)
    try:
        aborted = _store().abort_gpu_launch_intent(
            job_id=_job_id(body.job_id), lease_token=_lease_token(body.lease_token),
            reservation_id=_job_id(body.reservation_id),
            launch_intent_nonce=_job_id(body.launch_intent_nonce),
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely abort the GPU launch intent.") from None
    if not aborted:
        raise HTTPException(status_code=409, detail="GPU launch intent is no longer eligible for abort.")
    return {"job_id": body.job_id, "status": "aborted"}


@router.post("/internal/v1/worker/gpu/launch-intent/running")
def mark_gpu_container_running(
    body: LaunchTransitionRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    origin = _worker_auth(x_astra_worker_token)
    _worker_gpu_identity(origin, body.host_id, body.gpu_uuid)
    try:
        marked = _store().mark_gpu_container_running(
            job_id=_job_id(body.job_id), lease_token=_lease_token(body.lease_token),
            reservation_id=_job_id(body.reservation_id),
            launch_intent_nonce=_job_id(body.launch_intent_nonce),
            container_id=body.container_id,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely mark the GPU container running.") from None
    if not marked:
        raise HTTPException(status_code=409, detail="GPU launch intent is no longer valid.")
    return {"job_id": body.job_id, "status": "container_running"}


@router.post("/internal/v1/worker/gpu/launch-intent/stopped")
def mark_gpu_container_stopped(
    body: LaunchTransitionRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    origin = _worker_auth(x_astra_worker_token)
    _worker_gpu_identity(origin, body.host_id, body.gpu_uuid)
    try:
        stopped = _store().mark_gpu_container_stopped(
            job_id=_job_id(body.job_id), lease_token=_lease_token(body.lease_token),
            reservation_id=_job_id(body.reservation_id),
            launch_intent_nonce=_job_id(body.launch_intent_nonce),
            container_id=body.container_id,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely mark the GPU container stopped.") from None
    if not stopped:
        raise HTTPException(status_code=409, detail="GPU container identity is no longer valid.")
    return {"job_id": body.job_id, "status": "stopped"}


@router.post("/internal/v1/gpu/observe")
def record_gpu_observation(
    body: GpuObservationRequest,
    x_astra_gpu_agent_token: str | None = Header(default=None),
):
    host_id = _gpu_agent_host(x_astra_gpu_agent_token)
    try:
        device_id = _store().record_gpu_observation(
            host_id=host_id, gpu_uuid=body.gpu_uuid, model_name=body.model_name,
            total_vram_mb=body.total_vram_mb, free_vram_mb=body.free_vram_mb,
            driver_version=body.driver_version, observed_at=body.observed_at,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely record GPU inventory.") from None
    return {"device_id": device_id, "status": "recorded"}

@router.get("/internal/v1/gpu/reconcile/pending")
def list_gpu_reconciliation_candidates(
    x_astra_gpu_agent_token: str | None = Header(default=None),
):
    host_id = _gpu_agent_host(x_astra_gpu_agent_token)
    try:
        candidates = _store().list_gpu_reconciliation_candidates(host_id=host_id)
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely list quarantined GPU reservations.") from None
    return {"reservations": candidates}

@router.post("/internal/v1/gpu/reconcile/confirm")
def confirm_gpu_sandbox_stopped(
    body: GpuReconcileRequest,
    x_astra_gpu_agent_token: str | None = Header(default=None),
):
    host_id = _gpu_agent_host(x_astra_gpu_agent_token)
    try:
        confirmed = _store().confirm_gpu_sandbox_stopped(
            host_id=host_id, gpu_uuid=body.gpu_uuid,
            reservation_id=_job_id(body.reservation_id),
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely confirm sandbox termination.") from None
    if not confirmed:
        raise HTTPException(status_code=409, detail="GPU reservation is no longer eligible for reconciliation.")
    return {"reservation_id": body.reservation_id, "status": "confirmed_stopped"}

@router.post("/internal/v1/worker/claim")
def claim_jobs(
    body: ClaimRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    request_origin = _worker_auth(x_astra_worker_token)
    host_id, gpu_uuid = _worker_gpu_identity(request_origin, body.host_id, body.gpu_uuid)
    try:
        row = _store().claim_gpu_job(
            worker_id=body.worker_id,
            request_origin=_worker_origin(request_origin),
            host_id=host_id,
            gpu_uuid=gpu_uuid,
            lease_seconds=body.lease_seconds,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely claim generation jobs.") from None
    rows = [] if row is None else [row]
    return {
        "jobs": [
            {
                "id": row["id"],
                "user_id": row["user_id"],
                "modality": row["modality"],
                "model_id": row["model_id"],
                "request": row["request"],
                "attempts": row["attempts"],
                "max_attempts": row["max_attempts"],
                "lease_token": row["lease_token"],
                "lease_expires_at": row["lease_expires_at"],
                "gpu_reservation_id": row["gpu_reservation_id"],
                "cancel_requested": row["cancel_requested"],
            }
            for row in rows
        ]
    }


@router.post("/internal/v1/worker/heartbeat")
def heartbeat_job(
    body: LeaseRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    _worker_auth(x_astra_worker_token)
    try:
        result = _store().heartbeat(
            job_id=_job_id(body.job_id),
            lease_token=_lease_token(body.lease_token),
            lease_seconds=body.lease_seconds,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely renew the worker lease.") from None
    if result is None:
        raise HTTPException(status_code=409, detail="Worker lease expired or no longer belongs to this worker.")
    return {
        "job_id": body.job_id,
        "lease_expires_at": result["lease_expires_at"],
        "cancel_requested": result["cancel_requested"],
    }


@router.post("/internal/v1/worker/complete")
def complete_job(
    body: CompleteRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    _worker_auth(x_astra_worker_token)
    try:
        completed = _store().complete_job(
            job_id=_job_id(body.job_id),
            lease_token=_lease_token(body.lease_token),
            output_asset=body.output_asset,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely complete this generation job.") from None
    if not completed:
        raise HTTPException(status_code=409, detail="Worker lease expired or the job was cancelled.")
    return {"job_id": body.job_id, "status": "succeeded"}


@router.post("/internal/v1/worker/fail")
def fail_job(
    body: FailRequest,
    x_astra_worker_token: str | None = Header(default=None),
):
    _worker_auth(x_astra_worker_token)
    try:
        status = _store().fail_job(
            job_id=_job_id(body.job_id),
            lease_token=_lease_token(body.lease_token),
            error_code=body.error_code,
            retryable=body.retryable,
        )
    except QueueStoreError:
        raise HTTPException(status_code=503, detail="ASTRA could not safely record the worker failure.") from None
    if status == "lease_lost":
        raise HTTPException(status_code=409, detail="Worker lease expired or no longer belongs to this worker.")
    return {"job_id": body.job_id, "status": status}
