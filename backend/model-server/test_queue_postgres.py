import json
import os
import unittest
from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor
from itertools import count
from pathlib import Path
from uuid import UUID

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


DSN = os.environ.get("ASTRA_TEST_DATABASE_URL")
USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"
ASSET_ID = "33333333-3333-4333-8333-333333333333"
MIGRATIONS = [
    Path(__file__).resolve().parents[1] / "migrations" / "0010_astra_generation_jobs.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0011_astra_private_generated_assets.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0012_astra_job_access_modes.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0013_astra_origin_scoped_worker_claims.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0014_astra_worker_capacity_fairness.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0015_astra_gpu_resource_registry.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0016_astra_gpu_atomic_reservations.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0017_astra_gpu_crash_quarantine.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0018_astra_gpu_host_reconciliation.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0019_retire_logical_only_worker_claims.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0020_drop_logical_only_worker_claims.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0021_astra_gpu_launch_intents.sql",
    # Presence/auth migrations are exercised against the same PostgreSQL 16
    # harness as GPU inventory, not just checked with static SQL fragments.
    Path(__file__).resolve().parents[1] / "migrations" / "0024_astra_ephemeral_worker_presence.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0025_astra_ephemeral_worker_api_auth.sql",
    Path(__file__).resolve().parents[1] / "migrations" / "0029_astra_worker_enrollment_pgcrypto_schema.sql",
]


