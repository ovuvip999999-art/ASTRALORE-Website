import test from "node:test";
import assert from "node:assert/strict";
import { dispatchNextAstraExecutionJob } from "./execution-runner-dispatcher.mjs";
import { createRunnerServer } from "./isolated-runner/runner.mjs";
const job={id:"22222222-2222-4222-8222-222222222222",user_id:"11111111-1111-4111-8111-111111111111",artifact_id:"33333333-3333-4333-8333-333333333333",task_type:"build",resource_class:"cpu",attempts:1,lease_token:"44444444-4444-4444-8444-444444444444",payload:{manifest_sha256:"a".repeat(64),target:"node",toolchain:"node22"}};
const env={SUPABASE_URL:"https://dev.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"service-role-key-long-enough-for-tests",ASTRA_EXECUTION_QUEUE_ENABLED:"true",ASTRA_EXECUTION_RUNNER_READY:"true",ASTRA_EXECUTION_RUNNER_URL:"https://runner.example",ASTRA_EXECUTION_RUNNER_TOKEN:"runner-token-long-enough-for-tests",ASTRA_EXECUTION_CALLBACK_URL:"https://worker.example"};
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
test("does not claim queued jobs until the configured runner passes its health check",async()=>{
 const calls=[];
 const result=await dispatchNextAstraExecutionJob(env,{fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url==="https://runner.example/healthz")return response({ok:false,active:0,maxActive:1},503);
  throw new Error("The dispatcher must not claim a job when the runner is unhealthy.");
 }});
 assert.deepEqual(result,{status:"runner_unavailable"});
 assert.deepEqual(calls.map(call=>call.url),["https://runner.example/healthz"]);
});
test("rejects a healthy response from the wrong execution provider before claiming work",async()=>{
 const calls=[];
 const result=await dispatchNextAstraExecutionJob({...env,ASTRA_EXECUTION_PROVIDER:"runr"},{fetchImpl:async(url,options={})=>{
  calls.push(url);
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"gvisor"});
  throw new Error("The dispatcher must not claim a job from a mismatched provider.");
 }});
 assert.deepEqual(result,{status:"runner_unavailable"});
 assert.deepEqual(calls,["https://runner.example/healthz"]);
});
test("dispatches a leased job with a short-lived source URL and no database secret",async()=>{
 const calls=[];
 const result=await dispatchNextAstraExecutionJob(env,{fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url==="https://runner.example/healthz")return response({ok:true});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
  if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"}]);
  if(url.includes("/storage/v1/object/upload/sign/"))return response({token:"output-upload-token-long-enough-for-tests"});
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
  if(url==="https://runner.example/v1/jobs")return response({accepted:true},202);
  throw new Error("Unexpected request "+url);
 }});
 assert.deepEqual(result,{status:"dispatched",jobId:job.id});
 const payload=JSON.parse(calls.at(-1).options.body);
 assert.equal(payload.artifact.url,"https://dev.supabase.co/storage/v1/object/sign/astra-execution-sources/source.json?token=short");
 assert.equal(payload.leaseToken,job.lease_token);
 assert.equal(payload.callbackUrl,"https://worker.example/internal/execution-jobs/"+job.id);
 const runnerCall=calls.find(call=>call.url==="https://runner.example/v1/jobs");
 assert.equal(runnerCall.options.headers.Authorization,"Bearer "+env.ASTRA_EXECUTION_RUNNER_TOKEN);
 assert.equal(runnerCall.options.body.includes(env.SUPABASE_SERVICE_ROLE_KEY),false);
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
  if(url==="https://runner.example/healthz")return response({ok:true});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
  if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"}]);
  if(url.includes("/storage/v1/object/upload/sign/"))return response({token:"output-upload-token-long-enough-for-tests"});
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
  if(url==="https://runner.example/v1/jobs")return response({error:"busy"},503);
  if(url.endsWith("/rpc/astra_fail_execution_job"))return response("queued");
  throw new Error("Unexpected request "+url);
 }});
 assert.equal(result.status,"dispatch_failed");
 assert.equal(calls.at(-1).url.endsWith("/rpc/astra_fail_execution_job"),true);
});


