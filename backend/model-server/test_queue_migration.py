from pathlib import Path
import unittest


MIGRATION = Path(__file__).resolve().parents[1] / "migrations" / "0010_astra_generation_jobs.sql"


class QueueMigrationContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = MIGRATION.read_text(encoding="utf-8").lower()
        cls.storage_sql = (MIGRATION.parent / "0011_astra_private_generated_assets.sql").read_text(encoding="utf-8").lower()
        cls.access_sql = (MIGRATION.parent / "0012_astra_job_access_modes.sql").read_text(encoding="utf-8").lower()
        cls.worker_claim_sql = (MIGRATION.parent / "0013_astra_origin_scoped_worker_claims.sql").read_text(encoding="utf-8").lower()
        cls.capacity_sql = (MIGRATION.parent / "0014_astra_worker_capacity_fairness.sql").read_text(encoding="utf-8").lower()
        cls.gpu_sql = (MIGRATION.parent / "0015_astra_gpu_resource_registry.sql").read_text(encoding="utf-8").lower()
        cls.gpu_reservation_sql = (MIGRATION.parent / "0016_astra_gpu_atomic_reservations.sql").read_text(encoding="utf-8").lower()
        cls.gpu_quarantine_sql = (MIGRATION.parent / "0017_astra_gpu_crash_quarantine.sql").read_text(encoding="utf-8").lower()
        cls.gpu_reconcile_sql = (MIGRATION.parent / "0018_astra_gpu_host_reconciliation.sql").read_text(encoding="utf-8").lower()
        cls.claim_retirement_sql = (MIGRATION.parent / "0019_retire_logical_only_worker_claims.sql").read_text(encoding="utf-8").lower()
        cls.claim_drop_sql = (MIGRATION.parent / "0020_drop_logical_only_worker_claims.sql").read_text(encoding="utf-8").lower()
        cls.launch_intent_sql = (MIGRATION.parent / "0021_astra_gpu_launch_intents.sql").read_text(encoding="utf-8").lower()

    def test_private_table_has_owner_scoped_rls(self):
        self.assertIn("alter table public.astra_generation_jobs enable row level security", self.sql)
        self.assertIn("auth.uid() = user_id", self.sql)
        self.assertIn("grant select on public.astra_generation_jobs to authenticated", self.sql)
        self.assertIn("revoke all on public.astra_generation_jobs from anon, authenticated", self.sql)

    def test_worker_rpcs_are_service_role_only(self):
        for function in (
            "astra_enqueue_generation_job",
            "astra_claim_generation_jobs",
            "astra_heartbeat_generation_job",
            "astra_complete_generation_job",
            "astra_fail_generation_job",
        ):
            self.assertIn("function public." + function, self.sql)
            self.assertIn("to service_role", self.sql)
        self.assertIn("from public, anon, authenticated", self.sql)

    def test_claim_uses_atomic_skip_locked(self):
        self.assertIn("for update skip locked", self.sql)
        self.assertIn("lease_expires_at", self.sql)
        self.assertIn("lease_token", self.sql)

    def test_queue_admission_is_bounded_and_idempotent(self):
        self.assertIn(">= 2", self.sql)
        self.assertIn(">= 100", self.sql)
        self.assertIn("unique (user_id, idempotency_key)", self.sql)
        self.assertIn("idempotency key was already used for a different request", self.sql)

    def test_user_cancel_is_authenticated_and_owner_scoped(self):
        self.assertIn("function public.astra_cancel_generation_job", self.sql)
        self.assertIn("if auth.uid() is null", self.sql)
        self.assertIn("user_id = auth.uid()", self.sql)
        self.assertIn("to authenticated", self.sql)

    def test_output_metadata_has_size_and_dimension_bounds(self):
        self.assertIn("536870912", self.sql)
        self.assertIn("16384", self.sql)
        self.assertIn("100000000", self.sql)
        self.assertIn("120000", self.sql)
        self.assertIn("'storage_path'", self.sql)
        self.assertIn("v_job.user_id::text", self.sql)
        self.assertIn("p_job_id::text", self.sql)

    def test_job_access_modes_are_explicit_and_server_only(self):
        self.assertIn("add column if not exists request_origin", self.access_sql)
        self.assertIn("request_origin in ('internal', 'public')", self.access_sql)
        self.assertIn("astra_enqueue_generation_job_v2", self.access_sql)
        self.assertIn("p_request_origin text", self.access_sql)
        self.assertIn("v_job.request_origin <> p_request_origin", self.access_sql)
        self.assertIn("p_request_origin = 'public' then 1 else 2", self.access_sql)
        self.assertIn("from public, anon, authenticated", self.access_sql)
        self.assertIn("to service_role", self.access_sql)

    def test_worker_claim_rpc_is_origin_scoped_and_replaces_global_claim(self):
        self.assertIn("astra_claim_generation_jobs_v2", self.worker_claim_sql)
        self.assertIn("p_request_origin text", self.worker_claim_sql)
        self.assertIn("request_origin = p_request_origin", self.worker_claim_sql)
        self.assertIn("from public, anon, authenticated", self.worker_claim_sql)
        self.assertIn("to service_role", self.worker_claim_sql)
        self.assertIn("drop function if exists public.astra_claim_generation_jobs", self.worker_claim_sql)

    def test_worker_capacity_has_reserved_internal_slots_and_atomic_accounting(self):
        self.assertIn("astra_worker_capacity", self.capacity_sql)
        self.assertIn("global_slots integer not null default 4", self.capacity_sql)
        self.assertIn("public_slots integer not null default 2", self.capacity_sql)
        self.assertIn("public_slots < global_slots", self.capacity_sql)
        self.assertIn("pg_advisory_xact_lock(0, 10011)", self.capacity_sql)
        self.assertIn("v_public_slots - v_running_public", self.capacity_sql)
        self.assertIn("v_global_slots - v_running_total", self.capacity_sql)
        self.assertIn("for update skip locked", self.capacity_sql)
        self.assertIn("to service_role", self.capacity_sql)


    def test_gpu_inventory_registry_is_private_and_uses_stable_uuid(self):
        self.assertIn("create table if not exists public.astra_gpu_devices", self.gpu_sql)
        self.assertIn("unique (host_id, gpu_uuid)", self.gpu_sql)
        self.assertIn("observed_at", self.gpu_sql)
        self.assertIn("free_vram_mb between 0 and total_vram_mb", self.gpu_sql)
        self.assertIn("alter table public.astra_gpu_devices enable row level security", self.gpu_sql)
        self.assertIn("revoke all on public.astra_gpu_devices from public, anon, authenticated, service_role", self.gpu_sql)

    def test_gpu_observation_rpc_is_private_and_rejects_stale_telemetry(self):
        self.assertIn("astra_record_gpu_observation", self.gpu_sql)
        self.assertIn("p_observed_at < now() - interval '2 minutes'", self.gpu_sql)
        self.assertIn("where public.astra_gpu_devices.observed_at < excluded.observed_at", self.gpu_sql)
        self.assertIn("to service_role", self.gpu_sql)
        self.assertIn("from public, anon, authenticated", self.gpu_sql)

    def test_model_profiles_require_benchmark_evidence_and_default_disabled(self):
        self.assertIn("create table if not exists public.astra_model_resource_profiles", self.gpu_sql)
        self.assertIn("benchmark_sample_count between 3 and 10000", self.gpu_sql)
        self.assertIn("owner_reviewed boolean not null default false", self.gpu_sql)
        self.assertIn("enabled boolean not null default false", self.gpu_sql)
        self.assertIn("owner_reviewed, enabled", self.gpu_sql)
        self.assertIn("values", self.gpu_sql)
        self.assertIn("false, false", self.gpu_sql)
        self.assertIn("to service_role", self.gpu_sql)


    def test_gpu_reservations_are_private_and_unique_per_active_device_and_job(self):
        self.assertIn("create table if not exists public.astra_gpu_reservations", self.gpu_reservation_sql)
        self.assertIn("where released_at is null", self.gpu_reservation_sql)
        self.assertIn("on public.astra_gpu_reservations(gpu_device_id)", self.gpu_reservation_sql)
        self.assertIn("on public.astra_gpu_reservations(job_id)", self.gpu_reservation_sql)
        self.assertIn("alter table public.astra_gpu_reservations enable row level security", self.gpu_reservation_sql)
        self.assertIn("revoke all on public.astra_gpu_reservations from public, anon, authenticated, service_role", self.gpu_reservation_sql)

    def test_gpu_claim_is_atomic_origin_scoped_and_requires_approved_fresh_profile(self):
        self.assertIn("astra_claim_generation_job_on_gpu", self.gpu_reservation_sql)
        self.assertIn("pg_advisory_xact_lock(0, 10011)", self.gpu_reservation_sql)
        self.assertIn("for update skip locked", self.gpu_reservation_sql)
        self.assertIn("for update", self.gpu_reservation_sql)
        self.assertIn("v_device.enabled", self.gpu_reservation_sql)
        self.assertIn("v_device.observed_at < now() - interval '30 seconds'", self.gpu_reservation_sql)
        self.assertIn("p.owner_reviewed = true and p.enabled = true", self.gpu_reservation_sql)
        self.assertIn("request_origin = p_request_origin", self.gpu_reservation_sql)
        self.assertIn("j.request->>'runtime_image_digest' = p.runtime_image_digest", self.gpu_reservation_sql)
        self.assertIn("grant execute on function public.astra_claim_generation_job_on_gpu", self.gpu_reservation_sql)


    def test_expired_gpu_lease_quarantine_is_indefinite_and_fail_closed(self):
        self.assertIn("quarantined_until = 'infinity'::timestamptz", self.gpu_quarantine_sql)
        self.assertNotIn("interval '2 minutes'", self.gpu_quarantine_sql)
        self.assertIn("release_reason = 'lease_expired'", self.gpu_quarantine_sql)

    def test_legacy_logical_claim_rpc_is_revoked_then_dropped(self):
        self.assertIn("revoke all on function public.astra_claim_generation_jobs_v2(text, text, integer, integer)", self.claim_retirement_sql)
        self.assertIn("from public, anon, authenticated, service_role", self.claim_retirement_sql)
        self.assertIn("drop function if exists public.astra_claim_generation_jobs_v2(text, text, integer, integer)", self.claim_drop_sql)

    def test_gpu_reconciliation_requires_host_scoped_expired_reservation(self):
        self.assertIn("astra_list_gpu_reconciliation_candidates", self.gpu_reconcile_sql)
        self.assertIn("astra_confirm_gpu_sandbox_stopped", self.gpu_reconcile_sql)
        self.assertIn("r.release_reason = 'lease_expired'", self.gpu_reconcile_sql)
        self.assertIn("r.sandbox_stopped_at is null", self.gpu_reconcile_sql)
        self.assertIn("d.host_id = trim(p_host_id)", self.gpu_reconcile_sql)
        self.assertIn("d.gpu_uuid = p_gpu_uuid", self.gpu_reconcile_sql)
        self.assertIn("grant execute on function public.astra_confirm_gpu_sandbox_stopped", self.gpu_reconcile_sql)
        self.assertIn("not exists (", self.gpu_reconcile_sql)
        self.assertIn("j.request->>'runtime_image_digest' = v_profile.runtime_image_digest", self.gpu_reconcile_sql)
        self.assertIn("j.modality = v_profile.modality", self.gpu_reconcile_sql)
        self.assertIn("j.modality = p.modality", self.gpu_reconcile_sql)
    def test_job_lease_updates_reservation_and_expiry_quarantines_gpu(self):
        self.assertIn("astra_sync_gpu_reservation_from_job", self.gpu_reservation_sql)
        self.assertIn("after update of status, lease_token, lease_expires_at, gpu_reservation_id", self.gpu_reservation_sql)
        self.assertIn("set lease_expires_at = new.lease_expires_at", self.gpu_reservation_sql)
        self.assertIn("release_reason = coalesce(release_reason, v_reason)", self.gpu_reservation_sql)
        self.assertIn("interval '2 minutes'", self.gpu_reservation_sql)
        self.assertIn("lease_expired", self.gpu_reservation_sql)

    def test_gpu_launch_intent_state_machine_is_private_and_fenced(self):
        for state in ("not_started", "launch_pending", "container_running", "stopped", "revoked"):
            self.assertIn("'" + state + "'", self.launch_intent_sql)
        self.assertIn("astra_begin_gpu_launch_intent", self.launch_intent_sql)
        self.assertIn("astra_abort_gpu_launch_intent", self.launch_intent_sql)
        self.assertIn("astra_mark_gpu_container_running", self.launch_intent_sql)
        self.assertIn("astra_mark_gpu_container_stopped", self.launch_intent_sql)
        self.assertIn("astra_list_gpu_launch_intent_candidates", self.launch_intent_sql)
        self.assertIn("astra_revoke_abandoned_gpu_launch_intent", self.launch_intent_sql)
        self.assertIn("gpu launch intent requires host reconciliation", self.launch_intent_sql)
        self.assertIn("launch_intent_expires_at <= now()", self.launch_intent_sql)
        self.assertIn("from public, anon, authenticated", self.launch_intent_sql)
        self.assertIn("to service_role", self.launch_intent_sql)
        self.assertIn("container_id is not null", self.launch_intent_sql)
        self.assertIn("not exists (", self.launch_intent_sql)
        self.assertIn("r.launch_state in ('launch_pending','container_running')", self.launch_intent_sql)
        self.assertIn("astra_claim_generation_job_on_gpu", self.launch_intent_sql)
        self.assertIn("revoke all on public.astra_gpu_reservations", self.gpu_reservation_sql)

    def test_generated_asset_bucket_is_private_and_user_policies_are_restricted(self):
        self.assertIn("'astra-generated-private'", self.storage_sql)
        self.assertIn("public = false", self.storage_sql)
        self.assertIn("536870912", self.storage_sql)
        self.assertIn("as restrictive", self.storage_sql)
        self.assertIn("to anon, authenticated", self.storage_sql)
        self.assertIn("bucket_id <> 'astra-generated-private'", self.storage_sql)


if __name__ == "__main__":
    unittest.main()
