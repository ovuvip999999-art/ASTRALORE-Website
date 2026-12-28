import { resolveAstraRunrTenantId } from "./runr-sandbox-client.mjs";
import { claimAstraExecutionJob, failAstraExecutionJob, releaseAstraExecutionJob } from "./distributed-execution-queue.mjs";

function config(env){
 const baseUrl=String(env?.SUPABASE_URL||"").replace(/\/+$/,""),key=env?.SUPABASE_SERVICE_ROLE_KEY;
 const runnerUrl=String(env?.ASTRA_EXECUTION_RUNNER_URL||"").replace(/\/+$/,""),token=env?.ASTRA_EXECUTION_RUNNER_TOKEN;
 const callbackUrl=String(env?.ASTRA_EXECUTION_CALLBACK_URL||"");
 if(env?.ASTRA_EXECUTION_QUEUE_ENABLED!=="true"||env?.ASTRA_EXECUTION_RUNNER_READY!=="true")return null;
 if(!/^https:\/\//i.test(baseUrl)||typeof key!=="string"||key.length<32||
    !/^https:\/\//i.test(runnerUrl)||typeof token!=="string"||token.length<32||
    !/^https:\/\//i.test(callbackUrl))throw new Error("Isolated execution runner configuration is incomplete.");
 const provider=env.ASTRA_EXECUTION_PROVIDER||"gvisor";
 if(!["gvisor","runr"].includes(provider))throw new Error("Unsupported ASTRA execution provider.");
 return {baseUrl,key,runnerUrl,token,callbackUrl,provider};
}
function headers(key,extra={}){return {apikey:key,Authorization:"Bearer "+key,Accept:"application/json",...extra};}
async function readJson(response){try{return await response.json();}catch{return null;}}
async function runnerHealthy(cfg,fetchImpl){
 try{
  const response=await fetchImpl(cfg.runnerUrl+"/healthz",{
   method:"GET",redirect:"error",signal:AbortSignal.timeout(5000),
   headers:{Authorization:"Bearer "+cfg.token,Accept:"application/json"}
  });
  if(!response.ok)return false;
  const health=await readJson(response);
  return health?.ok===true&&(!health.provider||health.provider===cfg.provider);
 }catch{return false;}
}
export async function dispatchNextAstraExecutionJob(env,{fetchImpl=fetch,workerId="astra-preview-dispatcher"}={}){
 const cfg=config(env);if(!cfg)return {status:"disabled"};
 if(!(await runnerHealthy(cfg,fetchImpl)))return {status:"runner_unavailable"};
 const job=await claimAstraExecutionJob(env,workerId,120,fetchImpl);
 if(!job)return {status:"idle"};
 try{
  const query=new URLSearchParams({select:"id,user_id,object_path,manifest_sha256,byte_size,target,toolchain,status",id:"eq."+job.artifact_id,user_id:"eq."+job.user_id,status:"eq.ready",limit:"1"});
  const artifactResponse=await fetchImpl(cfg.baseUrl+"/rest/v1/astra_execution_artifacts?"+query,{
   headers:headers(cfg.key)
  });
  if(!artifactResponse.ok)throw Object.assign(new Error("Source artifact metadata unavailable."),{retryable:true,code:"ARTIFACT_LOOKUP_FAILED"});
  const rows=await readJson(artifactResponse),artifact=Array.isArray(rows)?rows[0]:null;
  if(!artifact||artifact.manifest_sha256!==job.payload?.manifest_sha256||
     artifact.target!==job.payload?.target||artifact.toolchain!==job.payload?.toolchain)
   throw Object.assign(new Error("Source artifact integrity check failed."),{retryable:false,code:"ARTIFACT_INTEGRITY_FAILED"});
  const signedResponse=await fetchImpl(cfg.baseUrl+"/storage/v1/object/sign/astra-execution-sources/"+artifact.object_path,{
   method:"POST",headers:headers(cfg.key,{"Content-Type":"application/json"}),body:JSON.stringify({expiresIn:300})
  });
  if(!signedResponse.ok)throw Object.assign(new Error("Could not create a short-lived source URL."),{retryable:true,code:"ARTIFACT_SIGNING_FAILED"});
  const signed=await readJson(signedResponse),signedPath=signed?.signedURL||signed?.signedUrl;
  if(typeof signedPath!=="string")throw Object.assign(new Error("Storage returned an invalid signed URL."),{retryable:true,code:"ARTIFACT_SIGNING_INVALID"});
  const artifactUrl=/^https:\/\//i.test(signedPath)?signedPath:cfg.baseUrl+"/storage/v1"+(signedPath.startsWith("/")?signedPath:"/"+signedPath);
  const outputPath=job.user_id+"/"+job.id+".zip";
  const outputSignResponse=await fetchImpl(cfg.baseUrl+"/storage/v1/object/upload/sign/astra-execution-outputs/"+outputPath,{
   method:"POST",headers:headers(cfg.key,{"Content-Type":"application/json","x-upsert":"true"}),body:"{}"
  });
  if(!outputSignResponse.ok)throw Object.assign(new Error("Could not create a private output upload token."),{retryable:true,code:"OUTPUT_SIGNING_FAILED"});
  const outputSign=await readJson(outputSignResponse);
  if(typeof outputSign?.token!=="string"||outputSign.token.length<16)throw Object.assign(new Error("Storage returned an invalid output upload token."),{retryable:true,code:"OUTPUT_SIGNING_INVALID"});
  const runrTenantId=cfg.provider==="runr"?await resolveAstraRunrTenantId(env,job.user_id,fetchImpl):null;
  const response=await fetchImpl(cfg.runnerUrl+"/v1/jobs",{
   method:"POST",headers:{"Authorization":"Bearer "+cfg.token,"Content-Type":"application/json","Accept":"application/json"},
   body:JSON.stringify({jobId:job.id,taskType:job.task_type,resourceClass:job.resource_class,leaseToken:job.lease_token,
    leaseSeconds:120,callbackUrl:cfg.callbackUrl+"/internal/execution-jobs/"+job.id,
    artifact:{url:artifactUrl,sha256:artifact.manifest_sha256,byteSize:artifact.byte_size,target:artifact.target,toolchain:artifact.toolchain},
    ...(runrTenantId?{runrTenantId}:{}),
    outputUpload:{bucket:"astra-execution-outputs",path:outputPath,token:outputSign.token}})
  });
  if(response.status!==202){const capacityBackpressure=[408,409,425,429].includes(response.status);throw Object.assign(new Error("Isolated runner did not accept the job."),{capacityBackpressure,retryable:!capacityBackpressure&&response.status>=500,code:capacityBackpressure?"RUNNER_CAPACITY_BUSY":"RUNNER_REJECTED"});}
  return {status:"dispatched",jobId:job.id};
 }catch(error){
  const code=/^[A-Z][A-Z0-9_]{1,63}$/.test(error?.code||"")?error.code:"RUNNER_DISPATCH_FAILED";
  if(error?.capacityBackpressure){
   try{const released=await releaseAstraExecutionJob(env,job.id,job.lease_token,job.attempts,15,fetchImpl);if(released)return {status:"queued_capacity",jobId:job.id,errorCode:code};}catch{}
  }
  try{await failAstraExecutionJob(env,job.id,job.lease_token,code,error?.retryable!==false,fetchImpl);}catch{}
  return {status:"dispatch_failed",jobId:job.id,errorCode:code};
 }
}
export function isAstraExecutionRunnerConfigured(env){try{return Boolean(config(env));}catch{return false;}}
