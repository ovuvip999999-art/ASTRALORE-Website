-- The worker API/client now claim only through the physical-GPU reservation RPC.
-- Keep the logical-only RPC temporarily for owner-run historical capacity tests,
-- but make it impossible for any runtime role (including service_role) to call.
-- A later cleanup may drop it after the historical tests are replaced by
-- equivalent GPU-backed integration coverage.

revoke all on function public.astra_claim_generation_jobs_v2(text, text, integer, integer)
  from public, anon, authenticated, service_role;

comment on function public.astra_claim_generation_jobs_v2(text, text, integer, integer) is
  'Deprecated logical-only claim retained temporarily for owner-run historical regression tests. Runtime roles are explicitly denied; production workers must use astra_claim_generation_job_on_gpu.';
