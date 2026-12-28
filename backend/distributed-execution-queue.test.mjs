import test from "node:test";
import assert from "node:assert/strict";
import {
 enqueueAstraExecutionJob,claimAstraExecutionJob,heartbeatAstraExecutionJob,
 finishAstraExecutionJob,failAstraExecutionJob,releaseAstraExecutionJob,cancelAstraExecutionJob
} from "./distributed-execution-queue.mjs";
const env={SUPABASE_URL:"https://project.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"service-role-key-long-enough-for-tests"};
const userId="11111111-1111-4111-8111-111111111111";
const jobId="22222222-2222-4222-8222-222222222222";
const lease="33333333-3333-4333-8333-333333333333";
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
test("enqueue uses the server-only service role and stores bounded source references",async()=>{
 let call;
 const result=await enqueueAstraExecutionJob(env,{userId,taskType:"build",payload:{artifactId:"artifact_123",commit:"a".repeat(40)},idempotencyKey:"build_12345678"},async(url,options)=>{call={url,options};return response({id:jobId,status:"queued"});});
 assert.equal(result.id,jobId);assert.match(call.url,/astra_enqueue_execution_job$/);
 assert.equal(call.options.headers.Authorization,"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY);
 assert.deepEqual(JSON.parse(call.options.body),{p_user_id:userId,p_task_type:"build",p_payload:{artifactId:"artifact_123",commit:"a".repeat(40)},p_idempotency_key:"build_12345678"});
});
test("rejects invalid task types and oversized payloads before network access",async()=>{
 let calls=0;const fetcher=async()=>{calls++;return response({});};
 await assert.rejects(enqueueAstraExecutionJob(env,{userId,taskType:"deploy",payload:{},idempotencyKey:"build_12345678"},fetcher),/Invalid ASTRA execution queue request/);
 await assert.rejects(enqueueAstraExecutionJob(env,{userId,taskType:"test",payload:{blob:"x".repeat(17000)},idempotencyKey:"build_12345678"},fetcher),/size limit/);
 assert.equal(calls,0);
});
test("claims one job with bounded worker lease",async()=>{
 let body;const job=await claimAstraExecutionJob(env,"cpu-runner-1",90,async(_url,options)=>{body=JSON.parse(options.body);return response({id:jobId,lease_token:lease});});
 assert.equal(job.id,jobId);assert.deepEqual(body,{p_worker_id:"cpu-runner-1",p_lease_seconds:90});
});
test("heartbeats and completes only with a valid lease token",async()=>{
 const names=[];const fetcher=async(url)=>{names.push(url.split("/").pop());return response(true);};
 assert.equal(await heartbeatAstraExecutionJob(env,jobId,lease,120,fetcher),true);
 assert.equal(await finishAstraExecutionJob(env,jobId,lease,{artifactId:"out_123",sha256:"b".repeat(64)},fetcher),true);
 assert.deepEqual(names,["astra_heartbeat_execution_job","astra_finish_execution_job"]);
});
test("releases a capacity-blocked lease back to queued without spending an attempt",async()=>{
 let call;
 const before=Date.now();
 const released=await releaseAstraExecutionJob(env,jobId,lease,1,15,async(url,options)=>{
  call={url,options};return response([{id:jobId,status:"queued",attempts:0}]);
 });
 assert.equal(released,true);
 assert.match(call.url,/astra_execution_jobs\?/);
 assert.match(call.url,/status=eq\.running/);
 assert.match(call.url,/lease_token=eq\./);
 assert.equal(call.options.method,"PATCH");
 const body=JSON.parse(call.options.body);
 assert.equal(body.status,"queued");
 assert.equal(body.attempts,0);
 assert.equal(body.lease_token,null);
 assert.equal(body.last_error_code,"RUNNER_CAPACITY_BUSY");
 assert.ok(Date.parse(body.available_at)>=before+14000);
});
test("retries a transient failure through the bounded retry RPC",async()=>{
 let body;const status=await failAstraExecutionJob(env,jobId,lease,"RUNNER_UNAVAILABLE",true,async(_url,options)=>{body=JSON.parse(options.body);return response("queued");});
 assert.equal(status,"queued");assert.deepEqual(body,{p_job_id:jobId,p_lease_token:lease,p_error_code:"RUNNER_UNAVAILABLE",p_retryable:true,p_diagnostics:{}});
});
test("cancellation is scoped to the owning user",async()=>{
 let body;const ok=await cancelAstraExecutionJob(env,jobId,userId,async(_url,options)=>{body=JSON.parse(options.body);return response(true);});
 assert.equal(ok,true);assert.deepEqual(body,{p_job_id:jobId,p_user_id:userId});
});
test("fails closed when private queue configuration is missing",async()=>{
 await assert.rejects(claimAstraExecutionJob({SUPABASE_URL:env.SUPABASE_URL},"runner"),/not configured/);
});
