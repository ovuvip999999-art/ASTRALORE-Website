-- Bind ephemeral worker bearer tokens to the existing private worker API.
-- Disabled by default at the API layer; this migration does not enable job generation.

alter table public.astra_ephemeral_worker_sessions
  add column if not exists request_origin text not null default 'internal'
  check (request_origin in ('internal', 'public'));

create or replace function public.astra_authenticate_ephemeral_worker(
  p_session_token_hash text
)
returns table(request_origin text, host_id text, gpu_uuid text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_session_token_hash is null or p_session_token_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  return query
    select s.request_origin, s.host_id, s.gpu_uuid
      from public.astra_ephemeral_worker_sessions s
      join public.astra_gpu_devices d
        on d.host_id = s.host_id and d.gpu_uuid = s.gpu_uuid
     where s.session_token_hash = p_session_token_hash
       and s.revoked_at is null
       and s.expires_at > now()
       and s.created_at + interval '12 hours' > now()
       and s.last_heartbeat_at is not null
       and s.last_heartbeat_at > now() - interval '75 seconds'
       and d.enabled = true
       and d.observed_at > now() - interval '30 seconds'
       and d.observed_at <= now() + interval '5 seconds'
       and (d.quarantined_until is null or d.quarantined_until <= now())
     for share of s, d;
end;
$$;

revoke all on function public.astra_authenticate_ephemeral_worker(text) from public, anon, authenticated;
grant execute on function public.astra_authenticate_ephemeral_worker(text) to service_role;

comment on function public.astra_authenticate_ephemeral_worker(text) is
  'Validates an ephemeral worker session for one API request; requires a fresh heartbeat and owner-approved fresh GPU. Does not grant job/model approval.';
