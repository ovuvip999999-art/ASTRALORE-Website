from pathlib import Path
import unittest


class EphemeralWorkerApiAuthMigrationTests(unittest.TestCase):

    def test_owner_can_issue_internal_or_public_origin_bound_codes(self):
        path = Path(__file__).resolve().parent.parent / "migrations" / "0025_astra_ephemeral_worker_api_auth.sql"
        sql = path.read_text(encoding="utf-8").lower()
        self.assertIn("p_request_origin text", sql)
        self.assertIn("p_request_origin not in ('internal', 'public')", sql)
        self.assertIn("expires_at, request_origin", sql)
        self.assertIn("p_request_origin);", sql)
        self.assertIn("astra_create_worker_enrollment_code(text,text,integer,text)", sql)
        self.assertIn("grant execute on function public.astra_create_worker_enrollment_code", sql)

    def test_auth_rpc_requires_live_session_and_approved_fresh_gpu(self):
        path = Path(__file__).resolve().parent.parent / "migrations" / "0025_astra_ephemeral_worker_api_auth.sql"
        sql = path.read_text(encoding="utf-8").lower()
        for fragment in (
            "astra_authenticate_ephemeral_worker",
            "s.revoked_at is null",
            "s.expires_at > now()",
            "s.last_heartbeat_at > now() - interval '75 seconds'",
            "d.enabled = true",
            "d.observed_at > now() - interval '30 seconds'",
            "d.quarantined_until is null or d.quarantined_until <= now()",
            "for share of s, d",
            "to service_role",
        ):
            self.assertIn(fragment, sql)
        self.assertIn("default 'internal'", sql)
