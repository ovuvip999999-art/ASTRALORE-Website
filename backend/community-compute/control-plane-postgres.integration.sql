-- Runs against a disposable PostgreSQL 17 database after the migration.
-- The workflow creates Supabase-compatible roles before applying the migration.

do $$
begin
  if has_table_privilege('service_role', 'private.astra_community_workers', 'select')
     or has_table_privilege('service_role', 'private.astra_community_inference_jobs', 'select') then
    raise exception 'service_role must not have direct table access';
  end if;
  if not has_schema_privilege('service_role', 'private', 'usage') then
    raise exception 'service_role must have private schema usage for the RPCs';
  end if;
  if not has_function_privilege('service_role', 'private.astra_community_claim_inference(text,text,integer)', 'execute') then
    raise exception 'service_role cannot execute the claim RPC';
  end if;
  if has_function_privilege('anon', 'private.astra_community_claim_inference(text,text,integer)', 'execute')
     or has_function_privilege('authenticated', 'private.astra_community_claim_inference(text,text,integer)', 'execute') then
    raise exception 'client roles must not execute control-plane RPCs';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'private.astra_community_workers'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'private.astra_community_worker_nonces'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'private.astra_community_inference_jobs'::regclass) then
    raise exception 'RLS must be enabled on every control-plane table';
  end if;
end;
$$;

set role service_role;

do $$
declare
  v_metadata jsonb := '{
    "protocolVersion": 1,
    "workerId": "worker-12345678",
    "models": [{
      "id": "Qwen/Qwen3.8-27B",
      "revision": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "license": "Apache-2.0",
      "runtime": "llama.cpp",
      "contextTokens": 32768
    }],
    "hardware": {"accelerator": "CPU", "vramMb": 0, "ramMb": 8192},
    "capabilities": {"maxConcurrency": 1, "supportsStreaming": true, "supportsVision": false}
  }'::jsonb;
  v_payload jsonb := '{
    "messages": [{"role": "user", "content": "hello"}],
    "generation": {"maxTokens": 32, "temperature": 0.2}
  }'::jsonb;
  v_job uuid;
  v_claim record;
  v_second_claim record;
  v_result jsonb;
begin
  if private.astra_community_register_worker('worker-12345678', 1, v_metadata) <> 'pending' then
    raise exception 'new workers must start pending';
  end if;
  if not private.astra_community_approve_worker('worker-12345678') then
    raise exception 'explicit worker approval failed';
  end if;
  if not private.astra_community_worker_heartbeat('worker-12345678') then
    raise exception 'approved worker heartbeat failed';
  end if;

  if not private.astra_community_record_worker_benchmark(
    'worker-12345678', 'Qwen/Qwen3.8-27B',
    'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'challenge-12345678', now(), now() + interval '1 hour', 1, 1.0, 20, 12
  ) then
    raise exception 'controller benchmark record failed';
  end if;

  if not private.astra_community_consume_worker_nonce('nonce-12345678', now() + interval '2 minutes')
     or private.astra_community_consume_worker_nonce('nonce-12345678', now() + interval '2 minutes') then
    raise exception 'nonce consume-once contract failed';
  end if;

  v_job := private.astra_community_enqueue_inference(
    'request-12345678', 'Qwen/Qwen3.8-27B',
    'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'receipt-12345678', v_payload
  );
  perform private.astra_community_enqueue_inference(
    'request-abcdefgh', 'Qwen/Qwen3.8-27B',
    'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'receipt-abcdefgh', v_payload
  );

  select * into v_claim from private.astra_community_claim_inference(
    'worker-12345678', 'Qwen/Qwen3.8-27B', 120
  );
  if v_claim.job_id is null or v_claim.lease_token is null then
    raise exception 'worker failed to claim first job';
  end if;

  select * into v_second_claim from private.astra_community_claim_inference(
    'worker-12345678', 'Qwen/Qwen3.8-27B', 120
  );
  if v_second_claim.job_id is not null then
    raise exception 'worker exceeded its advertised concurrency';
  end if;

  if not private.astra_community_complete_inference(
    v_claim.job_id, 'worker-12345678', v_claim.lease_token,
    '{"text":"completed"}'::jsonb
  ) then
    raise exception 'valid lease completion failed';
  end if;
  if private.astra_community_complete_inference(
    v_claim.job_id, 'worker-12345678', v_claim.lease_token,
    '{"text":"stale"}'::jsonb
  ) then
    raise exception 'stale lease completion was accepted';
  end if;

  v_result := private.astra_community_take_result('request-12345678', 'receipt-12345678');
  if v_result <> '{"text":"completed"}'::jsonb then
    raise exception 'result retrieval returned unexpected data';
  end if;
  if private.astra_community_take_result('request-12345678', 'receipt-12345678') is not null then
    raise exception 'result retrieval was not one-time';
  end if;

  begin
    perform private.astra_community_enqueue_inference(
      'request-unsafe01', 'Qwen/Qwen3.8-27B',
      'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'receipt-unsafe01',
      '{"messages":[{"role":"user","content":"hello"}],"generation":{"maxTokens":32,"temperature":0.2},"privateData":"must-reject"}'::jsonb
    );
    raise exception 'privacy-unsafe payload was accepted';
  exception when sqlstate '22023' then
    null;
  end;

  begin
    perform private.astra_community_enqueue_inference(
      'request-unsafe02', 'Qwen/Qwen3.8-27B',
      'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'receipt-unsafe02',
      '{"messages":[{"role":"user","content":"hello","extra":"must-reject"}],"generation":{"maxTokens":32,"temperature":0.2}}'::jsonb
    );
    raise exception 'message with unknown fields was accepted';
  exception when sqlstate '22023' then
    null;
  end;

  begin
    perform private.astra_community_enqueue_inference(
      'request-unsafe03', 'Qwen/Qwen3.8-27B',
      'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'receipt-unsafe03',
      '{"messages":[{"role":"tool","content":"not-allowed"}],"generation":{"maxTokens":32,"temperature":0.2}}'::jsonb
    );
    raise exception 'unsupported message role was accepted';
  exception when sqlstate '22023' then
    null;
  end;
end;
$$;

do $$
begin
  begin
    perform 1 from private.astra_community_workers limit 1;
    raise exception 'service_role unexpectedly has direct table read access';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

reset role;
