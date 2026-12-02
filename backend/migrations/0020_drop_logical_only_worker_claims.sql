-- All worker claim paths now require a physical GPU identity and atomic reservation.
-- The legacy logical-only RPC is no longer used by production code or PostgreSQL
-- regression tests; remove it so future callers cannot bypass GPU reservation.

drop function if exists public.astra_claim_generation_jobs_v2(text, text, integer, integer);
