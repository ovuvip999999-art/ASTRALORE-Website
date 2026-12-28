-- Run after the original control-plane migration and NADI hardening migration
-- against disposable PostgreSQL only. This does not send real prompts to workers.
do $$
declare
  v_metadata jsonb := '{
    "protocolVersion": 1,
    "workerId": "worker-hardening01",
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
  v_job uuid;
  v_claim record;
begin
  if private.astra_community_register_worker('worker-hardening01', 1, v_metadata) <> 'pending' then
    raise exception 'worker must start pending';
  end if;
  if not private.astra_community_approve_worker('worker-hardening01')
     or not private.astra_community_worker_heartbeat('worker-hardening01') then
    raise exception 'worker approval/heartbeat failed';
  end if;

  v_job := private.astra_community_enqueue_inference(
    'request-hardening01', 'Qwen/Qwen3.8-27B',
    'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'receipt-hardening01',
    '{"messages":[{"role":"user","content":"synthetic test"}],"generation":{"maxTokens":32,"temperature":0.2}}'::jsonb
  );

  select * into v_claim from private.astra_community_claim_inference('worker-hardening01', 'Qwen/Qwen3.8-27B', 120);
  if v_claim.job_id is not null then
    raise exception 'worker claimed work without a benchmark';
  end if;

  if private.astra_community_record_worker_benchmark(
    'worker-hardening01', 'Qwen/Qwen3.8-27B',
    'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'challenge-hardening01', now(), now() + interval '1 hour', 1, 1.0, 20, 12
  ) is not true then
    raise exception 'valid benchmark record was rejected';
  end if;

  if private.astra_community_record_worker_benchmark(
    'worker-hardening01', 'Qwen/Qwen3.8-27B',
    'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'challenge-hardening02', now(), now() + interval '1 hour', 1, 0.95, 20, 12
  ) is not false then
    raise exception 'benchmark below success threshold was accepted';
  end if;

  select * into v_claim from private.astra_community_claim_inference('worker-hardening01', 'Qwen/Qwen3.8-27B', 120);
  if v_claim.job_id is null or v_claim.lease_token is null then
    raise exception 'fresh benchmark did not enable an eligible claim';
  end if;

  begin
    perform private.astra_community_enqueue_inference(
      'request-hardening02', 'Qwen/Qwen3.8-27B',
      'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'receipt-hardening02',
      '{"messages":[{"role":"system","content":"private system instructions"}],"generation":{"maxTokens":32,"temperature":0.2}}'::jsonb
    );
    raise exception 'system instructions were accepted into community payload';
  exception when sqlstate '22023' then
    null;
  end;

  if private.astra_community_fail_inference(v_claim.job_id, 'worker-hardening01', v_claim.lease_token) is not true then
    raise exception 'first bounded retry transition failed';
  end if;
end;
$$;
