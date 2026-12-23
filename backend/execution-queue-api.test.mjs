import test from "node:test";
import assert from "node:assert/strict";
import { handleAstraExecutionQueueRequest, createAstraExecutionArtifact } from "./execution-queue-api.mjs";

const user={id:"11111111-1111-4111-8111-111111111111"};
const env={SUPABASE_URL:"https://dev.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"service-role-key-long-enough-for-tests",ASTRA_EXECUTION_QUEUE_ENABLED:"true",ASTRA_EXECUTION_RUNNER_READY:"false"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
const req=(path,method="GET",body)=>new Request("https://worker.example"+path,{method,headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});
const nodeProjectFiles=[
 {path:"package.json",content:JSON.stringify({name:"sample-app",version:"1.0.0",scripts:{build:"tsc --noEmit",test:"node --test"}})},
 {path:"src/index.ts",content:"export const answer: number = 42;"}
];
test("agent execution submission routes explicit Node builds but keeps the live runner gate closed",async()=>{
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-submit","POST",{
  message:"Create a Node.js project",taskType:"build",files:nodeProjectFiles,idempotencyKey:"agent-build-request-0001"
 }),env,user,fetchImpl:async()=>{throw new Error("must not upload or enqueue while runner is disabled");}});
 const data=await response.json();
 assert.equal(response.status,503);
 assert.equal(data.routing.status,"ready");
 assert.match(data.error,/No source files were uploaded/);
});
test("agent execution submission privately stores a Node project and enqueues its explicit build",async()=>{
 const calls=[];
 const enabled={...env,ASTRA_EXECUTION_RUNNER_READY:"true"};
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-submit","POST",{
  message:"Create a Node.js project",taskType:"build",files:nodeProjectFiles,idempotencyKey:"agent-build-request-0002"
 }),env:enabled,user,fetchImpl:async(url,options={})=>{
  calls.push({url,options});
  if(url.includes("/storage/v1/object/astra-execution-sources/"))return json({});
  if(url.endsWith("/rest/v1/astra_execution_artifacts")&&options.method==="POST"){
   const row=JSON.parse(options.body)[0];return json([{id:row.id}],201);
  }
  if(url.endsWith("/rpc/astra_enqueue_execution_job")){
   const body=JSON.parse(options.body);
   assert.equal(body.p_user_id,user.id);
   assert.equal(body.p_task_type,"build");
   assert.equal(body.p_idempotency_key,"agent-build-request-0002");
   return json({id:"22222222-2222-4222-8222-222222222222",status:"queued",task_type:"build",created_at:"2026-12-22T00:00:00Z"});
  }
  throw new Error("Unexpected request "+url);
 }});
 const data=await response.json();
 assert.equal(response.status,202);
 assert.equal(data.ok,true);
 assert.equal(data.job.status,"queued");
 assert.match(data.job.queueMessage,/safely queued/i);
 assert.equal(data.routing.taskType,"build");
 assert.equal(calls.some(call=>call.url.includes("/storage/v1/object/astra-execution-sources/")),true);
 assert.equal(calls.some(call=>call.url.endsWith("/rpc/astra_enqueue_execution_job")),true);
});
test("agent execution submission leaves ordinary local artifact creation on the direct path",async()=>{
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-submit","POST",{
  message:"Create an HTML file for my portfolio",taskType:"build",files:nodeProjectFiles,idempotencyKey:"agent-create-file-0001"
 }),env,user,fetchImpl:async()=>{throw new Error("must not call execution storage");}});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.status,"not_required");
});
test("stores validated static source manifests privately and records only metadata",async()=>{
 const calls=[];
 const artifact=await createAstraExecutionArtifact(env,user.id,{target:"web",toolchain:"static-web",files:[{path:"index.html",content:"<!doctype html><html><head></head><body>Hello</body></html>"}]},async(url,options)=>{
  calls.push({url,options});
  if(url.includes("/storage/v1/object/"))return json({});
  const metadata=JSON.parse(options.body)[0]; return json([{id:metadata.id}],201);
 });
 assert.equal(artifact.target,"web");assert.equal(artifact.status,"ready");
 assert.match(calls[0].url,/astra-execution-sources\//);
 assert.equal(calls[0].options.headers["x-upsert"],"false");
 assert.equal(calls[0].options.headers.Authorization,"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY);
 const metadata=JSON.parse(calls[1].options.body)[0];
 assert.equal(metadata.user_id,user.id);assert.equal(metadata.manifest_sha256,artifact.manifestSha256);
 assert.equal(metadata.object_path,user.id+"/"+artifact.id+".json");
});
test("rejects unsafe static source before upload",async()=>{
 let called=false;
 await assert.rejects(createAstraExecutionArtifact(env,user.id,{target:"web",toolchain:"static-web",files:[{path:"../escape.html",content:"x"}]},async()=>{called=true;return json({});}),/unsafe file path/);
 assert.equal(called,false);
});
test("fails closed on source upload when queue feature is disabled",async()=>{
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-artifacts","POST",{target:"web",toolchain:"static-web",files:[{path:"index.html",content:"hi"}]}),env:{...env,ASTRA_EXECUTION_QUEUE_ENABLED:"false"},user,fetchImpl:async()=>{throw new Error("must not call");}});
 assert.equal(response.status,503);
});
test("refuses to enqueue work until an isolated runner is ready",async()=>{
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs","POST",{artifactId:"22222222-2222-4222-8222-222222222222",taskType:"build",idempotencyKey:"build-12345678"}),env,user,fetchImpl:async()=>{throw new Error("must not call");}});
 assert.equal(response.status,503);
});
test("rejects queue tasks outside the currently supported Node runner lane",async()=>{
 const enabled={...env,ASTRA_EXECUTION_RUNNER_READY:"true"};
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs","POST",{artifactId:"22222222-2222-4222-8222-222222222222",taskType:"build",idempotencyKey:"build-12345678"}),env:enabled,user,fetchImpl:async()=>json([{id:"22222222-2222-4222-8222-222222222222",status:"ready",target:"web",toolchain:"static-web"}])});
 assert.equal(response.status,422);
});
test("lists only jobs owned by the authenticated account",async()=>{
 let requested;
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs?limit=999"),env,user,fetchImpl:async(url,options)=>{requested={url,options};return json([{id:"22222222-2222-4222-8222-222222222222",status:"queued"}]);}});
 assert.equal(response.status,200);
 assert.match(requested.url,/user_id=eq\./);
 assert.match(requested.url,/limit=50/);
 assert.equal(requested.options.headers.Authorization,"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY);
});
test("explains queued capacity waiting without turning it into an error",async()=>{
 const row={id:"22222222-2222-4222-8222-222222222222",status:"queued",task_type:"build"};
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs/"+row.id),env,user,fetchImpl:async()=>json([row])});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.job.status,"queued");
 assert.match(data.job.queueMessage,/safely queued/i);
 assert.match(data.job.queueMessage,/automatically/i);
});
test("returns an owner-scoped short-lived download URL for completed output",async()=>{
 const output={bucket:"astra-execution-outputs",path:user.id+"/22222222-2222-4222-8222-222222222222.zip",sha256:"a".repeat(64),byteSize:128};
 const row={id:"22222222-2222-4222-8222-222222222222",status:"succeeded",result:{summary:"Build passed",output}};
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs/"+row.id),env,user,fetchImpl:async(url,options)=>{
  if(url.includes("/rest/v1/astra_execution_jobs?"))return json([row]);
  if(url.includes("/storage/v1/object/sign/astra-execution-outputs/")){
   assert.equal(options.method,"POST");
   assert.deepEqual(JSON.parse(options.body),{expiresIn:300});
   return json({signedURL:"/object/sign/astra-execution-outputs/"+output.path+"?token=short"});
  }
  throw new Error("Unexpected request "+url);
 }});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.job.downloadUrl,"https://dev.supabase.co/storage/v1/object/sign/astra-execution-outputs/"+output.path+"?token=short");
});

