-- Run after nadi-durable-authz-prerequisites.integration.sql and the migration.
set role service_role;
do $nadi$
declare
  v_result jsonb;
  v_permit uuid := '11111111-1111-4111-8111-111111111111';
  v_reservation uuid := '22222222-2222-4222-8222-222222222222';
  v_exhaustion_reservation uuid := '33333333-3333-4333-8333-333333333333';
  v_now_ms bigint := (extract(epoch from clock_timestamp())*1000)::bigint;
begin
  v_result := public.astra_nadi_bind_account_ref(
    'opaque-account-reference-0001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  );
  if v_result->>'bound'<>'true' then raise exception 'account reference binding failed: %',v_result; end if;
  perform public.astra_nadi_bind_account_ref(
    'opaque-account-reference-0002','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  );

  v_result := to_jsonb(public.astra_nadi_get_or_create_account_ref(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','candidate-account-reference-0001'
  ));
  if v_result #>> '{}' <> 'opaque-account-reference-0001' then
    raise exception 'stable existing account reference was not reused: %',v_result;
  end if;
  v_result := to_jsonb(public.astra_nadi_get_or_create_account_ref(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','candidate-account-reference-0002'
  ));
  if v_result #>> '{}' <> 'opaque-account-reference-0002' then
    raise exception 'stable existing second account reference was not reused: %',v_result;
  end if;

  v_result := public.astra_nadi_reserve_stars(
    'opaque-account-reference-0001',v_reservation,100
  );
  if v_result->>'allowed'<>'true' or (v_result->>'reservedStars')::integer<>100 then
    raise exception 'exact Stars reservation failed: %',v_result;
  end if;

  v_result := public.astra_nadi_authorization_create(jsonb_build_object(
    'permitId',v_permit,'receiptId','consent-receipt-0001',
    'accountRef','opaque-account-reference-0001','reservationId',v_reservation,
    'requestId','request-nadi-integration-0001','modelId','open-model/instruct',
    'modelRevision','sha256:'||repeat('a',64),'payloadSha256',repeat('b',64),
    'reservedStars',100,'expiresAt',v_now_ms+120000,'status','authorized'
  ));
  if v_result->>'permit_id'<>v_permit::text then raise exception 'authorization create failed: %',v_result; end if;
  v_result := public.astra_nadi_authorization_get(v_permit);
  if v_result->>'account_ref'<>'opaque-account-reference-0001' then raise exception 'authorization read failed'; end if;
  v_result := public.astra_nadi_authorization_get_by_request_id('request-nadi-integration-0001');
  if v_result->>'permit_id'<>v_permit::text then raise exception 'request id lookup failed'; end if;

  v_result := public.astra_nadi_authorization_consume(v_permit,jsonb_build_object(
    'requestId','request-nadi-integration-0001','modelId','open-model/instruct',
    'modelRevision','sha256:'||repeat('a',64),'payloadSha256',repeat('b',64)
  ),v_now_ms);
  if v_result->>'status'<>'consumed' then raise exception 'one-time consume failed: %',v_result; end if;
  if public.astra_nadi_authorization_consume(v_permit,jsonb_build_object(
    'requestId','request-nadi-integration-0001','modelId','open-model/instruct',
    'modelRevision','sha256:'||repeat('a',64),'payloadSha256',repeat('b',64)
  ),v_now_ms) is not null then raise exception 'permit was consumed twice'; end if;

  v_result := public.astra_nadi_authorization_begin_settlement(v_permit,40);
  if v_result->>'alreadySettled'<>'false' then raise exception 'begin settlement failed: %',v_result; end if;
  v_result := public.astra_nadi_settle_stars(
    'opaque-account-reference-0001',v_reservation,40
  );
  if v_result->>'settled'<>'true' or (v_result->>'chargedStars')::integer<>40 then
    raise exception 'service-side Stars settlement failed: %',v_result;
  end if;
  v_result := public.astra_nadi_settle_stars(
    'opaque-account-reference-0001',v_reservation,40
  );
  if v_result->>'alreadySettled'<>'true' then raise exception 'Stars settlement not idempotent: %',v_result; end if;
  perform public.astra_nadi_authorization_complete_settlement(v_permit,
    jsonb_build_object('settled',true,'chargedStars',40),v_now_ms);

  begin
    perform public.astra_nadi_settle_stars(
      'opaque-account-reference-0002',v_reservation,0
    );
    raise exception 'cross-account settlement unexpectedly succeeded';
  exception when sqlstate 'P0002' then null;
  end;

  v_result := public.astra_nadi_reserve_stars(
    'opaque-account-reference-0002',v_exhaustion_reservation,10
  );
  if v_result->>'allowed'<>'true' then raise exception 'last 10 Stars could not be reserved: %',v_result; end if;
  v_result := public.astra_nadi_settle_stars(
    'opaque-account-reference-0002',v_exhaustion_reservation,10
  );
  if v_result->>'settled'<>'true' then raise exception 'exhaustion settlement failed: %',v_result; end if;
end
$nadi$;
reset role;

do $security$
begin
  if has_function_privilege('anon','public.astra_nadi_get_or_create_account_ref(uuid,text)','EXECUTE') or
     has_function_privilege('authenticated','public.astra_nadi_get_or_create_account_ref(uuid,text)','EXECUTE') or
     not has_function_privilege('service_role','public.astra_nadi_get_or_create_account_ref(uuid,text)','EXECUTE') then
    raise exception 'NADI get-or-create account-reference RPC grants are incorrect';
  end if;
  if has_function_privilege('anon','public.astra_nadi_bind_account_ref(text,uuid)','EXECUTE') or
     has_function_privilege('authenticated','public.astra_nadi_bind_account_ref(text,uuid)','EXECUTE') or
     not has_function_privilege('service_role','public.astra_nadi_bind_account_ref(text,uuid)','EXECUTE') then
    raise exception 'NADI account-reference RPC grants are incorrect';
  end if;
  if has_table_privilege('anon','private.astra_nadi_dispatch_authorizations','SELECT') or
     has_table_privilege('authenticated','private.astra_nadi_dispatch_authorizations','SELECT') then
    raise exception 'NADI authorization table is exposed to browser roles';
  end if;
  if not exists(select 1 from private.astra_nova_credit_accounts
    where user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      and cooldown_until > clock_timestamp()+interval '23 hours') then
    raise exception 'Free-account 24-hour cooldown was not started on exhaustion';
  end if;
end
$security$;
