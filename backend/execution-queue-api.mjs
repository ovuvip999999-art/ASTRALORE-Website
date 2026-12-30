import { validateNodeProjectFiles } from "./node-project-service.mjs";
import { createRestrictedStaticProjectRunner } from "./restricted-static-project-runner.mjs";
import { enqueueAstraExecutionJob, cancelAstraExecutionJob } from "./distributed-execution-queue.mjs";
import { routeAstraExecutionRequest } from "./execution-agent-router.mjs";
import { ensureAstraRunrTenant } from "./runr-tenant-provisioner.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA=/^[a-f0-9]{64}$/;
const MAX_BODY=320000;
function storageConfig(env){
 const baseUrl=String(env?.SUPABASE_URL||"").replace(/\/+$/,""),key=env?.SUPABASE_SERVICE_ROLE_KEY;
 if(!/^https:\/\//i.test(baseUrl)||typeof key!=="string"||key.length<32) throw new Error("Private execution storage is not configured.");
 return {baseUrl,key};
}
function headers(key,extra={}){return {apikey:key,Authorization:"Bearer "+key,Accept:"application/json",...extra};}
async function readJson(request,max=MAX_BODY){
 const raw=await request.text();if(raw.length>max)throw Object.assign(new Error("Request body is too large."),{status:413});
 try{return JSON.parse(raw);}catch{throw Object.assign(new Error("Request body must be valid JSON."),{status:400});}
}
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});}
async function dbRequest(env,path,init={},fetchImpl=fetch){
 const {baseUrl,key}=storageConfig(env);
 const response=await fetchImpl(baseUrl+"/rest/v1/"+path,{...init,headers:headers(key,init.headers||{})});
 if(!response.ok)throw new Error("Execution metadata storage failed ("+response.status+").");
 if(response.status===204)return [];
 const raw=await response.text();return raw?JSON.parse(raw):[];
}
async function signedOutputDownloadUrl(env,userId,jobId,job,fetchImpl=fetch){
 const output=job?.result?.output;
 if(!output)return null;
 if(output.bucket!=="astra-execution-outputs"||output.path!==userId+"/"+jobId+".zip"||
    typeof output.sha256!=="string"||!SHA.test(output.sha256)||!Number.isInteger(output.byteSize)||output.byteSize<1||output.byteSize>5242880)
  throw new Error("Execution output metadata failed validation.");
 const {baseUrl,key}=storageConfig(env);
 const response=await fetchImpl(baseUrl+"/storage/v1/object/sign/astra-execution-outputs/"+output.path,{
  method:"POST",headers:headers(key,{"Content-Type":"application/json"}),body:JSON.stringify({expiresIn:300})
 });
 if(!response.ok)throw new Error("Private output download signing failed ("+response.status+").");
 const signed=await response.json(),signedPath=signed?.signedURL||signed?.signedUrl;
 if(typeof signedPath!=="string")throw new Error("Storage returned an invalid output download URL.");
 const url=/^https:\/\//i.test(signedPath)?new URL(signedPath):new URL("/storage/v1"+(signedPath.startsWith("/")?signedPath:"/"+signedPath),baseUrl);
 if(url.origin!==new URL(baseUrl).origin)throw new Error("Storage returned an untrusted output download host.");
 return url.toString();
}
async function sha256(value){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
 return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function artifactValidation(body){
 if(!body||!Array.isArray(body.files)||body.files.length<1||body.files.length>40)throw Object.assign(new Error("Provide between 1 and 40 project files."),{status:400});
 if(body.target==="node"){
  const checked=validateNodeProjectFiles({files:body.files});
  if(!checked.ok)throw Object.assign(new Error(checked.error),{status:422});
  if(body.toolchain!=="node22")throw Object.assign(new Error("This Node execution lane currently supports only the pinned Node 22 toolchain."),{status:422});
  return {files:checked.project.files,target:"node",toolchain:"node22",fileCount:checked.project.files.length};
 }
 if(body.target==="web"){
  if(body.toolchain!=="static-web")throw Object.assign(new Error("Static web projects require the static-web toolchain."),{status:422});
  const staged=createRestrictedStaticProjectRunner().stage({files:body.files});
  return {files:staged.files,target:"web",toolchain:"static-web",fileCount:staged.files.length};
 }
 throw Object.assign(new Error("Unsupported execution artifact target."),{status:422});
}
export async function createAstraExecutionArtifact(env,userId,body,fetchImpl=fetch){
 if(!UUID.test(userId||""))throw new TypeError("Invalid signed-in account.");
 const checked=artifactValidation(body);
 const manifest=JSON.stringify({version:1,target:checked.target,toolchain:checked.toolchain,files:checked.files});
 const bytes=new TextEncoder().encode(manifest);
 if(bytes.byteLength<1||bytes.byteLength>250000)throw Object.assign(new Error("Project source exceeds the 250 KB artifact limit."),{status:413});
 const digest=await sha256(manifest),id=crypto.randomUUID(),path=userId+"/"+id+".json";
 const {baseUrl,key}=storageConfig(env);
 const upload=await fetchImpl(baseUrl+"/storage/v1/object/astra-execution-sources/"+path,{
  method:"POST",headers:headers(key,{"Content-Type":"application/json","x-upsert":"false"}),body:bytes
 });
 if(!upload.ok)throw new Error("Private source artifact upload failed ("+upload.status+").");
 try{
  const rows=await dbRequest(env,"astra_execution_artifacts",{method:"POST",headers:{"Content-Type":"application/json",Prefer:"return=representation"},
   body:JSON.stringify([{id,user_id:userId,object_path:path,manifest_sha256:digest,byte_size:bytes.byteLength,file_count:checked.fileCount,target:checked.target,toolchain:checked.toolchain}])},fetchImpl);
  const row=Array.isArray(rows)?rows[0]:rows;
  if(!row?.id)throw new Error("Artifact metadata was not persisted.");
  return {id:row.id,manifestSha256:digest,byteSize:bytes.byteLength,fileCount:checked.fileCount,target:checked.target,toolchain:checked.toolchain,status:"ready"};
 }catch(error){
  try{await fetchImpl(baseUrl+"/storage/v1/object/astra-execution-sources/"+path,{method:"DELETE",headers:headers(key)});}catch{}
  throw error;
 }
}
async function listJobs(env,userId,jobId=null,limit=20,fetchImpl=fetch){
 if(!UUID.test(userId||""))throw new TypeError("Invalid signed-in account.");
 const params=new URLSearchParams({select:"id,artifact_id,task_type,resource_class,status,attempts,max_attempts,result,error_code,last_error_code,created_at,updated_at,completed_at",user_id:"eq."+userId,order:"created_at.desc",limit:String(limit)});
 if(jobId)params.set("id","eq."+jobId);
 return dbRequest(env,"astra_execution_jobs?"+params.toString(),{},fetchImpl);
}
function executionQueueMessage(job){
 const status=String(job?.status||"").toLowerCase();
 if(status==="queued")return "Your job is safely queued. ASTRA will start it automatically when an execution slot becomes available.";
 if(status==="running")return "Your job is running in an isolated execution slot.";
 if(status==="succeeded")return "Your job completed successfully.";
 if(status==="failed")return "Your job could not be completed. Your original project files remain available.";
 if(status==="cancelled"||status==="canceled")return "Your job was cancelled.";
 return "ASTRA is checking your job status.";
}
export async function handleAstraExecutionQueueRequest({request,env,user,fetchImpl=fetch}={}){
 const url=new URL(request.url),path=url.pathname;
 try{
  if(path==="/agent/execution-capabilities"&&request.method==="GET"){
   return json({
    enabled:env.ASTRA_EXECUTION_QUEUE_ENABLED==="true",
    runnerConfigured:env.ASTRA_EXECUTION_RUNNER_READY==="true",
    targets:["node"],toolchain:"node22",maxFiles:40,maxBytes:250000,
    sourceStorage:"private",provider:env.ASTRA_EXECUTION_PROVIDER||"gvisor"
   });
  }
  if(path==="/agent/execution-submit"&&request.method==="POST"){
   const body=await readJson(request,MAX_BODY);
   if(typeof body?.message!=="string"||!Array.isArray(body?.files)||
      !["build","test"].includes(body?.taskType)||
      typeof body?.idempotencyKey!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(body.idempotencyKey))
    return json({error:"Execution submission requires the original request, project files, and an idempotency key."},400);
   const routing=routeAstraExecutionRequest({message:body.message,files:body.files,approvedTaskType:body.taskType});
   if(!routing.ok)return json({error:routing.error,status:routing.status},400);
   if(routing.status!=="ready")return json({ok:true,routing,status:routing.status});
   if(env.ASTRA_EXECUTION_QUEUE_ENABLED!=="true"||env.ASTRA_EXECUTION_RUNNER_READY!=="true")
    return json({ok:false,routing,error:"ASTRA's isolated runner is not live yet. No source files were uploaded and no code was executed."},503);
   if(env.ASTRA_EXECUTION_PROVIDER && !["gvisor","runr"].includes(env.ASTRA_EXECUTION_PROVIDER))
    return json({ok:false,routing,error:"ASTRA's configured execution provider is invalid. No source files were uploaded."},503);
   if(env.ASTRA_EXECUTION_PROVIDER==="runr") await ensureAstraRunrTenant(env,user.id,fetchImpl);
   let artifact;
   try{
    artifact=await createAstraExecutionArtifact(env,user.id,{target:"node",toolchain:"node22",files:body.files},fetchImpl);
    const job=await enqueueAstraExecutionJob(env,{userId:user.id,taskType:routing.taskType,idempotencyKey:body.idempotencyKey,
     payload:{artifact_id:artifact.id,manifest_sha256:artifact.manifestSha256,target:artifact.target,toolchain:artifact.toolchain}},fetchImpl);
    return json({ok:true,routing,artifact,job:{id:job.id,status:job.status,taskType:job.task_type,createdAt:job.created_at,queueMessage:executionQueueMessage(job)}},202);
   }catch(error){
    if(artifact?.id){
     const {baseUrl,key}=storageConfig(env);
     await Promise.allSettled([
      dbRequest(env,"astra_execution_artifacts?id=eq."+artifact.id+"&user_id=eq."+user.id,{method:"DELETE"},fetchImpl),
      fetchImpl(baseUrl+"/storage/v1/object/astra-execution-sources/"+user.id+"/"+artifact.id+".json",{method:"DELETE",headers:headers(key)})
     ]);
    }
    throw error;
   }
  }
  if(path==="/agent/execution-artifacts"&&request.method==="POST"){
   if(env.ASTRA_EXECUTION_QUEUE_ENABLED!=="true")return json({error:"ASTRA's isolated execution queue is not enabled yet. Your source files were not uploaded."},503);
   const body=await readJson(request);
   const artifact=await createAstraExecutionArtifact(env,user.id,body,fetchImpl);
   return json({ok:true,artifact,safety:"Source files were validated and stored privately. They were not executed."},201);
  }
  if(path==="/agent/execution-jobs"&&request.method==="POST"){
   if(env.ASTRA_EXECUTION_QUEUE_ENABLED!=="true"||env.ASTRA_EXECUTION_RUNNER_READY!=="true")
    return json({error:"ASTRA build/test execution is temporarily unavailable because an isolated runner is not ready. No code was executed."},503);
   const body=await readJson(request,8000);
   if(!UUID.test(body?.artifactId||"")||!["build","test","browser_test"].includes(body?.taskType)||
      typeof body?.idempotencyKey!=="string"||body.idempotencyKey.length<8||body.idempotencyKey.length>128)
    return json({error:"Invalid execution job request."},400);
   const artifacts=await dbRequest(env,"astra_execution_artifacts?"+new URLSearchParams({select:"id,manifest_sha256,target,toolchain,status",id:"eq."+body.artifactId,user_id:"eq."+user.id,limit:"1"}),{},fetchImpl);
   const artifact=Array.isArray(artifacts)?artifacts[0]:null;
   if(!artifact||artifact.status!=="ready")return json({error:"Source artifact was not found for this account."},404);
   if(artifact.target!=="node"||artifact.toolchain!=="node22"||!["build","test"].includes(body.taskType))
    return json({error:"This runner currently supports Node 22 build and test jobs only."},422);
   const job=await enqueueAstraExecutionJob(env,{userId:user.id,taskType:body.taskType,idempotencyKey:body.idempotencyKey,
    payload:{artifact_id:artifact.id,manifest_sha256:artifact.manifest_sha256,target:artifact.target,toolchain:artifact.toolchain}},fetchImpl);
   return json({ok:true,job:{id:job.id,status:job.status,taskType:job.task_type,createdAt:job.created_at}},202);
  }
  if(path==="/agent/execution-jobs"&&request.method==="GET"){
   const raw=Number(url.searchParams.get("limit")||20),limit=Number.isInteger(raw)?Math.max(1,Math.min(50,raw)):20;
   const jobs=await listJobs(env,user.id,null,limit,fetchImpl);
   return json({jobs:jobs.map(job=>({...job,queueMessage:executionQueueMessage(job)}))});
  }
  const match=path.match(/^\/agent\/execution-jobs\/([0-9a-f-]{36})$/i);
  if(match&&request.method==="GET"){
   if(!UUID.test(match[1]))return json({error:"Invalid job ID."},400);
   const rows=await listJobs(env,user.id,match[1],1,fetchImpl);
   if(!rows.length)return json({error:"Execution job not found."},404);
   const job=rows[0];
   const downloadUrl=await signedOutputDownloadUrl(env,user.id,match[1],job,fetchImpl);
   return json({job:{...job,queueMessage:executionQueueMessage(job),...(downloadUrl?{downloadUrl}: {})}});
  }
  if(match&&request.method==="DELETE"){
   if(!UUID.test(match[1]))return json({error:"Invalid job ID."},400);
   const cancelled=await cancelAstraExecutionJob(env,match[1],user.id,fetchImpl);
   return cancelled?json({ok:true,cancellationRequested:true}):json({error:"Job was not found or is already finished."},409);
  }
  return null;
 }catch(error){
  const status=Number.isInteger(error?.status)?error.status:503;
  return json({error:status===503?"ASTRA execution queue is temporarily unavailable.":String(error?.message||"Invalid request").slice(0,240)},status);
 }
}