@unittest.skipUnless(DSN, "ASTRA_TEST_DATABASE_URL is not configured; PostgreSQL integration tests run in CI.")
class QueuePostgresIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with psycopg.connect(DSN, autocommit=True) as conn:
            conn.execute("""
                do $$ begin
                  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
                  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
                  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
                end $$;
                create schema if not exists auth;
                create schema if not exists storage;
                create schema if not exists extensions;
                create extension if not exists pgcrypto with schema extensions;
                create table if not exists storage.buckets (
                  id text primary key,
                  name text not null,
                  public boolean not null default false,
                  file_size_limit bigint,
                  allowed_mime_types text[]
                );
                create table if not exists storage.objects (
                  id uuid primary key default gen_random_uuid(),
                  bucket_id text not null,
                  name text not null
                );
                alter table storage.objects enable row level security;
                grant usage on schema storage to anon, authenticated, service_role;
                grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
                grant select, insert, update, delete on storage.buckets to service_role;
                drop policy if exists "test broad permissive storage policy" on storage.objects;
                create policy "test broad permissive storage policy"
                  on storage.objects for all to authenticated
                  using (true) with check (true);
                create table if not exists auth.users (
                  id uuid primary key,
                  email text unique
                );
                create or replace function auth.uid()
                returns uuid language sql stable
                as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
                grant usage on schema auth to authenticated, service_role;
                grant execute on function auth.uid() to authenticated, service_role;
                grant usage on schema public to anon, authenticated, service_role;
                drop table if exists public.astra_ephemeral_worker_sessions cascade;
                drop table if exists public.astra_worker_enrollment_codes cascade;
                drop table if exists public.astra_gpu_reservations cascade;
                drop table if exists public.astra_generation_jobs cascade;
                drop table if exists public.astra_gpu_devices cascade;
                drop table if exists public.astra_model_resource_profiles cascade;
                drop policy if exists "ASTRA generated assets remain server private" on storage.objects;
                delete from storage.buckets where id = 'astra-generated-private';
            """)
            for migration in MIGRATIONS:
                conn.execute(migration.read_text(encoding="utf-8"))
            conn.execute(
                "insert into auth.users (id, email) values (%s, %s), (%s, %s) on conflict (id) do nothing",
                (USER_A, "queue-a@example.invalid", USER_B, "queue-b@example.invalid"),
            )

    def setUp(self):
        with psycopg.connect(DSN, autocommit=True) as conn:
            conn.execute("delete from public.astra_ephemeral_worker_sessions")
            conn.execute("delete from public.astra_worker_enrollment_codes")
            conn.execute("delete from public.astra_gpu_reservations")
            conn.execute("delete from public.astra_generation_jobs")
            conn.execute("delete from public.astra_gpu_devices")
            conn.execute("delete from public.astra_model_resource_profiles")
            conn.execute("update public.astra_worker_capacity set global_slots = 4, public_slots = 2 where singleton = true")
            conn.execute("delete from storage.objects")
        self.claim_host_id, self.claim_gpu_uuids, _ = self.register_gpu_fleet_for_test(
            8, host_id="host-gpu-legacy-replacement-test"
        )
        self._claim_gpu_index = count()

    def connect(self, role=None, user_id=None):
        conn = psycopg.connect(DSN, autocommit=True, row_factory=dict_row)
        if role:
            conn.execute("set role " + role)
        if user_id:
            conn.execute("select set_config('request.jwt.claim.sub', %s, false)", (user_id,))
        return conn

    def enqueue(self, conn, *, user_id=USER_A, key="request-key-0001", modality="image", request=None, request_origin="internal"):
        payload = request if request is not None else {
            "prompt": "A calm blue planet", "model_revision": "d" * 40,
            "runtime_image_digest": "registry.example/astra@sha256:" + "e" * 64,
        }
        row = conn.execute(
            """select * from public.astra_enqueue_generation_job_v2(%s, %s, %s, %s, %s, %s)""",
            (user_id, modality, "astra-" + modality + "-test", Jsonb(payload), key, request_origin),
        ).fetchone()
        return row

    def claim(self, conn, worker="integration-worker", request_origin="internal"):
        # Historical queue lifecycle tests now exercise the physical-GPU claim
        # path using a rotating fleet of simulated devices.
        index = next(self._claim_gpu_index) % len(self.claim_gpu_uuids)
        return self.claim_on_gpu(
            conn, worker, self.claim_host_id, self.claim_gpu_uuids[index], request_origin
        )



    def register_gpu_for_test(self, *, free_vram_mb=18000):
        host_id = "host-gpu-atomic-test"
        gpu_uuid = "GPU-abcdef12-1234-1234-1234-123456789abc"
        with self.connect("service_role") as conn:
            device_id = conn.execute(
                """select public.astra_record_gpu_observation(
                   %s, %s, %s, %s, %s, %s, now()) as id""",
                (host_id, gpu_uuid, "NVIDIA Test GPU", 24576, free_vram_mb, "550.90"),
            ).fetchone()["id"]
            profile_id = conn.execute(
                """select public.astra_record_model_resource_profile(
                   %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now()) as id""",
                ("astra-image-test", "d" * 40,
                 "registry.example/astra@sha256:" + "e" * 64, "image",
                 8000, 2000, 10000, 3, "NVIDIA Test GPU", "550.90", "f" * 64),
            ).fetchone()["id"]
        with self.connect() as admin:
            admin.execute("update public.astra_gpu_devices set enabled = true where id = %s", (device_id,))
            admin.execute(
                "update public.astra_model_resource_profiles set owner_reviewed = true, enabled = true where id = %s",
                (profile_id,),
            )
        return host_id, gpu_uuid, device_id

    def register_gpu_fleet_for_test(self, count, host_id="host-gpu-fleet-test"):
        gpu_uuids = [
            "GPU-abcdef12-0000-0000-0000-" + f"{index:012d}"
            for index in range(1, count + 1)
        ]
        with self.connect("service_role") as conn:
            device_ids = []
            for gpu_uuid in gpu_uuids:
                device_ids.append(conn.execute(
                    """select public.astra_record_gpu_observation(
                       %s, %s, %s, %s, %s, %s, now()) as id""",
                    (host_id, gpu_uuid, "NVIDIA Test GPU", 24576, 18000, "550.90"),
                ).fetchone()["id"])
            profile_ids = []
            for modality in ("image", "video"):
                profile_ids.append(conn.execute(
                    """select public.astra_record_model_resource_profile(
                       %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now()) as id""",
                    ("astra-" + modality + "-test", "d" * 40,
                     "registry.example/astra@sha256:" + "e" * 64, modality,
                     8000, 2000, 10000, 3, "NVIDIA Test GPU", "550.90", "f" * 64),
                ).fetchone()["id"])
        with self.connect() as admin:
            admin.execute("update public.astra_gpu_devices set enabled = true where id = any(%s)", (device_ids,))
            admin.execute(
                "update public.astra_model_resource_profiles set owner_reviewed = true, enabled = true where id = any(%s)",
                (profile_ids,),
            )
        return host_id, gpu_uuids, device_ids

    def enqueue_gpu_job(self, conn, *, key, request_origin="internal", user_id=USER_A):
        return self.enqueue(
            conn, user_id=user_id, key=key, request_origin=request_origin,
            request={"prompt": "GPU reservation test", "model_revision": "d" * 40,
                    "runtime_image_digest": "registry.example/astra@sha256:" + "e" * 64},
        )

    def claim_on_gpu(self, conn, worker, host_id, gpu_uuid, request_origin="internal"):
        return conn.execute(
            """select * from public.astra_claim_generation_job_on_gpu(%s, %s, %s, %s, 90)""",
            (worker, request_origin, host_id, gpu_uuid),
        ).fetchone()

    def test_gpu_claims_preserve_public_capacity_reservation_for_internal_jobs(self):
        host_id, gpu_uuids, _ = self.register_gpu_fleet_for_test(3)
        with self.connect("service_role") as conn:
            conn.execute(
                "update public.astra_worker_capacity set global_slots = 3, public_slots = 1 where singleton = true"
            )
            public_one = self.enqueue_gpu_job(
                conn, key="gpu-fair-public-0001", request_origin="public", user_id=USER_A
            )
            public_two = self.enqueue_gpu_job(
                conn, key="gpu-fair-public-0002", request_origin="public", user_id=USER_B
            )
            internal_one = self.enqueue_gpu_job(conn, key="gpu-fair-internal-0001")
            internal_two = self.enqueue_gpu_job(conn, key="gpu-fair-internal-0002")

            public_claim = self.claim_on_gpu(conn, "gpu-public-worker", host_id, gpu_uuids[0], "public")
            self.assertEqual(public_claim["id"], public_one["id"])
            self.assertIsNone(
                self.claim_on_gpu(conn, "gpu-public-worker-2", host_id, gpu_uuids[1], "public")
            )

            internal_claim_one = self.claim_on_gpu(
                conn, "gpu-internal-worker-1", host_id, gpu_uuids[1], "internal"
            )
            internal_claim_two = self.claim_on_gpu(
                conn, "gpu-internal-worker-2", host_id, gpu_uuids[2], "internal"
            )
            self.assertEqual(internal_claim_one["id"], internal_one["id"])
            self.assertEqual(internal_claim_two["id"], internal_two["id"])
            self.assertEqual(
                conn.execute(
                    "select status from public.astra_generation_jobs where id = %s",
                    (public_two["id"],),
                ).fetchone()["status"],
                "queued",
            )
            self.assertEqual(
                conn.execute(
                    "select count(*) as n from public.astra_generation_jobs where status = 'running'"
                ).fetchone()["n"],
                3,
            )

    def test_gpu_lease_expiry_requeues_job_but_keeps_old_gpu_quarantined(self):
        host_id, gpu_uuids, device_ids = self.register_gpu_fleet_for_test(2)
        with self.connect("service_role") as conn:
            created = self.enqueue_gpu_job(conn, key="gpu-lease-recovery-0001")
            first = self.claim_on_gpu(conn, "gpu-lease-worker-1", host_id, gpu_uuids[0])
            self.assertEqual(first["id"], created["id"])
            conn.execute(
                "update public.astra_generation_jobs set lease_expires_at = now() - interval '1 second' where id = %s",
                (first["id"],),
            )
            # A claim on a different healthy device performs global lease recovery.
            self.assertIsNone(
                self.claim_on_gpu(conn, "gpu-lease-recovery-trigger", host_id, gpu_uuids[1])
            )
            recovered = conn.execute(
                "select status, attempts from public.astra_generation_jobs where id = %s",
                (created["id"],),
            ).fetchone()
            self.assertEqual(recovered["status"], "queued")
            self.assertEqual(recovered["attempts"], 1)
            conn.execute(
                "update public.astra_generation_jobs set available_at = now() where id = %s",
                (created["id"],),
            )
            second = self.claim_on_gpu(
                conn, "gpu-lease-worker-2", host_id, gpu_uuids[1]
            )
            self.assertEqual(second["id"], created["id"])
            self.assertEqual(second["attempts"], 2)
            self.assertNotEqual(second["lease_token"], first["lease_token"])
            self.assertNotEqual(second["gpu_reservation_id"], first["gpu_reservation_id"])

        with self.connect() as admin:
            old_reservation = admin.execute(
                "select released_at, release_reason from public.astra_gpu_reservations where id = %s",
                (first["gpu_reservation_id"],),
            ).fetchone()
            old_device = admin.execute(
                "select quarantined_until::text as quarantined_until from public.astra_gpu_devices where id = %s",
                (device_ids[0],),
            ).fetchone()
            new_reservation = admin.execute(
                "select released_at from public.astra_gpu_reservations where id = %s",
                (second["gpu_reservation_id"],),
            ).fetchone()
        self.assertIsNotNone(old_reservation["released_at"])
        self.assertEqual(old_reservation["release_reason"], "lease_expired")
        self.assertEqual(old_device["quarantined_until"], "infinity")
        self.assertIsNone(new_reservation["released_at"])

    def test_gpu_claim_atomically_reserves_device_and_job_heartbeat_releases_it(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        with self.connect("service_role") as conn:
            created = self.enqueue_gpu_job(conn, key="gpu-atomic-job-0001")
            claimed = self.claim_on_gpu(conn, "gpu-worker-1", host_id, gpu_uuid)
            self.assertEqual(claimed["id"], created["id"])
            self.assertIsNotNone(claimed["gpu_reservation_id"])
            with self.connect() as admin:
                reservation = admin.execute(
                    "select * from public.astra_gpu_reservations where id = %s",
                    (claimed["gpu_reservation_id"],),
                ).fetchone()
            self.assertEqual(reservation["gpu_device_id"], device_id)
            self.assertEqual(reservation["job_id"], created["id"])
            self.assertIsNone(reservation["released_at"])

            heartbeat = conn.execute(
                "select * from public.astra_heartbeat_generation_job(%s, %s, 120)",
                (claimed["id"], claimed["lease_token"]),
            ).fetchone()
            self.assertFalse(heartbeat["cancel_requested"])
            with self.connect() as admin:
                extended = admin.execute(
                    "select lease_expires_at from public.astra_gpu_reservations where id = %s",
                    (claimed["gpu_reservation_id"],),
                ).fetchone()["lease_expires_at"]
            self.assertEqual(extended, heartbeat["lease_expires_at"])

            asset = {
                "asset_id": ASSET_ID, "sha256": "a" * 64, "mime_type": "image/png",
                "size_bytes": 2048, "width": 512, "height": 512,
                "storage_path": f"{USER_A}/{claimed['id']}/{ASSET_ID}.png",
            }
            self.assertTrue(conn.execute(
                "select public.astra_complete_generation_job(%s, %s, %s) as completed",
                (claimed["id"], claimed["lease_token"], Jsonb(asset)),
            ).fetchone()["completed"])
            with self.connect() as admin:
                released = admin.execute(
                    "select released_at, release_reason from public.astra_gpu_reservations where id = %s",
                    (claimed["gpu_reservation_id"],),
                ).fetchone()
            self.assertIsNotNone(released["released_at"])
            self.assertEqual(released["release_reason"], "completed")

    def test_gpu_reservation_releases_on_retryable_and_terminal_failure(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        with self.connect("service_role") as conn:
            created = self.enqueue_gpu_job(conn, key="gpu-failure-release-0001")
            first = self.claim_on_gpu(conn, "gpu-failure-worker-1", host_id, gpu_uuid)
            self.assertEqual(first["id"], created["id"])
            status = conn.execute(
                "select public.astra_fail_generation_job(%s, %s, %s, true) as status",
                (first["id"], first["lease_token"], "MODEL_TIMEOUT"),
            ).fetchone()["status"]
            self.assertEqual(status, "queued")
            with self.connect() as admin:
                released = admin.execute(
                    "select released_at, release_reason from public.astra_gpu_reservations where id = %s",
                    (first["gpu_reservation_id"],),
                ).fetchone()
            self.assertIsNotNone(released["released_at"])
            self.assertEqual(released["release_reason"], "failed")

            conn.execute(
                "update public.astra_generation_jobs set available_at = now() where id = %s",
                (created["id"],),
            )
            second = self.claim_on_gpu(conn, "gpu-failure-worker-2", host_id, gpu_uuid)
            self.assertEqual(second["id"], created["id"])
            self.assertNotEqual(second["gpu_reservation_id"], first["gpu_reservation_id"])
            status = conn.execute(
                "select public.astra_fail_generation_job(%s, %s, %s, false) as status",
                (second["id"], second["lease_token"], "MODEL_FAILED"),
            ).fetchone()["status"]
            self.assertEqual(status, "failed")
        with self.connect() as admin:
            reservations = admin.execute(
                """select release_reason from public.astra_gpu_reservations
                   where job_id = %s order by created_at""",
                (created["id"],),
            ).fetchall()
            device = admin.execute(
                "select quarantined_until from public.astra_gpu_devices where id = %s",
                (device_id,),
            ).fetchone()
        self.assertEqual([row["release_reason"] for row in reservations], ["failed", "failed"])
        self.assertIsNone(device["quarantined_until"])

    def test_gpu_reservation_releases_after_cooperative_user_cancellation(self):
        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        with self.connect("service_role") as conn:
            created = self.enqueue_gpu_job(conn, key="gpu-cancel-release-0001")
            claimed = self.claim_on_gpu(conn, "gpu-cancel-worker", host_id, gpu_uuid)
        with self.connect("authenticated", USER_A) as conn:
            status = conn.execute(
                "select public.astra_cancel_generation_job(%s) as status",
                (created["id"],),
            ).fetchone()["status"]
            self.assertEqual(status, "cancellation_requested")
        with self.connect("service_role") as conn:
            heartbeat = conn.execute(
                "select * from public.astra_heartbeat_generation_job(%s, %s, 90)",
                (claimed["id"], claimed["lease_token"]),
            ).fetchone()
            self.assertTrue(heartbeat["cancel_requested"])
            status = conn.execute(
                "select public.astra_fail_generation_job(%s, %s, %s, false) as status",
                (claimed["id"], claimed["lease_token"], "CANCELLED_BY_USER"),
            ).fetchone()["status"]
            self.assertEqual(status, "cancelled")
        with self.connect() as admin:
            reservation = admin.execute(
                "select released_at, release_reason from public.astra_gpu_reservations where id = %s",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
        self.assertIsNotNone(reservation["released_at"])
        self.assertEqual(reservation["release_reason"], "cancelled")

    def test_concurrent_workers_on_distinct_gpus_claim_distinct_jobs_and_reservations(self):
        host_id, gpu_uuids, _ = self.register_gpu_fleet_for_test(2)
        with self.connect("service_role") as conn:
            jobs = [
                self.enqueue_gpu_job(conn, key="gpu-fleet-concurrent-0001"),
                self.enqueue_gpu_job(conn, key="gpu-fleet-concurrent-0002"),
            ]

        def claim_for(args):
            worker, gpu_uuid = args
            with self.connect("service_role") as conn:
                row = self.claim_on_gpu(conn, worker, host_id, gpu_uuid)
                return row

        with ThreadPoolExecutor(max_workers=2) as pool:
            claims = list(pool.map(
                claim_for,
                [("gpu-fleet-worker-a", gpu_uuids[0]), ("gpu-fleet-worker-b", gpu_uuids[1])],
            ))
        claimed = [row for row in claims if row is not None]
        self.assertEqual(len(claimed), 2)
        self.assertEqual({row["id"] for row in claimed}, {job["id"] for job in jobs})
        self.assertEqual(len({row["gpu_reservation_id"] for row in claimed}), 2)
        with self.connect() as admin:
            active = admin.execute(
                """select count(*) as n from public.astra_gpu_reservations
                   where released_at is null"""
            ).fetchone()["n"]
        self.assertEqual(active, 2)

    def test_two_workers_cannot_reserve_the_same_physical_gpu_concurrently(self):
        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        with self.connect("service_role") as conn:
            self.enqueue_gpu_job(conn, key="gpu-race-job-0001")
            self.enqueue_gpu_job(conn, key="gpu-race-job-0002")

        def claim_for(worker):
            with self.connect("service_role") as conn:
                row = self.claim_on_gpu(conn, worker, host_id, gpu_uuid)
                return row["id"] if row else None

        with ThreadPoolExecutor(max_workers=2) as pool:
            ids = list(pool.map(claim_for, ["gpu-race-worker-a", "gpu-race-worker-b"]))
        claimed_ids = [value for value in ids if value is not None]
        self.assertEqual(len(claimed_ids), 1)
        with self.connect() as admin:
            active = admin.execute(
                """select count(*) as n from public.astra_gpu_reservations r
                   join public.astra_gpu_devices d on d.id = r.gpu_device_id
                   where d.gpu_uuid = %s and r.released_at is null""",
                (gpu_uuid,),
            ).fetchone()["n"]
        self.assertEqual(active, 1)

    def test_expired_gpu_job_releases_reservation_and_quarantines_device(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        with self.connect("service_role") as conn:
            self.enqueue_gpu_job(conn, key="gpu-expiry-job-0001")
            claimed = self.claim_on_gpu(conn, "gpu-expiry-worker", host_id, gpu_uuid)
            conn.execute(
                "update public.astra_generation_jobs set lease_expires_at = now() - interval '1 second' where id = %s",
                (claimed["id"],),
            )
            # The next GPU claim performs the normal expired-lease recovery.
            self.assertIsNone(self.claim_on_gpu(conn, "gpu-expiry-worker-2", host_id, gpu_uuid))
        with self.connect() as admin:
            reservation = admin.execute(
                "select released_at, release_reason from public.astra_gpu_reservations where id = %s",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
            device = admin.execute(
                "select quarantined_until::text as quarantined_until from public.astra_gpu_devices where id = %s",
                (device_id,),
            ).fetchone()
        self.assertIsNotNone(reservation["released_at"])
        self.assertEqual(reservation["release_reason"], "lease_expired")
        self.assertEqual(device["quarantined_until"], "infinity")

    def test_host_reconciliation_clears_quarantine_only_after_expired_reservation_confirmation(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        with self.connect("service_role") as conn:
            self.enqueue_gpu_job(conn, key="gpu-reconcile-job-0001")
            claimed = self.claim_on_gpu(conn, "gpu-reconcile-worker", host_id, gpu_uuid)
            conn.execute(
                "update public.astra_generation_jobs set lease_expires_at = now() - interval '1 second' where id = %s",
                (claimed["id"],),
            )
            candidates = conn.execute(
                "select * from public.astra_list_gpu_reconciliation_candidates(%s)", (host_id,)
            ).fetchall()
            self.assertEqual(len(candidates), 1)
            self.assertEqual(candidates[0]["reservation_id"], claimed["gpu_reservation_id"])
            self.assertFalse(conn.execute(
                "select public.astra_confirm_gpu_sandbox_stopped(%s, %s, %s) as ok",
                ("other-host", gpu_uuid, claimed["gpu_reservation_id"]),
            ).fetchone()["ok"])
            self.assertTrue(conn.execute(
                "select public.astra_confirm_gpu_sandbox_stopped(%s, %s, %s) as ok",
                (host_id, gpu_uuid, claimed["gpu_reservation_id"]),
            ).fetchone()["ok"])
        with self.connect() as admin:
            device = admin.execute(
                "select quarantined_until is null as available from public.astra_gpu_devices where id = %s",
                (device_id,),
            ).fetchone()
            reservation = admin.execute(
                "select sandbox_stopped_at is not null as confirmed from public.astra_gpu_reservations where id = %s",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
        self.assertTrue(device["available"])
        self.assertTrue(reservation["confirmed"])
    def test_gpu_observation_rpc_records_fresh_device_and_ignores_older_updates(self):
        with self.connect("service_role") as conn:
            device_id = conn.execute(
                """select public.astra_record_gpu_observation(
                   %s, %s, %s, %s, %s, %s, now()) as id""",
                ("host-test-01", "GPU-12345678-1234-1234-1234-123456789abc",
                 "NVIDIA Test GPU", 24576, 18000, "550.90"),
            ).fetchone()["id"]
            self.assertIsNotNone(device_id)
            conn.execute(
                """select public.astra_record_gpu_observation(
                   %s, %s, %s, %s, %s, %s, now() - interval '30 seconds')""",
                ("host-test-01", "GPU-12345678-1234-1234-1234-123456789abc",
                 "Stale GPU Name", 24576, 1000, "old-driver"),
            )
        with self.connect() as admin:
            row = admin.execute(
                "select model_name, free_vram_mb from public.astra_gpu_devices where id = %s",
                (device_id,),
            ).fetchone()
            self.assertEqual(row["model_name"], "NVIDIA Test GPU")
            self.assertEqual(row["free_vram_mb"], 18000)

    def test_gpu_observation_rpc_rejects_stale_or_invalid_memory(self):
        with self.connect("service_role") as conn:
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    """select public.astra_record_gpu_observation(
                       %s, %s, %s, %s, %s, %s, now() - interval '5 minutes')""",
                    ("host-test-01", "GPU-12345678-1234-1234-1234-123456789abc",
                     "NVIDIA Test GPU", 24576, 18000, "550.90"),
                )
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    """select public.astra_record_gpu_observation(
                       %s, %s, %s, %s, %s, %s, now())""",
                    ("host-test-01", "GPU-12345678-1234-1234-1234-123456789abc",
                     "NVIDIA Test GPU", 24576, 25000, "550.90"),
                )

    def test_model_resource_profile_rpc_records_evidence_but_never_approves_it(self):
        with self.connect("service_role") as conn:
            profile_id = conn.execute(
                """select public.astra_record_model_resource_profile(
                   %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now()) as id""",
                ("astra-image-test", "a" * 40,
                 "registry.example/astra@sha256:" + "b" * 64, "image",
                 8000, 2000, 12000, 5, "NVIDIA Test GPU", "550.90", "c" * 64),
            ).fetchone()["id"]
        with self.connect() as admin:
            row = admin.execute(
                "select owner_reviewed, enabled, measured_peak_vram_mb, benchmark_sample_count from public.astra_model_resource_profiles where id = %s",
                (profile_id,),
            ).fetchone()
            self.assertFalse(row["owner_reviewed"])
            self.assertFalse(row["enabled"])
            self.assertEqual(row["measured_peak_vram_mb"], 12000)
            self.assertEqual(row["benchmark_sample_count"], 5)

    def test_model_resource_profile_rpc_rejects_insufficient_benchmark_samples(self):
        with self.connect("service_role") as conn:
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    """select public.astra_record_model_resource_profile(
                       %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())""",
                    ("astra-image-test", "a" * 40,
                     "registry.example/astra@sha256:" + "b" * 64, "image",
                     8000, 2000, 12000, 2, "NVIDIA Test GPU", "550.90", "c" * 64),
                )

    def test_private_storage_bucket_is_nonpublic_and_restricts_broad_user_policies(self):
        with self.connect("service_role") as conn:
            bucket = conn.execute(
                "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'astra-generated-private'"
            ).fetchone()
            self.assertFalse(bucket["public"])
            self.assertEqual(bucket["file_size_limit"], 536870912)
            self.assertEqual(
                set(bucket["allowed_mime_types"]),
                {"image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm"},
            )
            conn.execute(
                "insert into storage.objects (bucket_id, name) values ('astra-generated-private', 'private/test.png'), ('other-bucket', 'public/test.png')"
            )
        with self.connect("authenticated", USER_A) as conn:
            rows = conn.execute("select bucket_id, name from storage.objects order by bucket_id").fetchall()
            self.assertEqual([(row["bucket_id"], row["name"]) for row in rows], [("other-bucket", "public/test.png")])
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    "insert into storage.objects (bucket_id, name) values ('astra-generated-private', 'attempt/escape.png')"
                )

    def test_idempotency_returns_same_job_and_rejects_different_payload(self):
        with self.connect("service_role") as conn:
            first = self.enqueue(conn)
            second = self.enqueue(conn)
            self.assertEqual(first["id"], second["id"])
            with self.assertRaises(psycopg.Error):
                self.enqueue(conn, request={"prompt": "Different prompt"})

    def test_active_queue_limits_and_idempotent_retry(self):
        with self.connect("service_role") as conn:
            first = self.enqueue(conn, key="request-key-0001")
            self.enqueue(conn, key="request-key-0002")
            self.assertEqual(self.enqueue(conn, key="request-key-0001")["id"], first["id"])
            with self.assertRaises(psycopg.Error):
                self.enqueue(conn, key="request-key-0003")

    def test_internal_and_public_jobs_are_separated_with_independent_user_caps(self):
        with self.connect("service_role") as conn:
            internal = conn.execute(
                "select * from public.astra_enqueue_generation_job_v2(%s, %s, %s, %s, %s, %s)",
                (USER_A, "image", "astra-image-test", Jsonb({"prompt": "internal"}), "origin-key-0001", "internal"),
            ).fetchone()
            public = conn.execute(
                "select * from public.astra_enqueue_generation_job_v2(%s, %s, %s, %s, %s, %s)",
                (USER_A, "image", "astra-image-test", Jsonb({"prompt": "public"}), "origin-key-0002", "public"),
            ).fetchone()
            self.assertEqual(internal["request_origin"], "internal")
            self.assertEqual(public["request_origin"], "public")
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    "select public.astra_enqueue_generation_job_v2(%s, %s, %s, %s, %s, %s)",
                    (USER_A, "image", "astra-image-test", Jsonb({"prompt": "public two"}), "origin-key-0003", "public"),
                )
            conn.execute(
                "select public.astra_enqueue_generation_job_v2(%s, %s, %s, %s, %s, %s)",
                (USER_A, "image", "astra-image-test", Jsonb({"prompt": "internal two"}), "origin-key-0004", "internal"),
            )
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    "select public.astra_enqueue_generation_job_v2(%s, %s, %s, %s, %s, %s)",
                    (USER_A, "image", "astra-image-test", Jsonb({"prompt": "public three"}), "origin-key-0004", "public"),
                )
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    "select public.astra_enqueue_generation_job_v2(%s, %s, %s, %s, %s, %s)",
                    (USER_A, "image", "astra-image-test", Jsonb({"prompt": "internal"}), "origin-key-0001", "public"),
                )

    def test_legacy_logical_claim_rpc_has_been_dropped(self):
        with self.connect("service_role") as conn:
            exists = conn.execute(
                "select to_regprocedure('public.astra_claim_generation_jobs_v2(text,text,integer,integer)') is not null as present"
            ).fetchone()["present"]
            self.assertFalse(exists)

    def test_worker_claims_are_strictly_scoped_to_authenticated_origin(self):
        with self.connect("service_role") as conn:
            internal = self.enqueue(conn, key="claim-internal-001", request_origin="internal")
            public = self.enqueue(conn, key="claim-public-001", request_origin="public")
            claimed_public = self.claim(conn, worker="public-worker", request_origin="public")
            self.assertEqual(claimed_public["id"], public["id"])
            self.assertEqual(claimed_public["request_origin"], "public")
            claimed_internal = self.claim(conn, worker="internal-worker", request_origin="internal")
            self.assertEqual(claimed_internal["id"], internal["id"])
            self.assertEqual(claimed_internal["request_origin"], "internal")
            with self.assertRaises(psycopg.Error):
                self.claim(conn, worker="worker", request_origin="all")

    def test_public_capacity_cannot_consume_reserved_internal_slots(self):
        with self.connect("service_role") as conn:
            conn.execute(
                "update public.astra_worker_capacity set global_slots = 3, public_slots = 1 where singleton = true"
            )
            public_one = self.enqueue(conn, user_id=USER_A, key="fair-public-0001", request_origin="public")
            public_two = self.enqueue(conn, user_id=USER_B, key="fair-public-0002", request_origin="public")
            internal_one = self.enqueue(conn, user_id=USER_A, key="fair-internal-0001", request_origin="internal")
            internal_two = self.enqueue(conn, user_id=USER_A, key="fair-internal-0002", request_origin="internal")

            claimed_public = self.claim(conn, worker="public-worker", request_origin="public")
            self.assertEqual(claimed_public["id"], public_one["id"])
            self.assertIsNone(self.claim(conn, worker="public-worker", request_origin="public"))

            claimed_internal_one = self.claim(conn, worker="internal-worker-1", request_origin="internal")
            claimed_internal_two = self.claim(conn, worker="internal-worker-2", request_origin="internal")
            self.assertEqual(claimed_internal_one["id"], internal_one["id"])
            self.assertEqual(claimed_internal_two["id"], internal_two["id"])

            # Three slots are occupied: one public and two internal. A second
            # public job remains queued and cannot take either reserved slot.
            self.assertEqual(
                conn.execute(
                    "select status from public.astra_generation_jobs where id = %s",
                    (public_two["id"],),
                ).fetchone()["status"],
                "queued",
            )
            self.assertEqual(
                conn.execute("select count(*) as n from public.astra_generation_jobs where status = 'running'").fetchone()["n"],
                3,
            )

    def test_claim_lease_heartbeat_and_expired_lease_recovery(self):
        with self.connect("service_role") as conn:
            created = self.enqueue(conn)
            claimed = self.claim(conn)
            self.assertEqual(claimed["id"], created["id"])
            self.assertEqual(claimed["status"], "running")
            self.assertEqual(claimed["attempts"], 1)
            heartbeat = conn.execute(
                "select * from public.astra_heartbeat_generation_job(%s, %s, 90)",
                (claimed["id"], claimed["lease_token"]),
            ).fetchone()
            self.assertFalse(heartbeat["cancel_requested"])
            conn.execute(
                "update public.astra_generation_jobs set lease_expires_at = now() - interval '1 second' where id = %s",
                (claimed["id"],),
            )
            self.assertIsNone(self.claim(conn))
            recovered = conn.execute(
                "select status, attempts from public.astra_generation_jobs where id = %s",
                (claimed["id"],),
            ).fetchone()
            self.assertEqual(recovered["status"], "queued")
            self.assertEqual(recovered["attempts"], 1)
            conn.execute(
                "update public.astra_generation_jobs set available_at = now() where id = %s",
                (claimed["id"],),
            )
            reclaimed = self.claim(conn)
            self.assertEqual(reclaimed["id"], created["id"])
            self.assertEqual(reclaimed["attempts"], 2)
            self.assertNotEqual(reclaimed["lease_token"], claimed["lease_token"])

    def test_successful_completion_checks_metadata_and_terminal_state(self):
        with self.connect("service_role") as conn:
            self.enqueue(conn)
            claimed = self.claim(conn)
            asset = {
                "asset_id": ASSET_ID, "sha256": "a" * 64, "mime_type": "image/png",
                "size_bytes": 2048, "width": 512, "height": 512,
                "storage_path": f"{USER_A}/{claimed['id']}/{ASSET_ID}.png",
            }
            result = conn.execute(
                "select public.astra_complete_generation_job(%s, %s, %s) as completed",
                (claimed["id"], claimed["lease_token"], Jsonb(asset)),
            ).fetchone()
            self.assertTrue(result["completed"])
            job = conn.execute("select * from public.astra_generation_jobs where id = %s", (claimed["id"],)).fetchone()
            self.assertEqual(job["status"], "succeeded")
            self.assertEqual(job["output_asset"]["storage_path"], f"{USER_A}/{claimed['id']}/{ASSET_ID}.png")
            self.assertIsNotNone(job["completed_at"])
            self.assertFalse(conn.execute(
                "select public.astra_complete_generation_job(%s, %s, %s) as completed",
                (claimed["id"], claimed["lease_token"], Jsonb(asset)),
            ).fetchone()["completed"])

    def test_invalid_video_duration_is_rejected(self):
        with self.connect("service_role") as conn:
            self.enqueue(conn, modality="video")
            claimed = self.claim(conn)
            asset = {
                "asset_id": ASSET_ID, "sha256": "b" * 64, "mime_type": "video/mp4",
                "size_bytes": 2048, "width": 640, "height": 360, "duration_ms": 120001,
                "storage_path": f"{USER_A}/{claimed['id']}/{ASSET_ID}.mp4",
            }
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    "select public.astra_complete_generation_job(%s, %s, %s)",
                    (claimed["id"], claimed["lease_token"], Jsonb(asset)),
                )

    def test_completion_rejects_storage_path_for_another_owner_or_job(self):
        with self.connect("service_role") as conn:
            self.enqueue(conn)
            claimed = self.claim(conn)
            asset = {
                "asset_id": ASSET_ID, "sha256": "a" * 64, "mime_type": "image/png",
                "size_bytes": 2048, "width": 512, "height": 512,
                "storage_path": f"{USER_B}/{claimed['id']}/{ASSET_ID}.png",
            }
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    "select public.astra_complete_generation_job(%s, %s, %s)",
                    (claimed["id"], claimed["lease_token"], Jsonb(asset)),
                )

    def test_retryable_failure_requeues_and_final_failure_terminates(self):
        with self.connect("service_role") as conn:
            self.enqueue(conn)
            first = self.claim(conn)
            status = conn.execute(
                "select public.astra_fail_generation_job(%s, %s, %s, true) as status",
                (first["id"], first["lease_token"], "MODEL_TIMEOUT"),
            ).fetchone()["status"]
            self.assertEqual(status, "queued")
            conn.execute("update public.astra_generation_jobs set available_at = now()")
            second = self.claim(conn)
            status = conn.execute(
                "select public.astra_fail_generation_job(%s, %s, %s, false) as status",
                (second["id"], second["lease_token"], "MODEL_FAILED"),
            ).fetchone()["status"]
            self.assertEqual(status, "failed")

    def test_rls_and_user_cancellation_are_owner_scoped(self):
        with self.connect("service_role") as conn:
            own = self.enqueue(conn, user_id=USER_A, key="request-key-a001")
            other = self.enqueue(conn, user_id=USER_B, key="request-key-b001")

        with self.connect("authenticated", USER_A) as conn:
            rows = conn.execute("select id from public.astra_generation_jobs").fetchall()
            self.assertEqual([row["id"] for row in rows], [own["id"]])
            with self.assertRaises(psycopg.Error):
                conn.execute("select public.astra_cancel_generation_job(%s)", (other["id"],))
            result = conn.execute(
                "select public.astra_cancel_generation_job(%s) as status", (own["id"],)
            ).fetchone()["status"]
            self.assertEqual(result, "cancelled")

    def test_running_cancel_is_cooperative(self):
        with self.connect("service_role") as conn:
            self.enqueue(conn)
            claimed = self.claim(conn)
        with self.connect("authenticated", USER_A) as conn:
            result = conn.execute(
                "select public.astra_cancel_generation_job(%s) as status", (claimed["id"],)
            ).fetchone()["status"]
            self.assertEqual(result, "cancellation_requested")
        with self.connect("service_role") as conn:
            heartbeat = conn.execute(
                "select * from public.astra_heartbeat_generation_job(%s, %s, 90)",
                (claimed["id"], claimed["lease_token"]),
            ).fetchone()
            self.assertTrue(heartbeat["cancel_requested"])
            status = conn.execute(
                "select public.astra_fail_generation_job(%s, %s, %s, false) as status",
                (claimed["id"], claimed["lease_token"], "CANCELLED_BY_USER"),
            ).fetchone()["status"]
            self.assertEqual(status, "cancelled")

    def test_launch_intent_is_idempotent_and_requires_confirmed_container_stop(self):
        host_id, gpu_uuids, _ = self.register_gpu_fleet_for_test(1)
        with self.connect("service_role") as conn:
            self.enqueue_gpu_job(conn, key="gpu-launch-intent-0001")
            claimed = self.claim_on_gpu(conn, "launch-worker", host_id, gpu_uuids[0])
            reservation_id = claimed["gpu_reservation_id"]

            first = conn.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (claimed["id"], claimed["lease_token"], reservation_id,
                 "launch-worker", host_id, gpu_uuids[0]),
            ).fetchone()
            second = conn.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (claimed["id"], claimed["lease_token"], reservation_id,
                 "launch-worker", host_id, gpu_uuids[0]),
            ).fetchone()
            self.assertEqual(first["launch_intent_nonce"], second["launch_intent_nonce"])

            container_id = "a" * 64
            running = conn.execute(
                """select public.astra_mark_gpu_container_running(%s, %s, %s, %s, %s) as ok""",
                (claimed["id"], claimed["lease_token"], reservation_id,
                 first["launch_intent_nonce"], container_id),
            ).fetchone()["ok"]
            self.assertTrue(running)
            self.assertTrue(conn.execute(
                """select public.astra_mark_gpu_container_running(%s, %s, %s, %s, %s) as ok""",
                (claimed["id"], claimed["lease_token"], reservation_id,
                 first["launch_intent_nonce"], container_id),
            ).fetchone()["ok"])

            with self.assertRaises(psycopg.Error):
                conn.execute(
                    "update public.astra_generation_jobs set status = 'queued', lease_token = null, lease_expires_at = null where id = %s",
                    (claimed["id"],),
                )
            job = conn.execute(
                "select status, lease_token from public.astra_generation_jobs where id = %s",
                (claimed["id"],),
            ).fetchone()
            self.assertEqual(job["status"], "running")
            self.assertEqual(job["lease_token"], claimed["lease_token"])

            stopped = conn.execute(
                """select public.astra_mark_gpu_container_stopped(%s, %s, %s, %s, %s) as ok""",
                (claimed["id"], claimed["lease_token"], reservation_id,
                 first["launch_intent_nonce"], container_id),
            ).fetchone()["ok"]
            self.assertTrue(stopped)
            status = conn.execute(
                "select public.astra_fail_generation_job(%s, %s, %s, true) as status",
                (claimed["id"], claimed["lease_token"], "MODEL_TIMEOUT"),
            ).fetchone()["status"]
            self.assertEqual(status, "queued")
            with self.connect() as admin:
                reservation = admin.execute(
                    "select launch_state, released_at, release_reason from public.astra_gpu_reservations where id = %s",
                    (reservation_id,),
                ).fetchone()
            self.assertEqual(reservation["launch_state"], "stopped")
            self.assertIsNotNone(reservation["released_at"])
            self.assertEqual(reservation["release_reason"], "failed")

    def test_expired_launch_intent_requires_host_revocation_before_release(self):
        host_id, gpu_uuids, _ = self.register_gpu_fleet_for_test(1)
        with self.connect("service_role") as conn:
            self.enqueue_gpu_job(conn, key="gpu-launch-revoke-0001")
            claimed = self.claim_on_gpu(conn, "revoke-worker", host_id, gpu_uuids[0])
            reservation_id = claimed["gpu_reservation_id"]
            intent = conn.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (claimed["id"], claimed["lease_token"], reservation_id,
                 "revoke-worker", host_id, gpu_uuids[0]),
            ).fetchone()
            with self.connect() as admin:
                admin.execute(
                    "update public.astra_gpu_reservations set launch_intent_expires_at = now() - interval '1 second' where id = %s",
                    (reservation_id,),
                )
            candidates = conn.execute(
                "select * from public.astra_list_gpu_launch_intent_candidates(%s)",
                (host_id,),
            ).fetchall()
            self.assertEqual([row["reservation_id"] for row in candidates], [reservation_id])
            revoked = conn.execute(
                "select public.astra_revoke_abandoned_gpu_launch_intent(%s, %s, %s, %s) as ok",
                (host_id, gpu_uuids[0], reservation_id, intent["launch_intent_nonce"]),
            ).fetchone()["ok"]
            self.assertTrue(revoked)
            job = conn.execute(
                "select status, lease_token from public.astra_generation_jobs where id = %s",
                (claimed["id"],),
            ).fetchone()
            self.assertEqual(job["status"], "queued")
            self.assertIsNone(job["lease_token"])
            with self.connect() as admin:
                reservation = admin.execute(
                    "select launch_state, released_at, release_reason from public.astra_gpu_reservations where id = %s",
                    (reservation_id,),
                ).fetchone()
            self.assertEqual(reservation["launch_state"], "revoked")
            self.assertIsNotNone(reservation["released_at"])
            self.assertEqual(reservation["release_reason"], "failed")

    def test_two_workers_claim_distinct_jobs_concurrently(self):
        with self.connect("service_role") as conn:
            self.enqueue(conn, key="request-key-0001")
            self.enqueue(conn, key="request-key-0002")

        def claim_for(worker):
            with self.connect("service_role") as conn:
                row = self.claim(conn, worker)
                return row["id"] if row else None

        with ThreadPoolExecutor(max_workers=2) as pool:
            ids = list(pool.map(claim_for, ["worker-one", "worker-two"]))
        self.assertEqual(len(set(ids)), 2)
        self.assertTrue(all(isinstance(value, UUID) for value in ids))


    def test_launch_intent_blocks_lease_reaper_until_host_revokes_expired_intent(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        with self.connect("service_role") as service:
            self.enqueue_gpu_job(service, key="gpu-launch-fence-job-0001")
            claimed = self.claim_on_gpu(service, "gpu-launch-fence-worker", host_id, gpu_uuid)
            intent = service.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    "gpu-launch-fence-worker", host_id, gpu_uuid,
                ),
            ).fetchone()
            self.assertIsNotNone(intent["launch_intent_nonce"])

        # Direct table inspection/mutation uses the test administrator, not
        # service_role: production intentionally has no table grants.
        with self.connect() as admin:
            admin.execute(
                """update public.astra_gpu_reservations
                   set launch_intent_expires_at = now() - interval '1 second'
                   where id = %s""",
                (claimed["gpu_reservation_id"],),
            )
            with self.assertRaises(psycopg.Error):
                admin.execute(
                    """update public.astra_generation_jobs
                       set lease_expires_at = now() - interval '1 second'
                       where id = %s""",
                    (claimed["id"],),
                )
            held = admin.execute(
                """select r.released_at, r.launch_state, j.status
                   from public.astra_gpu_reservations r
                   join public.astra_generation_jobs j on j.id = r.job_id
                   where r.id = %s""",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
            self.assertIsNone(held["released_at"])
            self.assertEqual(held["launch_state"], "launch_pending")
            self.assertEqual(held["status"], "running")

        with self.connect("service_role") as service:
            candidates = service.execute(
                "select * from public.astra_list_gpu_launch_intent_candidates(%s)",
                (host_id,),
            ).fetchall()
            self.assertEqual(len(candidates), 1)
            self.assertTrue(service.execute(
                """select public.astra_revoke_abandoned_gpu_launch_intent(%s, %s, %s, %s) as ok""",
                (host_id, gpu_uuid, claimed["gpu_reservation_id"], intent["launch_intent_nonce"]),
            ).fetchone()["ok"])
            with self.assertRaises(psycopg.Error):
                service.execute(
                    """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                    (
                        claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                        "gpu-launch-fence-worker", host_id, gpu_uuid,
                    ),
                )

        with self.connect() as admin:
            final = admin.execute(
                """select r.released_at, r.release_reason, r.launch_state, j.status, j.lease_token
                   from public.astra_gpu_reservations r
                   join public.astra_generation_jobs j on j.id = r.job_id
                   where r.id = %s""",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
            self.assertIsNotNone(final["released_at"])
            self.assertEqual(final["release_reason"], "failed")
            self.assertEqual(final["launch_state"], "revoked")
            self.assertEqual(final["status"], "queued")
            self.assertIsNone(final["lease_token"])
            device = admin.execute(
                "select quarantined_until is null as available from public.astra_gpu_devices where id = %s",
                (device_id,),
            ).fetchone()
        self.assertTrue(device["available"])

    def test_launch_intent_is_bound_to_exact_worker_host_gpu_and_lease(self):
        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        with self.connect("service_role") as conn:
            self.enqueue_gpu_job(conn, key="gpu-launch-fence-identity-0001")
            claimed = self.claim_on_gpu(conn, "gpu-launch-fence-worker", host_id, gpu_uuid)
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                    (
                        claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                        "gpu-launch-fence-worker", "different-host", gpu_uuid,
                    ),
                )
            with self.assertRaises(psycopg.Error):
                conn.execute(
                    """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                    (
                        claimed["id"], "99999999-9999-4999-8999-999999999999",
                        claimed["gpu_reservation_id"], "gpu-launch-fence-worker", host_id, gpu_uuid,
                    ),
                )
        with self.connect() as admin:
            row = admin.execute(
                "select launch_state from public.astra_gpu_reservations where id = %s",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
        self.assertEqual(row["launch_state"], "not_started")

    def test_stopped_launch_intent_lease_expiry_quarantines_then_host_confirmation_clears_gpu(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        container_id = "a" * 64
        with self.connect("service_role") as service:
            self.enqueue_gpu_job(service, key="gpu-launch-stopped-expiry-0001")
            claimed = self.claim_on_gpu(service, "gpu-launch-stopped-worker", host_id, gpu_uuid)
            intent = service.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    "gpu-launch-stopped-worker", host_id, gpu_uuid,
                ),
            ).fetchone()
            nonce = intent["launch_intent_nonce"]
            self.assertTrue(service.execute(
                """select public.astra_mark_gpu_container_running(%s, %s, %s, %s, %s) as ok""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    nonce, container_id,
                ),
            ).fetchone()["ok"])
            self.assertTrue(service.execute(
                """select public.astra_mark_gpu_container_stopped(%s, %s, %s, %s, %s) as ok""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    nonce, container_id,
                ),
            ).fetchone()["ok"])

        with self.connect() as admin:
            admin.execute(
                """update public.astra_generation_jobs
                   set lease_expires_at = now() - interval '1 second'
                   where id = %s""",
                (claimed["id"],),
            )
            state = admin.execute(
                """select r.release_reason, r.launch_state, d.quarantined_until::text as quarantine
                   from public.astra_gpu_reservations r
                   join public.astra_gpu_devices d on d.id = r.gpu_device_id
                   where r.id = %s""",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
            self.assertEqual(state["release_reason"], "lease_expired")
            self.assertEqual(state["launch_state"], "stopped")
            self.assertEqual(state["quarantine"], "infinity")

        with self.connect("service_role") as service:
            candidates = service.execute(
                "select * from public.astra_list_gpu_reconciliation_candidates(%s)",
                (host_id,),
            ).fetchall()
            self.assertEqual(len(candidates), 1)
            self.assertTrue(service.execute(
                """select public.astra_confirm_gpu_sandbox_stopped(%s, %s, %s) as ok""",
                (host_id, gpu_uuid, claimed["gpu_reservation_id"]),
            ).fetchone()["ok"])

        with self.connect() as admin:
            device = admin.execute(
                "select quarantined_until is null as available from public.astra_gpu_devices where id = %s",
                (device_id,),
            ).fetchone()
        self.assertTrue(device["available"])

    def test_expired_launch_intent_does_not_abort_unrelated_gpu_claims(self):
        host_id, gpu_uuids, _ = self.register_gpu_fleet_for_test(2)
        with self.connect("service_role") as service:
            self.enqueue_gpu_job(service, key="gpu-expired-intent-blocker-0001")
            self.enqueue_gpu_job(service, key="gpu-unrelated-claim-0002")
            stale = self.claim_on_gpu(service, "gpu-stale-launch-worker", host_id, gpu_uuids[0])
            intent = service.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (
                    stale["id"], stale["lease_token"], stale["gpu_reservation_id"],
                    "gpu-stale-launch-worker", host_id, gpu_uuids[0],
                ),
            ).fetchone()

        with self.connect() as admin:
            admin.execute(
                """update public.astra_gpu_reservations
                   set launch_intent_expires_at = now() - interval '1 second'
                   where id = %s""",
                (stale["gpu_reservation_id"],),
            )

        with self.connect("service_role") as service:
            unrelated = self.claim_on_gpu(service, "gpu-unrelated-worker", host_id, gpu_uuids[1])
            self.assertIsNotNone(unrelated)
            self.assertNotEqual(unrelated["id"], stale["id"])
            self.assertTrue(service.execute(
                """select public.astra_revoke_abandoned_gpu_launch_intent(%s, %s, %s, %s) as ok""",
                (host_id, gpu_uuids[0], stale["gpu_reservation_id"], intent["launch_intent_nonce"]),
            ).fetchone()["ok"])

    def test_concurrent_begin_requests_reuse_one_exact_launch_nonce(self):
        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        with self.connect("service_role") as service:
            self.enqueue_gpu_job(service, key="gpu-launch-idempotency-0001")
            claimed = self.claim_on_gpu(service, "gpu-launch-idempotency-worker", host_id, gpu_uuid)

        def begin():
            with self.connect("service_role") as service:
                row = service.execute(
                    """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                    (
                        claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                        "gpu-launch-idempotency-worker", host_id, gpu_uuid,
                    ),
                ).fetchone()
                return row["launch_intent_nonce"]

        with ThreadPoolExecutor(max_workers=2) as pool:
            nonces = list(pool.map(lambda _: begin(), range(2)))
        self.assertEqual(nonces[0], nonces[1])
        with self.connect() as admin:
            row = admin.execute(
                "select launch_state, launch_intent_nonce from public.astra_gpu_reservations where id = %s",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
        self.assertEqual(row["launch_state"], "launch_pending")
        self.assertEqual(str(row["launch_intent_nonce"]), str(nonces[0]))

    def test_confirmed_prelaunch_abort_atomically_releases_reservation_and_requeues_job(self):
        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        with self.connect("service_role") as service:
            self.enqueue_gpu_job(service, key="gpu-launch-abort-atomic-0001")
            claimed = self.claim_on_gpu(service, "gpu-launch-abort-worker", host_id, gpu_uuid)
            intent = service.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    "gpu-launch-abort-worker", host_id, gpu_uuid,
                ),
            ).fetchone()
            self.assertTrue(service.execute(
                """select public.astra_abort_gpu_launch_intent(%s, %s, %s, %s) as ok""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    intent["launch_intent_nonce"],
                ),
            ).fetchone()["ok"])
            # Retrying the exact committed abort is safe after a lost HTTP response.
            self.assertTrue(service.execute(
                """select public.astra_abort_gpu_launch_intent(%s, %s, %s, %s) as ok""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    intent["launch_intent_nonce"],
                ),
            ).fetchone()["ok"])

        with self.connect() as admin:
            row = admin.execute(
                """select r.launch_state, r.released_at, r.release_reason,
                          j.status, j.lease_token, j.last_error_code
                   from public.astra_gpu_reservations r
                   join public.astra_generation_jobs j on j.id = r.job_id
                   where r.id = %s""",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
        self.assertEqual(row["launch_state"], "revoked")
        self.assertIsNotNone(row["released_at"])
        self.assertEqual(row["release_reason"], "failed")
        self.assertEqual(row["status"], "queued")
        self.assertIsNone(row["lease_token"])
        self.assertEqual(row["last_error_code"], "GPU_LAUNCH_ABORTED")

    def test_expired_active_launch_revocation_atomically_clears_quarantine(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        with self.connect("service_role") as service:
            self.enqueue_gpu_job(service, key="gpu-active-expired-revoke-0001")
            claimed = self.claim_on_gpu(service, "gpu-active-expired-worker", host_id, gpu_uuid)
            intent = service.execute(
                """select * from public.astra_begin_gpu_launch_intent(%s, %s, %s, %s, %s, %s)""",
                (
                    claimed["id"], claimed["lease_token"], claimed["gpu_reservation_id"],
                    "gpu-active-expired-worker", host_id, gpu_uuid,
                ),
            ).fetchone()

        # Simulate wall-clock lease expiry without waiting for the 90-second
        # test lease; the real trigger guard is covered by the adjacent test.
        with self.connect() as admin:
            admin.execute("set session_replication_role = replica")
            try:
                admin.execute(
                    """update public.astra_generation_jobs
                       set lease_expires_at = now() - interval '1 second'
                       where id = %s""",
                    (claimed["id"],),
                )
            finally:
                admin.execute("set session_replication_role = origin")

        with self.connect("service_role") as service:
            self.assertTrue(service.execute(
                """select public.astra_revoke_abandoned_gpu_launch_intent(%s, %s, %s, %s) as ok""",
                (host_id, gpu_uuid, claimed["gpu_reservation_id"], intent["launch_intent_nonce"]),
            ).fetchone()["ok"])

        with self.connect() as admin:
            row = admin.execute(
                """select r.launch_state, r.release_reason, r.released_at,
                          r.sandbox_stopped_at, d.quarantined_until is null as available
                   from public.astra_gpu_reservations r
                   join public.astra_gpu_devices d on d.id = r.gpu_device_id
                   where r.id = %s""",
                (claimed["gpu_reservation_id"],),
            ).fetchone()
        self.assertEqual(row["launch_state"], "revoked")
        self.assertEqual(row["release_reason"], "lease_expired")
        self.assertIsNotNone(row["released_at"])
        self.assertIsNotNone(row["sandbox_stopped_at"])
        self.assertTrue(row["available"])


    def _issue_ephemeral_worker_code(self, host_id, gpu_uuid, origin="internal"):
        with self.connect("service_role") as service:
            return service.execute(
                """select public.astra_create_worker_enrollment_code(%s, %s, %s, %s) as code""",
                (host_id, gpu_uuid, 600, origin),
            ).fetchone()["code"]

    def _redeem_ephemeral_worker_code(self, code, gpu_uuid, token, nonce):
        import hashlib
        with self.connect("service_role") as service:
            return service.execute(
                """select * from public.astra_enroll_ephemeral_worker(%s, %s, %s, %s, %s)""",
                (
                    hashlib.sha256(code.encode("utf-8")).hexdigest(),
                    hashlib.sha256(token.encode("utf-8")).hexdigest(),
                    nonce,
                    gpu_uuid,
                    "postgres-integration-test",
                ),
            ).fetchall()

    def _authenticate_ephemeral_worker(self, token):
        import hashlib
        with self.connect("service_role") as service:
            return service.execute(
                "select * from public.astra_authenticate_ephemeral_worker(%s)",
                (hashlib.sha256(token.encode("utf-8")).hexdigest(),),
            ).fetchall()

    def test_ephemeral_worker_enrollment_is_single_use_and_stores_only_hashes(self):
        import hashlib
        from uuid import uuid4

        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        code = self._issue_ephemeral_worker_code(host_id, gpu_uuid)
        self.assertRegex(code, r"^[0-9a-f]{64}$")
        with self.connect() as admin:
            stored = admin.execute(
                "select code_hash, used_at from public.astra_worker_enrollment_codes"
            ).fetchone()
        self.assertEqual(stored["code_hash"], hashlib.sha256(code.encode()).hexdigest())
        self.assertIsNone(stored["used_at"])
        self.assertNotEqual(stored["code_hash"], code)

        token = "integration-session-token-" + ("a" * 48)
        nonce = str(uuid4())
        enrolled = self._redeem_ephemeral_worker_code(code, gpu_uuid, token, nonce)
        self.assertEqual(len(enrolled), 1)
        self.assertEqual(enrolled[0]["host_id"], host_id)
        self.assertEqual(enrolled[0]["gpu_uuid"], gpu_uuid)

        with self.connect() as admin:
            session = admin.execute(
                "select session_token_hash, session_nonce from public.astra_ephemeral_worker_sessions"
            ).fetchone()
            code_row = admin.execute(
                "select used_at from public.astra_worker_enrollment_codes"
            ).fetchone()
        self.assertEqual(session["session_token_hash"], hashlib.sha256(token.encode()).hexdigest())
        self.assertNotEqual(session["session_token_hash"], token)
        self.assertEqual(str(session["session_nonce"]), nonce)
        self.assertIsNotNone(code_row["used_at"])
        self.assertEqual(self._redeem_ephemeral_worker_code(code, gpu_uuid, "second-" + token, str(uuid4())), [])

    def test_ephemeral_worker_auth_requires_heartbeat_and_preserves_assigned_origin(self):
        from uuid import uuid4

        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        code = self._issue_ephemeral_worker_code(host_id, gpu_uuid, origin="public")
        token = "public-session-token-" + ("b" * 48)
        nonce = str(uuid4())
        self.assertEqual(len(self._redeem_ephemeral_worker_code(code, gpu_uuid, token, nonce)), 1)
        self.assertEqual(self._authenticate_ephemeral_worker(token), [])

        import hashlib
        with self.connect("service_role") as service:
            heartbeat = service.execute(
                "select * from public.astra_worker_presence_heartbeat(%s, %s)",
                (hashlib.sha256(token.encode()).hexdigest(), nonce),
            ).fetchall()
            self.assertEqual(len(heartbeat), 1)
            auth = service.execute(
                "select * from public.astra_authenticate_ephemeral_worker(%s)",
                (hashlib.sha256(token.encode()).hexdigest(),),
            ).fetchall()
            self.assertEqual(len(auth), 1)
            self.assertEqual(auth[0]["request_origin"], "public")
            self.assertEqual(auth[0]["host_id"], host_id)
            self.assertEqual(auth[0]["gpu_uuid"], gpu_uuid)
            presence = service.execute(
                "select * from public.astra_get_ephemeral_worker_presence(%s)",
                (host_id,),
            ).fetchone()
        self.assertTrue(presence["is_online"])

    def test_ephemeral_worker_auth_rechecks_gpu_approval_and_freshness(self):
        from uuid import uuid4

        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        code = self._issue_ephemeral_worker_code(host_id, gpu_uuid)
        token = "gpu-recheck-session-" + ("c" * 48)
        nonce = str(uuid4())
        self.assertEqual(len(self._redeem_ephemeral_worker_code(code, gpu_uuid, token, nonce)), 1)
        import hashlib
        with self.connect("service_role") as service:
            service.execute(
                "select * from public.astra_worker_presence_heartbeat(%s, %s)",
                (hashlib.sha256(token.encode()).hexdigest(), nonce),
            )
        self.assertEqual(len(self._authenticate_ephemeral_worker(token)), 1)

        with self.connect() as admin:
            admin.execute("update public.astra_gpu_devices set enabled = false where id = %s", (device_id,))
        self.assertEqual(self._authenticate_ephemeral_worker(token), [])

        with self.connect() as admin:
            admin.execute(
                """update public.astra_gpu_devices
                   set enabled = true, observed_at = now() - interval '31 seconds'
                   where id = %s""",
                (device_id,),
            )
        self.assertEqual(self._authenticate_ephemeral_worker(token), [])

        with self.connect() as admin:
            admin.execute(
                """update public.astra_gpu_devices
                   set observed_at = now(), quarantined_until = now() + interval '1 hour'
                   where id = %s""",
                (device_id,),
            )
        self.assertEqual(self._authenticate_ephemeral_worker(token), [])

    def test_ephemeral_worker_enrollment_rechecks_gpu_before_consuming_code(self):
        host_id, gpu_uuid, device_id = self.register_gpu_for_test()
        code = self._issue_ephemeral_worker_code(host_id, gpu_uuid)
        with self.connect() as admin:
            admin.execute("update public.astra_gpu_devices set enabled = false where id = %s", (device_id,))
        self.assertEqual(
            self._redeem_ephemeral_worker_code(
                code, gpu_uuid, "approval-recheck-token-" + ("d" * 40),
                "77777777-7777-4777-8777-777777777777",
            ),
            [],
        )
        with self.connect() as admin:
            row = admin.execute(
                "select used_at from public.astra_worker_enrollment_codes"
            ).fetchone()
        self.assertIsNone(row["used_at"])

    def test_ephemeral_worker_session_expiry_and_revocation_are_enforced(self):
        from uuid import uuid4
        import hashlib

        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        code = self._issue_ephemeral_worker_code(host_id, gpu_uuid)
        token = "expiry-session-token-" + ("e" * 48)
        nonce = str(uuid4())
        self.assertEqual(len(self._redeem_ephemeral_worker_code(code, gpu_uuid, token, nonce)), 1)
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        with self.connect("service_role") as service:
            service.execute(
                "select * from public.astra_worker_presence_heartbeat(%s, %s)",
                (token_hash, nonce),
            )
        self.assertEqual(len(self._authenticate_ephemeral_worker(token)), 1)

        with self.connect() as admin:
            admin.execute(
                "update public.astra_ephemeral_worker_sessions set expires_at = now() - interval '1 second'"
            )
        with self.connect("service_role") as service:
            self.assertEqual(
                service.execute(
                    "select * from public.astra_worker_presence_heartbeat(%s, %s)",
                    (token_hash, nonce),
                ).fetchall(),
                [],
            )
        self.assertEqual(self._authenticate_ephemeral_worker(token), [])

        # A separate live session must also stop authenticating immediately
        # after explicit revocation, even if its last heartbeat is still fresh.
        revoked_code = self._issue_ephemeral_worker_code(host_id, gpu_uuid)
        revoked_token = "revoked-session-token-" + ("g" * 48)
        revoked_nonce = str(uuid4())
        self.assertEqual(
            len(self._redeem_ephemeral_worker_code(revoked_code, gpu_uuid, revoked_token, revoked_nonce)),
            1,
        )
        revoked_hash = hashlib.sha256(revoked_token.encode()).hexdigest()
        with self.connect("service_role") as service:
            service.execute(
                "select * from public.astra_worker_presence_heartbeat(%s, %s)",
                (revoked_hash, revoked_nonce),
            )
        self.assertEqual(len(self._authenticate_ephemeral_worker(revoked_token)), 1)
        with self.connect() as admin:
            admin.execute(
                "update public.astra_ephemeral_worker_sessions set revoked_at = now() where session_token_hash = %s",
                (revoked_hash,),
            )
        self.assertEqual(self._authenticate_ephemeral_worker(revoked_token), [])
        with self.connect("service_role") as service:
            self.assertEqual(
                service.execute(
                    "select * from public.astra_worker_presence_heartbeat(%s, %s)",
                    (revoked_hash, revoked_nonce),
                ).fetchall(),
                [],
            )

    def test_ephemeral_worker_redemption_is_atomic_under_concurrent_replay(self):
        from concurrent.futures import ThreadPoolExecutor
        from uuid import uuid4

        host_id, gpu_uuid, _ = self.register_gpu_for_test()
        code = self._issue_ephemeral_worker_code(host_id, gpu_uuid)

        def redeem(index):
            token = "parallel-session-" + str(index) + ("f" * 40)
            return self._redeem_ephemeral_worker_code(code, gpu_uuid, token, str(uuid4()))

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(redeem, (1, 2)))
        self.assertEqual(sum(len(result) for result in results), 1)
        with self.connect() as admin:
            self.assertEqual(
                admin.execute("select count(*) as n from public.astra_ephemeral_worker_sessions").fetchone()["n"],
                1,
            )

    def test_ephemeral_worker_presence_rpcs_are_service_role_only(self):
        signatures = [
            "public.astra_create_worker_enrollment_code(text,text,integer)",
            "public.astra_create_worker_enrollment_code(text,text,integer,text)",
            "public.astra_enroll_ephemeral_worker(text,text,uuid,text,text)",
            "public.astra_worker_presence_heartbeat(text,uuid)",
            "public.astra_get_ephemeral_worker_presence(text)",
            "public.astra_authenticate_ephemeral_worker(text)",
        ]
        with self.connect() as admin:
            for signature in signatures:
                self.assertTrue(admin.execute(
                    "select has_function_privilege('service_role', %s, 'EXECUTE') as allowed",
                    (signature,),
                ).fetchone()["allowed"], signature)
                for role in ("anon", "authenticated"):
                    self.assertFalse(admin.execute(
                        "select has_function_privilege(%s, %s, 'EXECUTE') as allowed",
                        (role, signature),
                    ).fetchone()["allowed"], f"{role} unexpectedly has EXECUTE on {signature}")

if __name__ == "__main__":
    unittest.main()
