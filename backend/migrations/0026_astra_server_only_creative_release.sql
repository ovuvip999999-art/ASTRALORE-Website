-- Failed creative reservations may only be refunded by the trusted server.
-- Browser/user JWTs must never be able to call this RPC.

create or replace function public.astra_release_creative_usage(
  p_user_id uuid,
  p_kind text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $func$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_rows integer;
begin
  if p_user_id is null or p_kind not in ('image', 'video') then
    raise exception 'Invalid creative reservation release request' using errcode = '22023';
  end if;

  update public.astra_creative_usage
     set images_generated = greatest(0, images_generated - case when p_kind = 'image' then 1 else 0 end),
         videos_generated = greatest(0, videos_generated - case when p_kind = 'video' then 1 else 0 end),
         -- Keep estimated spend: a provider request may already have incurred cost.
         updated_at = now()
   where user_id = p_user_id
     and usage_date = v_today
     and (
       (p_kind = 'image' and images_generated > 0)
       or (p_kind = 'video' and videos_generated > 0)
     );

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$func$;

revoke all on function public.astra_release_creative_usage(uuid, text)
  from public, anon, authenticated;
grant execute on function public.astra_release_creative_usage(uuid, text)
  to service_role;

comment on function public.astra_release_creative_usage(uuid, text) is
  'Server-only refund for one failed creative reservation. User JWTs cannot invoke this RPC.';
