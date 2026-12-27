-- Reconcile legacy UTC-day counters with the new exhaustion-triggered
-- cooldown policy. Prior-day usage should not carry into the new cycle.
update private.astra_ai_request_buckets
   set window_start = clock_timestamp(),
       request_count = 0,
       cooldown_until = null,
       updated_at = clock_timestamp()
 where bucket_key like 'user-day:%'
   and window_start < (date_trunc('day', clock_timestamp() at time zone 'UTC') at time zone 'UTC');

-- If a current-day counter is already exhausted but lacks a cooldown,
-- start a full 24-hour wait from this migration.
update private.astra_ai_request_buckets
   set cooldown_until = clock_timestamp() + interval '24 hours',
       updated_at = clock_timestamp()
 where bucket_key like 'user-day:%'
   and request_count >= 400
   and cooldown_until is null;