test("requeues a job when the runner reports temporary capacity saturation without consuming an attempt",async()=>{
 const calls=[];
 const result=await dispatchNextAstraExecutionJob(env,{fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url==="https://runner.example/healthz")return response({ok:true});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
  if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"}]);
  if(url.includes("/storage/v1/object/upload/sign/"))return response({token:"output-upload-token-long-enough-for-tests"});
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
  if(url==="https://runner.example/v1/jobs")return response({error:"capacity reached"},429);
  if(url.includes("/rest/v1/astra_execution_jobs?")&&options.method==="PATCH")return response([{id:job.id,status:"queued",attempts:0}]);
  throw new Error("Unexpected request "+url);
 }});
 assert.deepEqual(result,{status:"queued_capacity",jobId:job.id,errorCode:"RUNNER_CAPACITY_BUSY"});
 const releaseCall=calls.find(call=>call.url.includes("/rest/v1/astra_execution_jobs?")&&call.options.method==="PATCH");
 assert.ok(releaseCall);
 const body=JSON.parse(releaseCall.options.body);
 assert.equal(body.status,"queued");
 assert.equal(body.attempts,0);
 assert.equal(body.last_error_code,"RUNNER_CAPACITY_BUSY");
 assert.equal(calls.some(call=>call.url.endsWith("/rpc/astra_fail_execution_job")),false);
});
test("queue dispatcher hands a leased job to the real runner HTTP admission endpoint", async () => {
 const runnerEnv={
  ASTRA_RUNNER_TOKEN:env.ASTRA_EXECUTION_RUNNER_TOKEN,
  ASTRA_CALLBACK_HOSTS:"worker.example",
  ASTRA_RUNNER_MAX_CONCURRENCY:"1"
 };
 let acceptedJob;
 const runner=createRunnerServer(runnerEnv,{
  executeJobImpl:async body=>{acceptedJob=body;}
 });
 await new Promise((resolve,reject)=>{
  runner.once("error",reject);
  runner.listen(0,"127.0.0.1",resolve);
 });
 const endpoint="http://127.0.0.1:"+runner.address().port;
 try{
  const result=await dispatchNextAstraExecutionJob(env,{
   fetchImpl:async(url,options={})=>{
    if(url==="https://runner.example/healthz")return response({ok:true});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
    if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{
     id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",
     manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"
    }]);
    if(url.includes("/storage/v1/object/upload/sign/"))return response({token:"output-upload-token-long-enough-for-tests"});
    if(url.includes("/storage/v1/object/sign/"))return response({
     signedURL:"/object/sign/astra-execution-sources/source.json?token=short"
    });
    if(url==="https://runner.example/v1/jobs")return fetch(endpoint+"/v1/jobs",options);
    throw new Error("Unexpected request "+url);
   }
  });
  assert.deepEqual(result,{status:"dispatched",jobId:job.id});
  for(let i=0;i<10&&!acceptedJob;i++)await new Promise(resolve=>setTimeout(resolve,0));
  assert.ok(acceptedJob);
  assert.equal(acceptedJob.jobId,job.id);
  assert.equal(acceptedJob.leaseToken,job.lease_token);
  assert.equal(acceptedJob.taskType,"build");
  assert.equal(new URL(acceptedJob.artifact.url).hostname,"dev.supabase.co");
  assert.equal(new URL(acceptedJob.callbackUrl).hostname,"worker.example");
  const health=await fetch(endpoint+"/healthz").then(response=>response.json());
  assert.equal(health.maxActive,1);
 }finally{
  await new Promise(resolve=>runner.close(resolve));
 }
});


