import json
import unittest

import httpx

from queue_store import QueueStoreError, SupabaseQueueConfig, SupabaseQueueStore

USER_ID = "11111111-1111-4111-8111-111111111111"
JOB_ID = "22222222-2222-4222-8222-222222222222"
LEASE_ID = "33333333-3333-4333-8333-333333333333"
RESERVATION_ID = "55555555-5555-4555-8555-555555555555"
GPU_UUID = "GPU-abcdef12-1234-1234-1234-123456789abc"
ANON = "anon-key-value-with-sufficient-length-123456"
SERVICE = "service-role-key-value-with-sufficient-length-123456"
USER_TOKEN = "user-access-token-value-with-sufficient-length-123456"


class QueueStoreTests(unittest.TestCase):
    def config(self):
        return SupabaseQueueConfig(
            url="https://example.supabase.co",
            anon_key=ANON,
            service_role_key=SERVICE,
        )

    def store(self, handler):
        transport = httpx.MockTransport(handler)
        return SupabaseQueueStore(self.config(), transport=transport)

    def test_config_requires_https_and_both_server_keys(self):
        with self.assertRaises(QueueStoreError):
            SupabaseQueueConfig.from_env({
                "SUPABASE_URL": "http://example.com",
                "SUPABASE_ANON_KEY": ANON,
                "SUPABASE_SERVICE_ROLE_KEY": SERVICE,
            })
        with self.assertRaises(QueueStoreError):
            SupabaseQueueConfig.from_env({
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_ANON_KEY": ANON,
            })

    def test_user_token_is_verified_using_anon_key_and_user_bearer(self):
        def handler(request):
            self.assertEqual(request.url.path, "/auth/v1/user")
            self.assertEqual(request.headers["apikey"], ANON)
            self.assertEqual(request.headers["authorization"], "Bearer " + USER_TOKEN)
            return httpx.Response(200, json={"id": USER_ID})
        self.assertEqual(self.store(handler).verify_user_access_token(USER_TOKEN), USER_ID)

    def test_enqueue_uses_service_role_only_on_server_rpc(self):
        def handler(request):
            self.assertEqual(request.url.path, "/rest/v1/rpc/astra_enqueue_generation_job_v2")
            self.assertEqual(request.headers["apikey"], SERVICE)
            self.assertEqual(request.headers["authorization"], "Bearer " + SERVICE)
            body = json.loads(request.content)
            self.assertEqual(body["p_user_id"], USER_ID)
            self.assertEqual(body["p_request_origin"], "internal")
            return httpx.Response(200, json={"id": JOB_ID, "status": "queued"})
        result = self.store(handler).enqueue_job(
            user_id=USER_ID, modality="image", model_id="astra-image-v1",
            request={"prompt": "A calm blue planet"}, idempotency_key="request-1234",
        )
        self.assertEqual(result["id"], JOB_ID)

    def test_enqueue_rejects_unknown_origin_before_network(self):
        store = self.store(lambda request: self.fail("Network must not be called"))
        with self.assertRaises(QueueStoreError):
            store.enqueue_job(
                user_id=USER_ID, modality="image", model_id="astra-image-v1",
                request={"prompt": "test"}, idempotency_key="request-1234",
                request_origin="admin",
            )

    def test_claim_rejects_unknown_origin_before_network(self):
        store = self.store(lambda request: self.fail("Network must not be called"))
        with self.assertRaises(QueueStoreError):
            store.claim_gpu_job(worker_id="worker", request_origin="all", host_id="test-host", gpu_uuid=GPU_UUID)

    def test_gpu_inventory_and_reconciliation_use_fixed_service_role_rpcs(self):
        calls = []
        def handler(request):
            calls.append(request.url.path)
            if request.url.path.endswith("astra_record_gpu_observation"):
                return httpx.Response(200, json="66666666-6666-4666-8666-666666666666")
            if request.url.path.endswith("astra_list_gpu_reconciliation_candidates"):
                return httpx.Response(200, json=[{
                    "reservation_id": RESERVATION_ID, "gpu_uuid": GPU_UUID, "job_id": JOB_ID,
                }])
            return httpx.Response(200, json=True)
        store = self.store(handler)
        device_id = store.record_gpu_observation(
            host_id="test-host", gpu_uuid=GPU_UUID, model_name="Test GPU",
            total_vram_mb=24576, free_vram_mb=18000, driver_version="550.90",
            observed_at="2026-11-28T12:00:00Z",
        )
        self.assertEqual(device_id, "66666666-6666-4666-8666-666666666666")
        candidates = store.list_gpu_reconciliation_candidates(host_id="test-host")
        self.assertEqual(candidates[0]["reservation_id"], RESERVATION_ID)
        self.assertTrue(store.confirm_gpu_sandbox_stopped(
            host_id="test-host", gpu_uuid=GPU_UUID, reservation_id=RESERVATION_ID,
        ))
        self.assertEqual(len(calls), 3)
    def test_gpu_launch_intent_store_methods_use_fixed_private_rpcs(self):
        calls = []
        nonce = "66666666-6666-4666-8666-666666666666"
        container_id = "a" * 64
        def handler(request):
            calls.append((request.url.path, json.loads(request.content)))
            if request.url.path.endswith("astra_begin_gpu_launch_intent"):
                return httpx.Response(200, json=[{
                    "launch_intent_nonce": nonce,
                    "launch_intent_expires_at": "2026-11-29T12:00:00Z",
                }])
            if request.url.path.endswith("astra_list_gpu_launch_intent_candidates"):
                return httpx.Response(200, json=[{
                    "reservation_id": RESERVATION_ID, "job_id": JOB_ID,
                    "gpu_uuid": GPU_UUID, "launch_state": "launch_pending",
                    "launch_intent_nonce": nonce,
                    "launch_intent_expires_at": "2026-11-29T12:00:00Z",
                }])
            return httpx.Response(200, json=True)
        store = self.store(handler)
        intent = store.begin_gpu_launch_intent(
            job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
            worker_id="worker-one", host_id="test-host", gpu_uuid=GPU_UUID,
        )
        self.assertEqual(intent["launch_intent_nonce"], nonce)
        self.assertTrue(store.abort_gpu_launch_intent(
            job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
            launch_intent_nonce=nonce,
        ))
        self.assertTrue(store.mark_gpu_container_running(
            job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
            launch_intent_nonce=nonce, container_id=container_id,
        ))
        self.assertTrue(store.mark_gpu_container_stopped(
            job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
            launch_intent_nonce=nonce, container_id=container_id,
        ))
        candidates = store.list_gpu_launch_intent_candidates(host_id="test-host")
        self.assertEqual(candidates[0]["launch_state"], "launch_pending")
        self.assertTrue(store.revoke_abandoned_gpu_launch_intent(
            host_id="test-host", gpu_uuid=GPU_UUID, reservation_id=RESERVATION_ID,
            launch_intent_nonce=nonce,
        ))
        self.assertEqual(len(calls), 6)
        self.assertTrue(all(path.startswith("/rest/v1/rpc/") for path, _ in calls))

    def test_gpu_launch_intent_store_rejects_invalid_identity_before_network(self):
        store = self.store(lambda request: self.fail("Network must not be called"))
        with self.assertRaises(QueueStoreError):
            store.begin_gpu_launch_intent(
                job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
                worker_id="worker", host_id="host", gpu_uuid="bad",
            )
        with self.assertRaises(QueueStoreError):
            store.mark_gpu_container_running(
                job_id=JOB_ID, lease_token=LEASE_ID, reservation_id=RESERVATION_ID,
                launch_intent_nonce="bad", container_id="a" * 64,
            )

    def test_gpu_claim_uses_atomic_rpc_and_requires_reservation_identity(self):
        def handler(request):
            self.assertEqual(request.url.path, "/rest/v1/rpc/astra_claim_generation_job_on_gpu")
            body = json.loads(request.content)
            self.assertEqual(body["p_worker_id"], "gpu-worker")
            self.assertEqual(body["p_request_origin"], "internal")
            self.assertEqual(body["p_host_id"], "test-host")
            self.assertEqual(body["p_gpu_uuid"], GPU_UUID)
            return httpx.Response(200, json=[{
                "id": JOB_ID, "lease_token": LEASE_ID,
                "gpu_reservation_id": RESERVATION_ID,
            }])
        result = self.store(handler).claim_gpu_job(
            worker_id="gpu-worker", request_origin="internal",
            host_id="test-host", gpu_uuid=GPU_UUID,
        )
        self.assertEqual(result["gpu_reservation_id"], RESERVATION_ID)

    def test_gpu_claim_rejects_bad_identity_before_network(self):
        store = self.store(lambda request: self.fail("Network must not be called"))
        with self.assertRaises(QueueStoreError):
            store.claim_gpu_job(
                worker_id="worker", request_origin="internal",
                host_id="test-host", gpu_uuid="not-a-gpu",
            )

    def test_heartbeat_returns_cancellation_state(self):
        def handler(request):
            return httpx.Response(200, json=[{"cancel_requested": True, "lease_expires_at": "2026-11-28T10:00:00Z"}])
        result = self.store(handler).heartbeat(job_id=JOB_ID, lease_token=LEASE_ID)
        self.assertTrue(result["cancel_requested"])

    def test_complete_requires_boolean_rpc_result(self):
        def handler(request):
            return httpx.Response(200, json=True)
        asset = {
            "asset_id": JOB_ID, "sha256": "a" * 64, "mime_type": "image/png",
            "size_bytes": 2048, "width": 512, "height": 512,
        }
        self.assertTrue(self.store(handler).complete_job(job_id=JOB_ID, lease_token=LEASE_ID, output_asset=asset))

    def test_fail_accepts_only_known_transition_results(self):
        def handler(request):
            return httpx.Response(200, json="queued")
        self.assertEqual(self.store(handler).fail_job(
            job_id=JOB_ID, lease_token=LEASE_ID, error_code="MODEL_TIMEOUT", retryable=True
        ), "queued")

    def test_user_job_lookup_uses_user_token_and_rls_endpoint(self):
        def handler(request):
            self.assertEqual(request.url.path, "/rest/v1/astra_generation_jobs")
            self.assertEqual(request.headers["apikey"], ANON)
            self.assertEqual(request.headers["authorization"], "Bearer " + USER_TOKEN)
            return httpx.Response(200, json=[{"id": JOB_ID, "status": "queued"}])
        self.assertEqual(self.store(handler).get_user_job(job_id=JOB_ID, access_token=USER_TOKEN)["id"], JOB_ID)

    def test_cancel_uses_user_token_not_service_role(self):
        def handler(request):
            self.assertEqual(request.url.path, "/rest/v1/rpc/astra_cancel_generation_job")
            self.assertEqual(request.headers["apikey"], ANON)
            self.assertEqual(request.headers["authorization"], "Bearer " + USER_TOKEN)
            return httpx.Response(200, json="cancellation_requested")
        self.assertEqual(self.store(handler).cancel_user_job(job_id=JOB_ID, access_token=USER_TOKEN), "cancellation_requested")

    def test_invalid_ids_and_unbounded_claims_are_rejected_before_network(self):
        store = self.store(lambda request: self.fail("Network must not be called"))
        with self.assertRaises(QueueStoreError):
            store.enqueue_job(
                user_id="not-a-uuid", modality="image", model_id="x",
                request={}, idempotency_key="request-1234",
            )
        with self.assertRaises(QueueStoreError):
            store.claim_gpu_job(worker_id="worker", request_origin="internal", host_id="test-host", gpu_uuid="bad-gpu")
        with self.assertRaises(QueueStoreError):
            store.heartbeat(job_id=JOB_ID, lease_token="bad")

    def test_http_error_does_not_leak_server_response_body(self):
        def handler(request):
            return httpx.Response(500, text="service_role_secret_should_not_escape")
        with self.assertRaises(QueueStoreError) as raised:
            self.store(handler).claim_gpu_job(worker_id="worker", request_origin="internal", host_id="test-host", gpu_uuid=GPU_UUID)
        self.assertNotIn("service_role_secret", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