test("returns persisted diagnostics only through the authenticated owner-scoped job route",async()=>{
 let requestedUrl;
 const jobId="22222222-2222-4222-8222-222222222222";
 const diagnostics={stdout:"Expected 2, received 1",stderr:"AssertionError",truncated:false};
 const row={id:jobId,status:"failed",result:{diagnostics},last_error_code:"SANDBOX_FAILED"};
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs/"+jobId),env,user,fetchImpl:async(url)=>{requestedUrl=String(url);return json([row]);}});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.match(requestedUrl,/user_id=eq\\./);
 assert.deepEqual(data.job.result.diagnostics,diagnostics);
});
test("returns not-found for another user's job without disclosing it",async()=>{
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs/22222222-2222-4222-8222-222222222222"),env,user,fetchImpl:async()=>json([])});
 assert.equal(response.status,404);
});
test("cancels only through the service-role owner-scoped RPC",async()=>{
 let called;
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-jobs/22222222-2222-4222-8222-222222222222","DELETE"),env,user,fetchImpl:async(url,options)=>{called={url,options};return json(true);}});
 assert.equal(response.status,200);
 assert.match(called.url,/rpc\/astra_cancel_execution_job$/);
 assert.deepEqual(JSON.parse(called.options.body),{p_job_id:"22222222-2222-4222-8222-222222222222",p_user_id:user.id});
});
test("rejects malformed request JSON",async()=>{
 const request=new Request("https://worker.example/agent/execution-jobs",{method:"POST",body:"{"});
 const response=await handleAstraExecutionQueueRequest({request,env:{...env,ASTRA_EXECUTION_RUNNER_READY:"true"},user});
 assert.equal(response.status,400);
});

