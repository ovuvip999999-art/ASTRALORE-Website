import json
import unittest

import httpx

from worker_client import (
    PrivateWorkerClient,
    WorkerClientConfig,
    WorkerClientError,
    WorkerLeaseLost,
)

TOKEN = "private-worker-client-token-value-with-32chars"
JOB_ID = "22222222-2222-4222-8222-222222222222"
LEASE_ID = "33333333-3333-4333-8333-333333333333"
RESERVATION_ID = "55555555-5555-4555-8555-555555555555"
GPU_UUID = "GPU-abcdef12-1234-1234-1234-123456789abc"


class WorkerClientTests(unittest.TestCase):
    def config(self):
        return WorkerClientConfig("https://worker.internal.example", TOKEN, "test-host", GPU_UUID)

    def test_config_requires_https_and_long_token(self):
        with self.assertRaises(WorkerClientError):
            WorkerClientConfig.from_env({
                "ASTRA_WORKER_API_URL": "http://public.example",
                "ASTRA_WORKER_TOKEN": TOKEN,
                "ASTRA_GPU_HOST_ID": "test-host",
                "ASTRA_GPU_UUID": GPU_UUID,
            })
        with self.assertRaises(WorkerClientError):
            WorkerClientConfig.from_env({
                "ASTRA_WORKER_API_URL": "https://worker.example",
                "ASTRA_WORKER_TOKEN": "short",
            })

    def test_claim_sends_worker_token_and_validates_job(self):
        def handler(request):
            self.assertEqual(request.url.path, "/internal/v1/worker/claim")
            self.assertEqual(request.headers["x-astra-worker-token"], TOKEN)
            body = json.loads(request.content)
            self.assertEqual(body["worker_id"], "worker-one")
            self.assertEqual(body["host_id"], "test-host")
            self.assertEqual(body["gpu_uuid"], GPU_UUID)
            self.assertNotIn("batch_size", body)
            return httpx.Response(200, json={"jobs": [{
                "id": JOB_ID,
                "lease_token": LEASE_ID,
                "gpu_reservation_id": RESERVATION_ID,
                "modality": "image",
                "request": {"compiled_prompt": "A blue planet"},
            }]})
        client = PrivateWorkerClient(self.config(), transport=httpx.MockTransport(handler))
        jobs = client.claim(worker_id="worker-one", batch_size=1)
        self.assertEqual(jobs[0]["id"], JOB_ID)

    def test_claim_rejects_invalid_parameters_and_malformed_response(self):
        client = PrivateWorkerClient(
            self.config(),
            transport=httpx.MockTransport(lambda request: httpx.Response(200, json={"jobs": [{"id": "bad"}]})),
        )
        with self.assertRaises(WorkerClientError):
            client.claim(worker_id="worker", batch_size=5)
        with self.assertRaises(WorkerClientError):
            client.claim(worker_id="worker")

    def test_launch_intent_client_uses_worker_bound_routes_and_validates_state(self):
        calls = []
        nonce = "66666666-6666-4666-8666-666666666666"
        def handler(request):
            calls.append((request.url.path, json.loads(request.content)))
            if request.url.path.endswith("/begin"):
                return httpx.Response(200, json={
                    "launch_intent_nonce": nonce,
                    "launch_intent_expires_at": "2026-11-29T12:00:00Z",
                })
            if request.url.path.endswith("/abort"):
                return httpx.Response(200, json={"job_id": JOB_ID, "status": "aborted"})
            if request.url.path.endswith("/running"):
                return httpx.Response(200, json={"job_id": JOB_ID, "status": "container_running"})
            return httpx.Response(200, json={"job_id": JOB_ID, "status": "stopped"})
        client = PrivateWorkerClient(self.config(), transport=httpx.MockTransport(handler))
        intent = client.begin_gpu_launch_intent(
            job_id=JOB_ID, lease_token=LEASE_ID,
            reservation_id=RESERVATION_ID, worker_id="worker-one",
        )
        self.assertEqual(intent["launch_intent_nonce"], nonce)
        container_id = "a" * 64
        self.assertTrue(client.abort_gpu_launch_intent(
            job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
            launch_intent_nonce=nonce,
        ))
        self.assertTrue(client.mark_gpu_container_running(
            job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
            launch_intent_nonce=nonce, container_id=container_id,
        ))
        self.assertTrue(client.mark_gpu_container_stopped(
            job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
            launch_intent_nonce=nonce, container_id=container_id,
        ))
        self.assertEqual([path for path, _ in calls], [
            "/internal/v1/worker/gpu/launch-intent/begin",
            "/internal/v1/worker/gpu/launch-intent/abort",
            "/internal/v1/worker/gpu/launch-intent/running",
            "/internal/v1/worker/gpu/launch-intent/stopped",
        ])
        self.assertEqual(calls[0][1]["host_id"], "test-host")
        self.assertEqual(calls[1][1]["gpu_uuid"], GPU_UUID)

    def test_launch_intent_client_rejects_invalid_identity_before_network(self):
        client = PrivateWorkerClient(
            self.config(),
            transport=httpx.MockTransport(lambda request: self.fail("Network must not be called")),
        )
        with self.assertRaises(WorkerClientError):
            client.begin_gpu_launch_intent(
                job_id=JOB_ID, lease_token=LEASE_ID,
                reservation_id="bad", worker_id="worker",
            )
        with self.assertRaises(WorkerClientError):
            client.mark_gpu_container_running(
                job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
                launch_intent_nonce="bad", container_id="a" * 64,
            )

    def test_heartbeat_reports_cancellation(self):
        def handler(request):
            self.assertEqual(request.url.path, "/internal/v1/worker/heartbeat")
            return httpx.Response(200, json={
                "job_id": JOB_ID,
                "lease_expires_at": "2026-11-28T12:05:00Z",
                "cancel_requested": True,
            })
        client = PrivateWorkerClient(self.config(), transport=httpx.MockTransport(handler))
        result = client.heartbeat(job_id=JOB_ID, lease_token=LEASE_ID)
        self.assertTrue(result["cancel_requested"])

    def test_complete_and_fail_use_lease_scoped_routes(self):
        calls = []
        def handler(request):
            calls.append(request.url.path)
            if request.url.path.endswith("/complete"):
                return httpx.Response(200, json={"job_id": JOB_ID, "status": "succeeded"})
            return httpx.Response(200, json={"job_id": JOB_ID, "status": "queued"})
        client = PrivateWorkerClient(self.config(), transport=httpx.MockTransport(handler))
        self.assertTrue(client.complete(
            job_id=JOB_ID, lease_token=LEASE_ID,
            output_asset={"asset_id": "44444444-4444-4444-8444-444444444444"},
        ))
        self.assertEqual(client.fail(
            job_id=JOB_ID, lease_token=LEASE_ID, error_code="MODEL_TIMEOUT", retryable=True
        ), "queued")
        self.assertEqual(calls, [
            "/internal/v1/worker/complete",
            "/internal/v1/worker/fail",
        ])

    def test_http_409_is_reported_as_a_confirmed_lost_lease(self):
        client = PrivateWorkerClient(
            self.config(),
            transport=httpx.MockTransport(lambda request: httpx.Response(409, json={"detail": "lease expired"})),
        )
        with self.assertRaises(WorkerLeaseLost):
            client.complete(
                job_id=JOB_ID,
                lease_token=LEASE_ID,
                output_asset={"asset_id": "44444444-4444-4444-8444-444444444444"},
            )

    def test_http_errors_are_sanitized_and_do_not_leak_response_body(self):
        client = PrivateWorkerClient(
            self.config(),
            transport=httpx.MockTransport(lambda request: httpx.Response(500, text="secret-token-value")),
        )
        with self.assertRaises(WorkerClientError) as raised:
            client.claim(worker_id="worker")
        self.assertNotIn("secret-token-value", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
