import os
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import app
from worker_presence_client import WorkerPresenceClient, WorkerPresenceError, WorkerPresenceSession

ENROLLMENT_CODE = "a" * 64
SESSION_TOKEN = "session-token-" + "b" * 64
SESSION_NONCE = "66666666-6666-4666-8666-666666666666"
GPU_UUID = "GPU-abcdef12-1234-1234-1234-123456789abc"
SERVER_TOKEN = "server-token-value-with-at-least-32-characters"


class FakePresenceStore:
    def __init__(self):
        self.calls = []
        self.enroll_result = [{
            "host_id": "colab-session-host",
            "gpu_uuid": GPU_UUID,
            "expires_at": "2026-11-30T23:00:00+00:00",
        }]
        self.heartbeat_result = [{"online_until": "2026-11-30T23:01:30+00:00"}]
        self.presence_result = [{"is_online": True, "last_heartbeat_at": "2026-11-30T22:59:50+00:00"}]

    def _call(self, method, path, *, body=None, **kwargs):
        self.calls.append((method, path, body))
        if path.endswith("astra_enroll_ephemeral_worker"):
            return self.enroll_result
        if path.endswith("astra_worker_presence_heartbeat"):
            return self.heartbeat_result
        if path.endswith("astra_get_ephemeral_worker_presence"):
            return self.presence_result
        raise AssertionError("Unexpected RPC")


class WorkerPresenceMigrationTests(unittest.TestCase):
    def test_enrollment_requires_existing_owner_approved_fresh_gpu(self):
        migration_path = Path(__file__).resolve().parent.parent / "migrations" / "0024_astra_ephemeral_worker_presence.sql"
        sql = migration_path.read_text(encoding="utf-8")
        self.assertIn("references public.astra_gpu_devices(host_id, gpu_uuid)", sql)
        self.assertIn("d.enabled = true", sql)
        self.assertIn("d.observed_at > now() - interval '30 seconds'", sql)
        self.assertIn("d.quarantined_until is null or d.quarantined_until <= now()", sql)
        self.assertIn("for share", sql.lower())

    def test_migration_is_complete_sql_and_contains_one_definition_per_rpc(self):
        migration_path = Path(__file__).resolve().parent.parent / "migrations" / "0024_astra_ephemeral_worker_presence.sql"
        sql = migration_path.read_text(encoding="utf-8")
        self.assertEqual(sql.count("$"), 8, "Each of the four PL/pgSQL/SQL functions must have a complete body")
        self.assertEqual(sql.count("create or replace function public.astra_create_worker_enrollment_code"), 1)
        self.assertEqual(sql.count("create or replace function public.astra_enroll_ephemeral_worker"), 1)
        self.assertEqual(sql.count("create or replace function public.astra_worker_presence_heartbeat"), 1)
        self.assertEqual(sql.count("create or replace function public.astra_get_ephemeral_worker_presence"), 1)
        self.assertIn("p_gpu_uuid !~ '^GPU-[A-Fa-f0-9-]{16,80}
        migration_path = Path(__file__).resolve().parent.parent / "migrations" / "0024_astra_ephemeral_worker_presence.sql"
        sql = migration_path.read_text(encoding="utf-8").lower()
        self.assertNotIn("insert into public.astra_gpu_devices", sql)
        self.assertNotIn("set enabled = true", sql)
        self.assertNotIn("set quarantined_until = null", sql)


class WorkerPresenceApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.store = FakePresenceStore()
        self.env = patch.dict(os.environ, {
            "ASTRA_WORKER_PRESENCE_API_ENABLED": "true",
            "ASTRA_MODEL_SERVER_TOKEN": SERVER_TOKEN,
        }, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.store_patch = patch("worker_presence_api.create_store", return_value=self.store)
        self.store_patch.start()
        self.addCleanup(self.store_patch.stop)

    def test_enrollment_is_one_time_code_bound_and_session_secret_is_hashed(self):
        response = self.client.post("/internal/v1/worker/presence/enroll", json={
            "enrollment_code": ENROLLMENT_CODE,
            "gpu_uuid": GPU_UUID,
            "runtime_label": "colab-free-t4",
        })
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["host_id"], "colab-session-host")
        self.assertTrue(response.json()["presence_only"])
        self.assertFalse(response.json()["can_claim_jobs"])
        self.assertNotEqual(self.store.calls[0][2]["p_enrollment_code_hash"], ENROLLMENT_CODE)
        self.assertEqual(len(self.store.calls[0][2]["p_session_token_hash"]), 64)

    def test_enrollment_disabled_by_default(self):
        with patch.dict(os.environ, {"ASTRA_WORKER_PRESENCE_API_ENABLED": "false"}):
            response = self.client.post("/internal/v1/worker/presence/enroll", json={
                "enrollment_code": ENROLLMENT_CODE, "gpu_uuid": GPU_UUID, "runtime_label": "colab",
            })
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.store.calls, [])

    def test_invalid_or_replayed_enrollment_code_is_denied(self):
        self.store.enroll_result = []
        response = self.client.post("/internal/v1/worker/presence/enroll", json={
            "enrollment_code": ENROLLMENT_CODE, "gpu_uuid": GPU_UUID, "runtime_label": "colab",
        })
        self.assertEqual(response.status_code, 403)

    def test_heartbeat_requires_bearer_session_and_nonce(self):
        response = self.client.post("/internal/v1/worker/presence/heartbeat",
                                    json={"session_nonce": SESSION_NONCE},
                                    headers={"Authorization": "Bearer " + SESSION_TOKEN})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "online")
        self.assertFalse(response.json()["can_claim_jobs"])
        self.assertEqual(len(self.store.calls[0][2]["p_session_token_hash"]), 64)

    def test_bad_session_is_rejected(self):
        self.store.heartbeat_result = []
        response = self.client.post("/internal/v1/worker/presence/heartbeat",
                                    json={"session_nonce": SESSION_NONCE},
                                    headers={"Authorization": "Bearer " + SESSION_TOKEN})
        self.assertEqual(response.status_code, 401)

    def test_presence_read_requires_server_token_and_expires_offline(self):
        response = self.client.get("/internal/v1/worker/presence/colab-session-host")
        self.assertEqual(response.status_code, 401)
        response = self.client.get("/internal/v1/worker/presence/colab-session-host",
                                   headers={"X-ASTRA-Server-Token": SERVER_TOKEN})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "online")
        self.store.presence_result = [{"is_online": False, "last_heartbeat_at": None}]
        response = self.client.get("/internal/v1/worker/presence/colab-session-host",
                                   headers={"X-ASTRA-Server-Token": SERVER_TOKEN})
        self.assertEqual(response.json()["status"], "offline")