test("runs the full dispatcher-to-runner-to-callback lifecycle with a verified artifact", async () => {
 const { EventEmitter } = await import("node:events");
 const { PassThrough } = await import("node:stream");
 const { createHash } = await import("node:crypto");
 const { handleAstraExecutionRunnerCallback } = await import("./execution-runner-callback.mjs");
 const runnerToken="runner-token-long-enough-for-integration-test";
 const callbackEnv={
  SUPABASE_URL:"https://dev.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY:"service-role-key-long-enough-for-tests",
  ASTRA_EXECUTION_QUEUE_ENABLED:"true",
  ASTRA_EXECUTION_RUNNER_READY:"true",
  ASTRA_EXECUTION_RUNNER_TOKEN:runnerToken
 };
 const files=[
  {path:"package.json",content:JSON.stringify({name:"astra-e2e-fixture",version:"1.0.0",scripts:{test:"node --test"}})},
  {path:"src/index.mjs",content:"export const ready = true;\\n"}
 ];
 const manifestBytes=Buffer.from(JSON.stringify({version:1,target:"node",toolchain:"node22",files}));
 const digest=createHash("sha256").update(manifestBytes).digest("hex");
 const sourceJob={...job,task_type:"test",payload:{manifest_sha256:digest,target:"node",toolchain:"node22"}};
 const rpcCalls=[];
 let finishLifecycle;
 const lifecycleFinished=new Promise(resolve=>{finishLifecycle=resolve;});
 const runnerEnv={
  ASTRA_RUNNER_TOKEN:runnerToken,
  ASTRA_RUNNER_IMAGE:"registry.example/astra-runner@sha256:"+"a".repeat(64),
  ASTRA_CALLBACK_HOSTS:"worker.example",
  ASTRA_RUNNER_MAX_CONCURRENCY:"1"
 };
 const runnerFetch=async(url,options={})=>{
  const target=new URL(String(url));
  if(target.hostname==="dev.supabase.co"&&options.method==="PUT")return new Response("{}",{status:200});
  if(target.hostname==="dev.supabase.co")return new Response(manifestBytes,{status:200,headers:{"content-length":String(manifestBytes.byteLength)}});
  if(target.hostname==="worker.example"){
   const action=target.pathname.split("/").at(-1);
   const response=await handleAstraExecutionRunnerCallback({
    request:new Request(target,options),env:callbackEnv,jobId:sourceJob.id,action,
    fetchImpl:async(rpcUrl,rpcOptions)=>{
     const name=new URL(rpcUrl).pathname.split("/").at(-1);
     rpcCalls.push({name,body:JSON.parse(rpcOptions.body)});
     if(name==="astra_finish_execution_job")finishLifecycle();
     return new Response("true",{status:200,headers:{"content-type":"application/json"}});
    }
   });
   return response;
  }
  throw new Error("Unexpected runner fetch "+target.href);
 };
 const spawnImpl=()=>{
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
  queueMicrotask(()=>{child.stdout.write("integration build output: modules parsed\\n");child.stderr.write("integration test output: 12 assertions passed\\n");child.emit("close",0);});return child;
 };
 const runner=createRunnerServer(runnerEnv,{fetchImpl:runnerFetch,spawnImpl,copyOutputImpl:async(_name,destination)=>{const {writeFile}=await import("node:fs/promises");await writeFile(destination,Buffer.from("zip-fixture"));}});
 await new Promise((resolve,reject)=>{runner.once("error",reject);runner.listen(0,"127.0.0.1",resolve);});
 const endpoint="http://127.0.0.1:"+runner.address().port;
 try{
  const dispatched=await dispatchNextAstraExecutionJob({
   ...env,ASTRA_EXECUTION_RUNNER_URL:"https://runner.example",ASTRA_EXECUTION_RUNNER_TOKEN:runnerToken
  },{
   fetchImpl:async(url,options={})=>{
    if(url==="https://runner.example/healthz")return fetch(endpoint+"/healthz",options);
    if(url.endsWith("/rpc/astra_claim_execution_job"))return response(sourceJob);
    if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{
     id:sourceJob.artifact_id,user_id:sourceJob.user_id,
     object_path:sourceJob.user_id+"/"+sourceJob.artifact_id+".json",
     manifest_sha256:digest,byte_size:manifestBytes.byteLength,target:"node",toolchain:"node22",status:"ready"
    }]);
    if(url.includes("/storage/v1/object/upload/sign/"))return response({token:"output-upload-token-long-enough-for-tests"});
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
    if(url==="https://runner.example/v1/jobs")return fetch(endpoint+"/v1/jobs",options);
    throw new Error("Unexpected dispatcher fetch "+url);
   }
  });
  assert.deepEqual(dispatched,{status:"dispatched",jobId:sourceJob.id});
  await Promise.race([lifecycleFinished,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Runner lifecycle did not finish")),5000))]);
  assert.deepEqual(rpcCalls.map(call=>call.name),["astra_finish_execution_job"]);
  assert.equal(rpcCalls[0].body.p_job_id,sourceJob.id);
  assert.equal(rpcCalls[0].body.p_result.summary,"Tests completed in isolated gVisor sandbox.");
  assert.match(rpcCalls[0].body.p_result.diagnostics.stdout,/integration build output/);
  assert.match(rpcCalls[0].body.p_result.diagnostics.stderr,/integration test output/);
  assert.equal(rpcCalls[0].body.p_result.diagnostics.truncated,false);
 }finally{
  await new Promise(resolve=>runner.close(resolve));
 }
});


