-- Expire abandoned FIFO waiters as well as reclaiming running leases.
create or replace function public.astra_acquire_ai_inference_slot(p_request_id uuid,p_lease_seconds integer default 180)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, private, auth
as $$
declare
  v_user uuid := auth.uid();
  v_row private.astra_ai_inference_queue;
  v_active integer;
  v_position integer;
  v_pending_user integer;
begin
  if v_user is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_request_id is null or p_lease_seconds is null or p_lease_seconds not between 60 and 300 then
    raise exception 'Invalid inference queue request' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(0,10021);
  update private.astra_ai_inference_queue
    set status='queued',lease_token=null,lease_expires_at=null,started_at=null,attempts=attempts+1
    where status='running' and lease_expires_at<=clock_timestamp();
  update private.astra_ai_inference_queue
    set status='completed',completed_at=clock_timestamp()
    where status='queued' and created_at<clock_timestamp()-interval '2 minutes';
  delete from private.astra_ai_inference_queue
    where status='completed' and completed_at<clock_timestamp()-interval '1 day';
  select * into v_row from private.astra_ai_inference_queue
    where request_id=p_request_id and user_id=v_user for update;
  if not found then
    select count(*)::integer into v_pending_user from private.astra_ai_inference_queue
      where user_id=v_user and status='queued';
    if v_pending_user>=3 then return jsonb_build_object('granted',false,'full',true,'queue_position',null); end if;
    select count(*)::integer into v_position from private.astra_ai_inference_queue where status='queued';
    if v_position>=40 then return jsonb_build_object('granted',false,'full',true,'queue_position',null); end if;
    insert into private.astra_ai_inference_queue(request_id,user_id) values(p_request_id,v_user) returning * into v_row;
  end if;
  if v_row.status='running' and v_row.lease_expires_at>clock_timestamp() then
    return jsonb_build_object('granted',true,'lease_token',v_row.lease_token,'lease_seconds',p_lease_seconds);
  end if;
  if v_row.status='completed' then return jsonb_build_object('granted',false,'full',true,'queue_position',null); end if;
  select count(*)::integer into v_active from private.astra_ai_inference_queue
    where status='running' and lease_expires_at>clock_timestamp();
  select count(*)::integer+1 into v_position from private.astra_ai_inference_queue q
    where q.status='queued' and (q.created_at,q.request_id)<(v_row.created_at,v_row.request_id);
  if v_active<4 and v_position=1 then
    update private.astra_ai_inference_queue
      set status='running',started_at=clock_timestamp(),lease_token=gen_random_uuid(),
          lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),attempts=attempts+1
      where request_id=p_request_id and user_id=v_user returning * into v_row;
    return jsonb_build_object('granted',true,'lease_token',v_row.lease_token,'lease_seconds',p_lease_seconds);
  end if;
  return jsonb_build_object('granted',false,'full',false,'queue_position',v_position,'retry_after_seconds',1);
end;
$$;
revoke all on function public.astra_acquire_ai_inference_slot(uuid,integer) from public,anon;
grant execute on function public.astra_acquire_ai_inference_slot(uuid,integer) to authenticated;
