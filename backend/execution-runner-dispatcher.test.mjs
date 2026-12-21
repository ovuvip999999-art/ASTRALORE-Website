import test from "node:test";
import assert from "node:assert/strict";
import { dispatchNextAstraExecutionJob } from "./execution-runner-dispatcher.mjs";
const job={id:"22222222-2222-4222-8222-222222222222",user_id:"11111111-1111-4111-8111-111111111111",artifact_id:"33333333-3333-4333-8333-333333333333",task_type:"build",resource_class:"cpu",lease_token:"44444444-4444-4444-8444-444444444444",payload:{manifest_sha256:"a".repeat(64),target:"node",toolchain:"node22"}};
const env={SUPABASE_URL:"https://dev.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"service-role-key-long-enough-for-tests",ASTRA_EXECUTION_QUEUE_ENABLED:"true",ASTRA_EXECUTION_RUNNER_READY:"true",ASTRA_EXECUTION_RUNNER_URL:"https://runner.example",ASTRA_EXECUTION_RUNNER_TOKEN:"runner-token-long-enough-for-tests",ASTRA_EXECUTION_CALLBACK_URL:"https://worker.example"};
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
test("dispatches a leased job with a short-lived source URL and no database secret",async()=>{
 const calls=[];
 const result=await dispatchNextAstraExecutionJob(env,{fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
  if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"}]);
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
  if(url==="https://runner.example/v1/jobs")return response({accepted:true},202);
  throw new Error("Unexpected request "+url);
 }});
 assert.deepEqual(result,{status:"dispatched",jobId:job.id});
 const payload=JSON.parse(calls[3].options.body);
 assert.equal(payload.artifact.url,"https://dev.supabase.co/storage/v1/object/sign/astra-execution-sources/source.json?token=short");
 assert.equal(payload.leaseToken,job.lease_token);
 assert.equal(payload.callbackUrl,"https://worker.example/internal/execution-jobs/"+job.id);
 assert.equal(calls[3].options.headers.Authorization,"Bearer "+env.ASTRA_EXECUTION_RUNNER_TOKEN);
 assert.equal(calls[3].options.body.includes(env.SUPABASE_SERVICE_ROLE_KEY),false);
});
test("does not claim jobs unless both safety gates are enabled",async()=>{
 let called=false;
 const result=await dispatchNextAstraExecutionJob({...env,ASTRA_EXECUTION_RUNNER_READY:"false"},{fetchImpl:async()=>{called=true;return response(job);}});
 assert.deepEqual(result,{status:"disabled"});assert.equal(called,false);
});
test("fails a leased job if the runner refuses the dispatch",async()=>{
 const calls=[];
 const result=await dispatchNextAstraExecutionJob(env,{fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
  if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"}]);
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
  if(url==="https://runner.example/v1/jobs")return response({error:"busy"},503);
  if(url.endsWith("/rpc/astra_fail_execution_job"))return response("queued");
  throw new Error("Unexpected request "+url);
 }});
 assert.equal(result.status,"dispatch_failed");
 assert.equal(calls.at(-1).url.endsWith("/rpc/astra_fail_execution_job"),true);
});