class WorkerPresenceClientTests(unittest.TestCase):
    def test_enrollment_response_must_be_presence_only(self):
        import httpx
        client = WorkerPresenceClient("https://worker.example",
            transport=httpx.MockTransport(lambda req: httpx.Response(201, json={
                "session_token": SESSION_TOKEN, "session_nonce": SESSION_NONCE,
                "host_id": "colab", "gpu_uuid": GPU_UUID, "expires_at": "later",
                "presence_only": True, "can_claim_jobs": False,
            })))
        session = client.enroll(enrollment_code=ENROLLMENT_CODE, gpu_uuid=GPU_UUID, runtime_label="colab")
        self.assertEqual(session.host_id, "colab")

        unsafe_client = WorkerPresenceClient("https://worker.example",
            transport=httpx.MockTransport(lambda req: httpx.Response(201, json={
                "session_token": SESSION_TOKEN, "session_nonce": SESSION_NONCE,
                "host_id": "colab", "gpu_uuid": GPU_UUID, "expires_at": "later",
                "presence_only": True, "can_claim_jobs": True,
            })))
        with self.assertRaises(WorkerPresenceError):
            unsafe_client.enroll(enrollment_code=ENROLLMENT_CODE, gpu_uuid=GPU_UUID, runtime_label="colab")

    def test_heartbeat_uses_session_token(self):
        import httpx
        def handler(req):
            self.assertEqual(req.headers["authorization"], "Bearer " + SESSION_TOKEN)
            return httpx.Response(200, json={"status":"online","can_claim_jobs":False,"online_until":"later"})
        client = WorkerPresenceClient("https://worker.example", transport=httpx.MockTransport(handler))
        session = WorkerPresenceSession("https://worker.example",SESSION_TOKEN,SESSION_NONCE,"colab",GPU_UUID,"later")
        self.assertEqual(client.heartbeat(session)["status"], "online")

    def test_presence_client_requires_https(self):
        with self.assertRaises(WorkerPresenceError):
            WorkerPresenceClient("http://example.com")


if __name__ == "__main__":
    unittest.main()
", sql)
        self.assertIn("p_ttl_seconds is null or p_ttl_seconds not between 60 and 1800", sql)

    def test_presence_migration_does_not_enable_or_create_gpu_inventory(self):
        migration_path = Path(__file__).resolve().parent.parent / "migrations" / "0024_astra_ephemeral_worker_presence.sql"
        sql = migration_path.read_text(encoding="utf-8").lower()
        self.assertNotIn("insert into public.astra_gpu_devices", sql)
        self.assertNotIn("set enabled = true", sql)
        self.assertNotIn("set quarantined_until = null", sql)


class WorkerPresenceApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.store = FakePresenceStore()
        self.env = patch.dict(os.environ, {
            "ASTRA_WORKER_PRESENCE_API_ENABLED": "true",
            "ASTRA_MODEL_SERVER_TOKEN": SERVER_TOKEN,
        }, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.store_patch = patch("worker_presence_api.create_store", return_value=self.store)
        self.store_patch.start()
        self.addCleanup(self.store_patch.stop)

    def test_enrollment_is_one_time_code_bound_and_session_secret_is_hashed(self):
        response = self.client.post("/internal/v1/worker/presence/enroll", json={
            "enrollment_code": ENROLLMENT_CODE,
            "gpu_uuid": GPU_UUID,
            "runtime_label": "colab-free-t4",
        })
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["host_id"], "colab-session-host")
        self.assertTrue(response.json()["presence_only"])
        self.assertFalse(response.json()["can_claim_jobs"])
        self.assertNotEqual(self.store.calls[0][2]["p_enrollment_code_hash"], ENROLLMENT_CODE)
        self.assertEqual(len(self.store.calls[0][2]["p_session_token_hash"]), 64)

    def test_enrollment_disabled_by_default(self):
        with patch.dict(os.environ, {"ASTRA_WORKER_PRESENCE_API_ENABLED": "false"}):
            response = self.client.post("/internal/v1/worker/presence/enroll", json={
                "enrollment_code": ENROLLMENT_CODE, "gpu_uuid": GPU_UUID, "runtime_label": "colab",
            })
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.store.calls, [])

    def test_invalid_or_replayed_enrollment_code_is_denied(self):
        self.store.enroll_result = []
        response = self.client.post("/internal/v1/worker/presence/enroll", json={
            "enrollment_code": ENROLLMENT_CODE, "gpu_uuid": GPU_UUID, "runtime_label": "colab",
        })
        self.assertEqual(response.status_code, 403)

    def test_heartbeat_requires_bearer_session_and_nonce(self):
        response = self.client.post("/internal/v1/worker/presence/heartbeat",
                                    json={"session_nonce": SESSION_NONCE},
                                    headers={"Authorization": "Bearer " + SESSION_TOKEN})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "online")
        self.assertFalse(response.json()["can_claim_jobs"])
        self.assertEqual(len(self.store.calls[0][2]["p_session_token_hash"]), 64)

    def test_bad_session_is_rejected(self):
        self.store.heartbeat_result = []
        response = self.client.post("/internal/v1/worker/presence/heartbeat",
                                    json={"session_nonce": SESSION_NONCE},
                                    headers={"Authorization": "Bearer " + SESSION_TOKEN})
        self.assertEqual(response.status_code, 401)

    def test_presence_read_requires_server_token_and_expires_offline(self):
        response = self.client.get("/internal/v1/worker/presence/colab-session-host")
        self.assertEqual(response.status_code, 401)
        response = self.client.get("/internal/v1/worker/presence/colab-session-host",
                                   headers={"X-ASTRA-Server-Token": SERVER_TOKEN})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "online")
        self.store.presence_result = [{"is_online": False, "last_heartbeat_at": None}]
        response = self.client.get("/internal/v1/worker/presence/colab-session-host",
                                   headers={"X-ASTRA-Server-Token": SERVER_TOKEN})
        self.assertEqual(response.json()["status"], "offline")


class WorkerPresenceClientTests(unittest.TestCase):
    def test_enrollment_response_must_be_presence_only(self):
        import httpx
        client = WorkerPresenceClient("https://worker.example",
            transport=httpx.MockTransport(lambda req: httpx.Response(201, json={
                "session_token": SESSION_TOKEN, "session_nonce": SESSION_NONCE,
                "host_id": "colab", "gpu_uuid": GPU_UUID, "expires_at": "later",
                "presence_only": True, "can_claim_jobs": False,
            })))
        session = client.enroll(enrollment_code=ENROLLMENT_CODE, gpu_uuid=GPU_UUID, runtime_label="colab")
        self.assertEqual(session.host_id, "colab")

        unsafe_client = WorkerPresenceClient("https://worker.example",
            transport=httpx.MockTransport(lambda req: httpx.Response(201, json={
                "session_token": SESSION_TOKEN, "session_nonce": SESSION_NONCE,
                "host_id": "colab", "gpu_uuid": GPU_UUID, "expires_at": "later",
                "presence_only": True, "can_claim_jobs": True,
            })))
        with self.assertRaises(WorkerPresenceError):
            unsafe_client.enroll(enrollment_code=ENROLLMENT_CODE, gpu_uuid=GPU_UUID, runtime_label="colab")

    def test_heartbeat_uses_session_token(self):
        import httpx
        def handler(req):
            self.assertEqual(req.headers["authorization"], "Bearer " + SESSION_TOKEN)
            return httpx.Response(200, json={"status":"online","can_claim_jobs":False,"online_until":"later"})
        client = WorkerPresenceClient("https://worker.example", transport=httpx.MockTransport(handler))
        session = WorkerPresenceSession("https://worker.example",SESSION_TOKEN,SESSION_NONCE,"colab",GPU_UUID,"later")
        self.assertEqual(client.heartbeat(session)["status"], "online")

    def test_presence_client_requires_https(self):
        with self.assertRaises(WorkerPresenceError):
            WorkerPresenceClient("http://example.com")


if __name__ == "__main__":
    unittest.main()
