import test from "node:test";
import assert from "node:assert/strict";
import { handleAstraExecutionRunnerCallback } from "./execution-runner-callback.mjs";
import { createBehaviorPassport } from "./behavior-passport.mjs";
const jobId="22222222-2222-4222-8222-222222222222",leaseToken="33333333-3333-4333-8333-333333333333";
const env={SUPABASE_URL:"https://dev.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"service-role-key-long-enough-for-tests",ASTRA_EXECUTION_QUEUE_ENABLED:"true",ASTRA_EXECUTION_RUNNER_READY:"true",ASTRA_EXECUTION_RUNNER_TOKEN:"runner-secret-long-enough-for-tests"};
const req=(action,body,token=env.ASTRA_EXECUTION_RUNNER_TOKEN)=>new Request("https://worker.example/internal/execution-jobs/"+jobId+"/"+action,{method:"POST",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)});
const response=data=>new Response(JSON.stringify(data),{status:200});
test("rejects callbacks without the runner secret",async()=>{
 const r=await handleAstraExecutionRunnerCallback({request:req("heartbeat",{leaseToken},"wrong"),env,jobId,action:"heartbeat"});
 assert.equal(r.status,401);
});
test("heartbeat callbacks renew only the matching lease",async()=>{
 let call;
 const r=await handleAstraExecutionRunnerCallback({request:req("heartbeat",{leaseToken,leaseSeconds:90}),env,jobId,action:"heartbeat",fetchImpl:async(url,options)=>{call={url,options};return response(true);}});
 assert.equal(r.status,200);assert.match(call.url,/astra_heartbeat_execution_job$/);
 assert.deepEqual(JSON.parse(call.options.body),{p_job_id:jobId,p_lease_token:leaseToken,p_lease_seconds:90});
});
test("completion callbacks persist bounded result metadata only",async()=>{
 let body;
 const r=await handleAstraExecutionRunnerCallback({request:req("complete",{leaseToken,summary:"Build passed",durationMs:1200,checks:["syntax","tests"],rawOutput:"secret",output:{bucket:"astra-execution-outputs",path:"11111111-1111-4111-8111-111111111111/"+jobId+".zip",sha256:"a".repeat(64),byteSize:128,contentType:"application/zip",fileName:"project.zip"}}),env,jobId,action:"complete",fetchImpl:async(_url,options)=>{body=JSON.parse(options.body);return response(true);}});
 assert.equal(r.status,200);assert.deepEqual(body,{p_job_id:jobId,p_lease_token:leaseToken,p_result:{summary:"Build passed",checks:["syntax","tests"],durationMs:1200,output:{bucket:"astra-execution-outputs",path:"11111111-1111-4111-8111-111111111111/"+jobId+".zip",sha256:"a".repeat(64),byteSize:128,contentType:"application/zip",fileName:"project.zip"}}});
});
test("completion callbacks persist sanitized diagnostics with bounded output metadata",async()=>{
 let body;
 const diagnostics={stdout:"GITHUB_TOKEN=ghp_example-secret-token-value\\nBuild completed",stderr:"",truncated:false};
 const r=await handleAstraExecutionRunnerCallback({request:req("complete",{leaseToken,summary:"Build passed",durationMs:1200,checks:["gvisor"],diagnostics,output:{bucket:"astra-execution-outputs",path:"11111111-1111-4111-8111-111111111111/"+jobId+".zip",sha256:"a".repeat(64),byteSize:128,contentType:"application/zip",fileName:"project.zip"}}),env,jobId,action:"complete",fetchImpl:async(_url,options)=>{body=JSON.parse(options.body);return response(true);}});
 assert.equal(r.status,200);
 assert.match(body.p_result.diagnostics.stdout,/REDACTED/);
 assert.equal(JSON.stringify(body).includes("ghp_example-secret-token-value"),false);
});
test("failure callbacks accept only safe error codes",async()=>{
 const bad=await handleAstraExecutionRunnerCallback({request:req("fail",{leaseToken,errorCode:"runner failure",retryable:true}),env,jobId,action:"fail"});
 assert.equal(bad.status,400);
 let body;
 const good=await handleAstraExecutionRunnerCallback({request:req("fail",{leaseToken,errorCode:"SANDBOX_FAILED",retryable:false}),env,jobId,action:"fail",fetchImpl:async(_url,options)=>{body=JSON.parse(options.body);return response("failed");}});
 assert.equal(good.status,200);assert.equal(body.p_retryable,false);assert.deepEqual(body.p_diagnostics,{});
});
test("persists sanitized diagnostics with the authenticated failure lease",async()=>{
 let body;
 const diagnostics={stdout:"API_KEY=do-not-store-this\\ncompile failed",stderr:"Authorization: Bearer hidden-token"};
 const good=await handleAstraExecutionRunnerCallback({request:req("fail",{leaseToken,errorCode:"SANDBOX_FAILED",retryable:false,diagnostics}),env,jobId,action:"fail",fetchImpl:async(_url,options)=>{body=JSON.parse(options.body);return response("failed");}});
 assert.equal(good.status,200);
 assert.match(body.p_diagnostics.stdout,/REDACTED/);
 assert.match(body.p_diagnostics.stderr,/REDACTED/);
 assert.equal(JSON.stringify(body).includes("do-not-store-this"),false);
 assert.equal(JSON.stringify(body).includes("hidden-token"),false);
});
test("fails closed if runner execution is disabled",async()=>{
 const r=await handleAstraExecutionRunnerCallback({request:req("heartbeat",{leaseToken}),env:{...env,ASTRA_EXECUTION_RUNNER_READY:"false"},jobId,action:"heartbeat"});
 assert.equal(r.status,503);
});

test("completion callbacks verify and persist authentic isolated-test Behavior Passports",async()=>{
 const behaviorPassport=await createBehaviorPassport({
  subject:{name:"callback-fixture",version:"1.0.0",entrypoint:"package.json"},
  environment:{runtime:"node22",platform:"linux-container"},
  observations:[{id:"isolated-test-suite",status:"passed",inputTypes:{sourceManifest:"sha256"},outputType:"test-suite:passed",effects:[],stateChanges:[],evidenceDigest:"a".repeat(64)}]
 });
 let body;
 const good=await handleAstraExecutionRunnerCallback({request:req("complete",{leaseToken,summary:"Tests passed",durationMs:1200,behaviorPassport,output:{bucket:"astra-execution-outputs",path:"11111111-1111-4111-8111-111111111111/"+jobId+".zip",sha256:"a".repeat(64),byteSize:128,contentType:"application/zip",fileName:"project.zip"}}),env,jobId,action:"complete",fetchImpl:async(_url,options)=>{body=JSON.parse(options.body);return response(true);}});
 assert.equal(good.status,200);
 assert.equal(body.p_result.behaviorPassport.integrity.digest,behaviorPassport.integrity.digest);
 const tampered={...behaviorPassport,subject:{...behaviorPassport.subject,version:"9.9.9"}};
 const bad=await handleAstraExecutionRunnerCallback({request:req("complete",{leaseToken,behaviorPassport:tampered,output:{bucket:"astra-execution-outputs",path:"11111111-1111-4111-8111-111111111111/"+jobId+".zip",sha256:"a".repeat(64),byteSize:128,contentType:"application/zip",fileName:"project.zip"}}),env,jobId,action:"complete"});
 assert.equal(bad.status,400);
});
