-- Release one previously reserved creative unit when generation fails.
-- The authenticated user may only release their own reservation for the current UTC day.
create or replace function public.astra_release_creative_usage(
  p_user_id uuid,
  p_kind text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_cost numeric(10,6);
  v_rows integer;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'Not authorized';
  end if;

  if p_kind = 'image' then
    v_cost := 0.002;
  elsif p_kind = 'video' then
    v_cost := 0.25;
  else
    raise exception 'Unsupported creative kind';
  end if;

  update public.astra_creative_usage
  set
    images_generated = greatest(0, images_generated - case when p_kind = 'image' then 1 else 0 end),
    videos_generated = greatest(0, videos_generated - case when p_kind = 'video' then 1 else 0 end),
    estimated_spend_usd = greatest(0::numeric, estimated_spend_usd - v_cost),
    updated_at = now()
  where user_id = p_user_id
    and usage_date = v_today
    and (
      (p_kind = 'image' and images_generated > 0)
      or (p_kind = 'video' and videos_generated > 0)
    )
    and estimated_spend_usd >= v_cost;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.astra_release_creative_usage(uuid, text) from public, anon;
grant execute on function public.astra_release_creative_usage(uuid, text) to authenticated;
