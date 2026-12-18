import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import app

WORKER_TOKEN = "private-astra-worker-token-value-32chars-minimum"
JOB_ID = "22222222-2222-4222-8222-222222222222"
LEASE_ID = "33333333-3333-4333-8333-333333333333"
RESERVATION_ID = "55555555-5555-4555-8555-555555555555"
GPU_UUID = "GPU-abcdef12-1234-1234-1234-123456789abc"


class FakeWorkerStore:
    def __init__(self):
        self.claim_args = None
        self.heartbeat_result = {"lease_expires_at": "2026-11-28T12:05:00+00:00", "cancel_requested": False}
        self.complete_result = True
        self.fail_result = "queued"
        self.calls = []
        self.ephemeral_auth_result = [{
            "request_origin": "internal", "host_id": "test-host", "gpu_uuid": GPU_UUID,
        }]
        self.launch_intent_result = {
            "launch_intent_nonce": "66666666-6666-4666-8666-666666666666",
            "launch_intent_expires_at": "2026-11-29T12:00:00Z",
        }

    def _call(self, method, path, *, body=None, **kwargs):
        self.calls.append(("rpc", path, body))
        if path.endswith("astra_authenticate_ephemeral_worker"):
            return self.ephemeral_auth_result
        raise AssertionError("Unexpected RPC")

    def begin_gpu_launch_intent(self, **kwargs):
        self.calls.append(("launch_begin", kwargs))
        return self.launch_intent_result

    def abort_gpu_launch_intent(self, **kwargs):
        self.calls.append(("launch_abort", kwargs))
        return True

    def mark_gpu_container_running(self, **kwargs):
        self.calls.append(("launch_running", kwargs))
        return True

    def mark_gpu_container_stopped(self, **kwargs):
        self.calls.append(("launch_stopped", kwargs))
        return True

    def list_gpu_launch_intent_candidates(self, **kwargs):
        self.calls.append(("launch_candidates", kwargs))
        return [{
            "reservation_id": RESERVATION_ID, "job_id": JOB_ID, "gpu_uuid": GPU_UUID,
            "launch_state": "launch_pending",
            "launch_intent_nonce": self.launch_intent_result["launch_intent_nonce"],
            "launch_intent_expires_at": self.launch_intent_result["launch_intent_expires_at"],
        }]

    def revoke_abandoned_gpu_launch_intent(self, **kwargs):
        self.calls.append(("launch_revoke", kwargs))
        return True

    def claim_gpu_job(self, **kwargs):
        self.claim_args = kwargs
        return {
            "id": JOB_ID,
            "user_id": "11111111-1111-4111-8111-111111111111",
            "modality": "image",
            "model_id": "astra-image-test",
            "request": {"compiled_prompt": "A blue planet"},
            "attempts": 1,
            "max_attempts": 3,
            "lease_token": LEASE_ID,
            "gpu_reservation_id": RESERVATION_ID,
            "lease_expires_at": "2026-11-28T12:02:00+00:00",
            "cancel_requested": False,
        }

    def record_gpu_observation(self, **kwargs):
        self.calls.append(("gpu_observation", kwargs))
        return "66666666-6666-4666-8666-666666666666"

    def list_gpu_reconciliation_candidates(self, **kwargs):
        self.calls.append(("gpu_reconcile_list", kwargs))
        return [{"reservation_id": RESERVATION_ID, "gpu_uuid": GPU_UUID, "job_id": JOB_ID}]

    def confirm_gpu_sandbox_stopped(self, **kwargs):
        self.calls.append(("gpu_reconcile_confirm", kwargs))
        return True

    def heartbeat(self, **kwargs):
        self.calls.append(("heartbeat", kwargs))
        return self.heartbeat_result

    def complete_job(self, **kwargs):
        self.calls.append(("complete", kwargs))
        return self.complete_result

    def fail_job(self, **kwargs):
        self.calls.append(("fail", kwargs))
        return self.fail_result


class WorkerApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.store = FakeWorkerStore()
        self.env = patch.dict(os.environ, {
            "ASTRA_WORKER_API_ENABLED": "true",
            "ASTRA_INTERNAL_WORKER_TOKEN": WORKER_TOKEN,
            "ASTRA_PUBLIC_WORKER_TOKEN": "separate-public-worker-token-value-32chars-minimum",
            "ASTRA_INTERNAL_GPU_HOST_ID": "test-host",
            "ASTRA_INTERNAL_GPU_UUID": GPU_UUID,
            "ASTRA_PUBLIC_GPU_HOST_ID": "test-host",
            "ASTRA_PUBLIC_GPU_UUID": GPU_UUID,
            "ASTRA_GPU_AGENT_API_ENABLED": "true",
            "ASTRA_GPU_AGENT_TOKEN": "gpu-agent-secret-value-with-more-than-32-characters",
            "ASTRA_GPU_AGENT_HOST_ID": "test-host",
        }, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.store_patch = patch("worker_api.create_store", return_value=self.store)
        self.store_patch.start()
        self.addCleanup(self.store_patch.stop)

    def headers(self, token=WORKER_TOKEN):
        return {"X-ASTRA-Worker-Token": token}

    def claim_body(self, **extra):
        return {"worker_id": "worker-test", "host_id": "test-host", "gpu_uuid": GPU_UUID, **extra}

    def lease_body(self):
        return {"job_id": JOB_ID, "lease_token": LEASE_ID, "lease_seconds": 90}

    def test_gpu_agent_publishes_inventory_and_reconciliation_is_host_bound(self):
        token = "gpu-agent-secret-value-with-more-than-32-characters"
        headers = {"X-ASTRA-GPU-Agent-Token": token}
        observed = self.client.post(
            "/internal/v1/gpu/observe",
            json={"gpu_uuid": GPU_UUID, "model_name": "NVIDIA Test GPU",
                  "total_vram_mb": 24576, "free_vram_mb": 18000,
                  "driver_version": "550.90", "observed_at": "2026-11-28T12:00:00Z"},
            headers=headers,
        )
        self.assertEqual(observed.status_code, 200)
        self.assertEqual(self.store.calls[-1][1]["host_id"], "test-host")
        pending = self.client.get("/internal/v1/gpu/reconcile/pending", headers=headers)
        self.assertEqual(pending.status_code, 200)
        self.assertEqual(len(pending.json()["reservations"]), 1)
        confirmed = self.client.post(
            "/internal/v1/gpu/reconcile/confirm",
            json={"reservation_id": RESERVATION_ID, "gpu_uuid": GPU_UUID},
            headers=headers,
        )
        self.assertEqual(confirmed.status_code, 200)
        self.assertEqual(self.store.calls[-1][1]["host_id"], "test-host")

    def test_gpu_agent_api_is_separate_and_disabled_or_unauthorized_fails_closed(self):
        response = self.client.get(
            "/internal/v1/gpu/reconcile/pending",
            headers={"X-ASTRA-GPU-Agent-Token": "wrong-token"},
        )
        self.assertEqual(response.status_code, 401)
        with patch.dict(os.environ, {"ASTRA_GPU_AGENT_API_ENABLED": "false"}):
            response = self.client.get(
                "/internal/v1/gpu/reconcile/pending",
                headers={"X-ASTRA-GPU-Agent-Token": "gpu-agent-secret-value-with-more-than-32-characters"},
            )
        self.assertEqual(response.status_code, 503)
    def test_worker_launch_intent_endpoints_are_worker_and_gpu_bound(self):
        body = {
            "job_id": JOB_ID, "lease_token": LEASE_ID, "reservation_id": RESERVATION_ID,
            "worker_id": "worker-test", "host_id": "test-host", "gpu_uuid": GPU_UUID,
        }
        begun = self.client.post(
            "/internal/v1/worker/gpu/launch-intent/begin", json=body, headers=self.headers()
        )
        self.assertEqual(begun.status_code, 200)
        nonce = begun.json()["launch_intent_nonce"]
        aborted = self.client.post(
            "/internal/v1/worker/gpu/launch-intent/abort",
            json={
                "job_id": JOB_ID, "lease_token": LEASE_ID, "reservation_id": RESERVATION_ID,
                "launch_intent_nonce": nonce, "host_id": "test-host", "gpu_uuid": GPU_UUID,
            },
            headers=self.headers(),
        )
        self.assertEqual(aborted.status_code, 200)
        transition = {
            "job_id": JOB_ID, "lease_token": LEASE_ID, "reservation_id": RESERVATION_ID,
            "launch_intent_nonce": nonce, "container_id": "a" * 64,
            "host_id": "test-host", "gpu_uuid": GPU_UUID,
        }
        running = self.client.post(
            "/internal/v1/worker/gpu/launch-intent/running", json=transition, headers=self.headers()
        )
        self.assertEqual(running.status_code, 200)
        stopped = self.client.post(
            "/internal/v1/worker/gpu/launch-intent/stopped", json=transition, headers=self.headers()
        )
        self.assertEqual(stopped.status_code, 200)
        self.assertEqual([call[0] for call in self.store.calls], [
            "launch_begin", "launch_abort", "launch_running", "launch_stopped",
        ])
        body["host_id"] = "other-host"
        denied = self.client.post(
            "/internal/v1/worker/gpu/launch-intent/begin", json=body, headers=self.headers()
        )
        self.assertEqual(denied.status_code, 403)

    def test_gpu_agent_launch_intent_reconciliation_is_host_bound(self):
        headers = {"X-ASTRA-GPU-Agent-Token": "gpu-agent-secret-value-with-more-than-32-characters"}
        pending = self.client.get(
            "/internal/v1/gpu/reconcile/launch-intents/pending", headers=headers
        )
        self.assertEqual(pending.status_code, 200)
        self.assertEqual(pending.json()["reservations"][0]["launch_state"], "launch_pending")
        revoked = self.client.post(
            "/internal/v1/gpu/reconcile/launch-intents/revoke",
            json={
                "reservation_id": RESERVATION_ID, "gpu_uuid": GPU_UUID,
                "launch_intent_nonce": self.store.launch_intent_result["launch_intent_nonce"],
            },
            headers=headers,
        )
        self.assertEqual(revoked.status_code, 200)
        self.assertEqual(self.store.calls[-1][1]["host_id"], "test-host")

    def test_worker_api_is_disabled_by_default(self):
        with patch.dict(os.environ, {"ASTRA_WORKER_API_ENABLED": "false"}):
            response = self.client.post(
                "/internal/v1/worker/claim",
                json=self.claim_body(),
                headers=self.headers(),
            )
        self.assertEqual(response.status_code, 503)
        self.assertIsNone(self.store.claim_args)

    def test_worker_token_must_be_strong_and_match(self):
        with patch.dict(os.environ, {"ASTRA_INTERNAL_WORKER_TOKEN": "weak"}):
            response = self.client.post(
                "/internal/v1/worker/claim",
                json=self.claim_body(),
                headers=self.headers(),
            )
        self.assertEqual(response.status_code, 503)
        response = self.client.post(
            "/internal/v1/worker/claim",
            json=self.claim_body(),
            headers=self.headers("wrong-worker-token"),
        )
        self.assertEqual(response.status_code, 401)

    def test_ephemeral_worker_token_is_revalidated_and_gpu_bound(self):
        import hashlib
        token = "ephemeral-session-token-" + "a" * 64
        with patch.dict(os.environ, {"ASTRA_EPHEMERAL_WORKER_AUTH_ENABLED": "true"}):
            response = self.client.post(
                "/internal/v1/worker/claim", json=self.claim_body(), headers=self.headers(token)
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.store.claim_args["request_origin"], "internal")
        rpc = next(call for call in self.store.calls if call[0] == "rpc")
        self.assertEqual(rpc[2]["p_session_token_hash"], hashlib.sha256(token.encode("utf-8")).hexdigest())

    def test_ephemeral_worker_keeps_owner_assigned_public_origin(self):
        token = "ephemeral-public-session-token-" + "d" * 64
        self.store.ephemeral_auth_result = [{
            "request_origin": "public", "host_id": "test-host", "gpu_uuid": GPU_UUID,
        }]
        with patch.dict(os.environ, {"ASTRA_EPHEMERAL_WORKER_AUTH_ENABLED": "true"}):
            response = self.client.post(
                "/internal/v1/worker/claim", json=self.claim_body(), headers=self.headers(token)
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.store.claim_args["request_origin"], "public")

    def test_ephemeral_session_cannot_claim_with_mismatched_gpu(self):
        token = "ephemeral-session-token-" + "b" * 64
        with patch.dict(os.environ, {"ASTRA_EPHEMERAL_WORKER_AUTH_ENABLED": "true"}):
            response = self.client.post(
                "/internal/v1/worker/claim", json=self.claim_body(host_id="other-host"), headers=self.headers(token)
            )
        self.assertEqual(response.status_code, 403)
        self.assertIsNone(self.store.claim_args)

    def test_ephemeral_auth_is_disabled_by_default_and_rejects_invalid_session(self):
        token = "ephemeral-session-token-" + "c" * 64
        response = self.client.post(
            "/internal/v1/worker/claim", json=self.claim_body(), headers=self.headers(token)
        )
        self.assertEqual(response.status_code, 401)
        self.store.ephemeral_auth_result = []
        with patch.dict(os.environ, {"ASTRA_EPHEMERAL_WORKER_AUTH_ENABLED": "true"}):
            response = self.client.post(
                "/internal/v1/worker/claim", json=self.claim_body(), headers=self.headers(token)
            )
        self.assertEqual(response.status_code, 401)
        self.assertIsNone(self.store.claim_args)

    def test_claim_uses_bounded_parameters_and_returns_worker_lease(self):
        response = self.client.post(
            "/internal/v1/worker/claim",
            json=self.claim_body(lease_seconds=90),
            headers=self.headers(),
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.store.claim_args, {
            "worker_id": "worker-test", "request_origin": "internal", "host_id": "test-host", "gpu_uuid": GPU_UUID, "lease_seconds": 90,
        })
        job = response.json()["jobs"][0]
        self.assertEqual(job["id"], JOB_ID)
        self.assertEqual(job["lease_token"], LEASE_ID)
        self.assertEqual(job["gpu_reservation_id"], RESERVATION_ID)
        self.assertNotIn("storage_path", job)

    def test_public_worker_identity_can_claim_only_public_origin(self):
        public_token = "separate-public-worker-token-value-32chars-minimum"
        response = self.client.post(
            "/internal/v1/worker/claim",
            json=self.claim_body(worker_id="public-worker"),
            headers=self.headers(public_token),
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.store.claim_args["request_origin"], "public")

    def test_equal_worker_tokens_fail_closed(self):
        with patch.dict(os.environ, {"ASTRA_PUBLIC_WORKER_TOKEN": WORKER_TOKEN}):
            response = self.client.post(
                "/internal/v1/worker/claim", json=self.claim_body(), headers=self.headers()
            )
        self.assertEqual(response.status_code, 503)
        self.assertIsNone(self.store.claim_args)

    def test_worker_token_cannot_claim_another_hosts_gpu(self):
        response = self.client.post(
            "/internal/v1/worker/claim",
            json=self.claim_body(host_id="other-host"),
            headers=self.headers(),
        )
        self.assertEqual(response.status_code, 403)
        self.assertIsNone(self.store.claim_args)
    def test_claim_rejects_unbounded_or_extra_fields(self):
        response = self.client.post(
            "/internal/v1/worker/claim",
            json=self.claim_body(batch_size=5),
            headers=self.headers(),
        )
        self.assertEqual(response.status_code, 422)
        response = self.client.post(
            "/internal/v1/worker/claim",
            json=self.claim_body(user_id="attacker"),
            headers=self.headers(),
        )
        self.assertEqual(response.status_code, 422)

    def test_heartbeat_renews_lease_and_reports_cancel_flag(self):
        response = self.client.post(
            "/internal/v1/worker/heartbeat",
            json=self.lease_body(),
            headers=self.headers(),
        )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["cancel_requested"])
        self.assertEqual(self.store.calls[0][0], "heartbeat")

    def test_heartbeat_rejects_lost_lease_and_malformed_uuid(self):
        self.store.heartbeat_result = None
        response = self.client.post(
            "/internal/v1/worker/heartbeat",
            json=self.lease_body(),
            headers=self.headers(),
        )
        self.assertEqual(response.status_code, 409)
        body = self.lease_body()
        body["job_id"] = "not-a-uuid-000000000000000000000000"
        response = self.client.post(
            "/internal/v1/worker/heartbeat", json=body, headers=self.headers()
        )
        self.assertEqual(response.status_code, 422)

    def test_completion_requires_current_lease(self):
        body = {
            "job_id": JOB_ID,
            "lease_token": LEASE_ID,
            "output_asset": {
                "asset_id": "44444444-4444-4444-8444-444444444444",
                "sha256": "a" * 64,
                "mime_type": "image/png",
                "size_bytes": 1024,
                "width": 64,
                "height": 64,
                "storage_path": f"11111111-1111-4111-8111-111111111111/{JOB_ID}/44444444-4444-4444-8444-444444444444.png",
            },
        }
        response = self.client.post(
            "/internal/v1/worker/complete", json=body, headers=self.headers()
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "succeeded")
        self.store.complete_result = False
        response = self.client.post(
            "/internal/v1/worker/complete", json=body, headers=self.headers()
        )
        self.assertEqual(response.status_code, 409)

    def test_failure_accepts_only_safe_error_codes(self):
        body = {"job_id": JOB_ID, "lease_token": LEASE_ID, "error_code": "MODEL_TIMEOUT", "retryable": True}
        response = self.client.post(
            "/internal/v1/worker/fail", json=body, headers=self.headers()
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "queued")
        body["error_code"] = "raw stack trace / secret"
        response = self.client.post(
            "/internal/v1/worker/fail", json=body, headers=self.headers()
        )
        self.assertEqual(response.status_code, 422)


if __name__ == "__main__":
    unittest.main()