test("automatically provisions a RunR tenant before uploading an explicitly approved build",async()=>{
 const calls=[];
 const runrEnv={...env,ASTRA_EXECUTION_RUNNER_READY:"true",ASTRA_EXECUTION_PROVIDER:"runr",
  ASTRA_RUNR_API_URL:"https://runr.example.com",ASTRA_RUNR_API_KEY:"runr-platform-api-key-long-enough-for-tests",
  ASTRA_RUNR_REGION_ID:"region-dev",ASTRA_RUNR_REGION_CPU_QUOTA_M:"500",ASTRA_RUNR_REGION_MEMORY_QUOTA_MB:"512",
  ASTRA_RUNR_MAX_SANDBOX_SECONDS_MONTH:"3600"};
 const response=await handleAstraExecutionQueueRequest({request:req("/agent/execution-submit","POST",{
  message:"Build this Node.js project",taskType:"build",files:nodeProjectFiles,idempotencyKey:"runr-build-request-0001"
 }),env:runrEnv,user,fetchImpl:async(url,options={})=>{
  calls.push({url:String(url),options});
  const target=new URL(String(url));
  if(target.hostname==="dev.supabase.co"&&target.pathname.endsWith("/astra_runr_tenant_map")&&options.method==="POST")
   return json([{user_id:user.id,runr_tenant_id:"pending_11111111111141118111111111111111",status:"provisioning",tenant_slug:"astra-u-11111111111141118111111111111111",provisioning_token:JSON.parse(options.body).provisioning_token}],201);
  if(target.hostname==="dev.supabase.co"&&target.pathname.includes("/storage/v1/object/astra-execution-sources/"))return json({});
  if(target.hostname==="dev.supabase.co"&&target.pathname.endsWith("/rest/v1/astra_execution_artifacts")&&options.method==="POST"){
   const row=JSON.parse(options.body)[0];return json([{id:row.id}],201);
  }
  if(target.hostname==="dev.supabase.co"&&target.pathname.endsWith("/rpc/astra_enqueue_execution_job"))
   return json({id:"22222222-2222-4222-8222-222222222222",status:"queued",task_type:"build",created_at:"2026-12-22T00:00:00Z"});
  if(target.hostname==="dev.supabase.co"&&target.pathname.endsWith("/astra_runr_tenant_map")&&options.method==="PATCH")
   return json([{status:"active",runr_tenant_id:"runr-tenant-123"}]);
  if(target.hostname==="runr.example.com"&&target.pathname==="/api/tenants"&&options.method==="GET")return json([]);
  if(target.hostname==="runr.example.com"&&target.pathname==="/api/tenants"&&options.method==="POST")
   return json({tenant:{id:"runr-tenant-123",slug:JSON.parse(options.body).slug}},201);
  if(target.hostname==="runr.example.com"&&target.pathname==="/api/tenants/runr-tenant-123/regions"&&options.method==="GET")return json([]);
  if(target.hostname==="runr.example.com"&&target.pathname==="/api/tenants/runr-tenant-123/regions"&&options.method==="POST")return json({region_id:"region-dev"},201);
  if(target.hostname==="runr.example.com"&&target.pathname==="/api/sandbox-quotas/runr-tenant-123"&&options.method==="PUT")return json(JSON.parse(options.body));
  throw new Error("Unexpected request "+url);
 }});
 const data=await response.json();
 assert.equal(response.status,202);assert.equal(data.ok,true);
 const runrCreate=calls.find(c=>c.url==="https://runr.example.com/api/tenants"&&c.options.method==="POST");
 assert.ok(runrCreate);
 const uploadIndex=calls.findIndex(c=>c.url.includes("/storage/v1/object/astra-execution-sources/"));
 const createIndex=calls.findIndex(c=>c.url==="https://runr.example.com/api/tenants"&&c.options.method==="POST");
 assert.ok(uploadIndex>createIndex,"source upload must happen only after tenant provisioning");
});