test("RunR provider dispatches only with an active server-side tenant mapping", async () => {
 const calls=[];
 const result=await dispatchNextAstraExecutionJob({...env,ASTRA_EXECUTION_PROVIDER:"runr"},{fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url==="https://runner.example/healthz")return response({ok:true});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
  if(url.includes("/rest/v1/astra_runr_tenant_map?"))return response([{runr_tenant_id:"astra-tenant-123",status:"active"}]);
  if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"}]);
  if(url.includes("/storage/v1/object/upload/sign/"))return response({token:"output-upload-token-long-enough-for-tests"});
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
  if(url==="https://runner.example/v1/jobs")return response({accepted:true},202);
  throw new Error("Unexpected request "+url);
 }});
 assert.deepEqual(result,{status:"dispatched",jobId:job.id});
 const runnerPayload=JSON.parse(calls.find(call=>call.url==="https://runner.example/v1/jobs").options.body);
 assert.equal(runnerPayload.runrTenantId,"astra-tenant-123");
 const mappingCall=calls.find(call=>call.url.includes("/rest/v1/astra_runr_tenant_map?"));
 assert.equal(mappingCall.options.headers.Authorization,"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY);
});

test("RunR provider fails closed when the ASTRA account has no active tenant mapping", async () => {
 const calls=[];
 const result=await dispatchNextAstraExecutionJob({...env,ASTRA_EXECUTION_PROVIDER:"runr"},{fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url==="https://runner.example/healthz")return response({ok:true});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url==="https://runner.example/healthz")return response({ok:true,provider:"runr"});
  if(url.endsWith("/rpc/astra_claim_execution_job"))return response(job);
  if(url.includes("/rest/v1/astra_execution_artifacts?"))return response([{id:job.artifact_id,user_id:job.user_id,object_path:job.user_id+"/"+job.artifact_id+".json",manifest_sha256:"a".repeat(64),byte_size:512,target:"node",toolchain:"node22",status:"ready"}]);
  if(url.includes("/storage/v1/object/upload/sign/"))return response({token:"output-upload-token-long-enough-for-tests"});
  if(url.includes("/storage/v1/object/sign/"))return response({signedURL:"/object/sign/astra-execution-sources/source.json?token=short"});
  if(url.includes("/rest/v1/astra_runr_tenant_map?"))return response([]);
  if(url.endsWith("/rpc/astra_fail_execution_job"))return response("queued");
  if(url==="https://runner.example/v1/jobs")throw new Error("Runner must not receive an unmapped user's job");
  throw new Error("Unexpected request "+url);
 }});
 assert.equal(result.status,"dispatch_failed");
 assert.equal(calls.some(call=>call.url==="https://runner.example/v1/jobs"),false);
 assert.equal(calls.at(-1).url.endsWith("/rpc/astra_fail_execution_job"),true);
});
