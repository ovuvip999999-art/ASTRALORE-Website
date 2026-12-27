import { heartbeatAstraExecutionJob, finishAstraExecutionJob, failAstraExecutionJob } from "./distributed-execution-queue.mjs";
import { normalizeExecutionDiagnostics } from "./execution-diagnostics.mjs";
import { verifyBehaviorPassport } from "./behavior-passport.mjs";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function equalSecret(a,b){
 if(typeof a!=="string"||typeof b!=="string"||a.length===0||b.length<32)return false;
 let diff=a.length^b.length;const n=Math.max(a.length,b.length);
 for(let i=0;i<n;i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});}
export async function handleAstraExecutionRunnerCallback({request,env,jobId,action,fetchImpl=fetch}={}){
 if(request.method!=="POST")return json({error:"Method not allowed."},405);
 if(env.ASTRA_EXECUTION_QUEUE_ENABLED!=="true"||env.ASTRA_EXECUTION_RUNNER_READY!=="true")return json({error:"Runner callbacks are disabled."},503);
 const configuredToken=env.ASTRA_EXECUTION_RUNNER_TOKEN;
 const authorization=request.headers.get("Authorization")||"";
 const token=authorization.startsWith("Bearer ")?authorization.slice(7):"";
 if(!equalSecret(token,configuredToken))return json({error:"Unauthorized runner callback."},401);
 if(!UUID.test(jobId||"")||!["heartbeat","complete","fail"].includes(action))return json({error:"Invalid runner callback."},400);
 let body;try{const raw=await request.text();if(raw.length>10000)return json({error:"Callback payload too large."},413);body=JSON.parse(raw);}catch{return json({error:"Invalid callback JSON."},400);}
 if(!UUID.test(body?.leaseToken||""))return json({error:"Invalid runner lease."},400);
 if(body.diagnostics!==undefined&&(!body.diagnostics||typeof body.diagnostics!=="object"||Array.isArray(body.diagnostics)))return json({error:"Invalid execution diagnostics."},400);
 const diagnostics=normalizeExecutionDiagnostics(body.diagnostics);
 try{
  if(action==="heartbeat"){
   const ok=await heartbeatAstraExecutionJob(env,jobId,body.leaseToken,Number.isInteger(body.leaseSeconds)?body.leaseSeconds:120,fetchImpl);
   return ok?json({ok:true}):json({error:"Lease expired or no longer owned by this runner."},409);
  }
  if(action==="complete"){
   const summary=typeof body.summary==="string"?body.summary.slice(0,1000):"Execution completed.";
   const checks=Array.isArray(body.checks)?body.checks.slice(0,20).map(x=>String(x).slice(0,100)):[];
   const durationMs=Number.isInteger(body.durationMs)?Math.max(0,Math.min(600000,body.durationMs)):0;
   let behaviorPassport;
   if(body.behaviorPassport!==undefined){
    const serialized=JSON.stringify(body.behaviorPassport);
    if(typeof serialized!=="string"||new TextEncoder().encode(serialized).byteLength>6000)
     return json({error:"Behavior Passport exceeds its callback size limit."},413);
    const verified=await verifyBehaviorPassport(body.behaviorPassport);
    if(!verified.valid||body.behaviorPassport.coverage?.passed<1||
       body.behaviorPassport.coverage?.failed!==0||
       body.behaviorPassport.observations?.some(item=>item.status!=="passed"))
     return json({error:"Runner Behavior Passport failed integrity or evidence validation."},400);
    behaviorPassport=body.behaviorPassport;
   }
   const output=body.output;
   const outputPathParts=typeof output?.path==="string"?output.path.split("/"):[];
   if(!output||output.bucket!=="astra-execution-outputs"||
      outputPathParts.length!==2||!UUID.test(outputPathParts[0])||outputPathParts[1]!==jobId+".zip"||
      typeof output.sha256!=="string"||!/^[a-f0-9]{64}$/.test(output.sha256)||
      !Number.isInteger(output.byteSize)||output.byteSize<1||output.byteSize>5242880||
      output.contentType!=="application/zip"||output.fileName!=="project.zip")return json({error:"Invalid output artifact metadata."},400);
   const ok=await finishAstraExecutionJob(env,jobId,body.leaseToken,{summary,checks,durationMs,...(diagnostics?{diagnostics}:{}),...(behaviorPassport?{behaviorPassport}:{}),output:{bucket:output.bucket,path:output.path,sha256:output.sha256,byteSize:output.byteSize,contentType:output.contentType,fileName:output.fileName}},fetchImpl);
   return ok?json({ok:true}):json({error:"Job lease was lost or cancellation was requested."},409);
  }
  if(typeof body.errorCode!=="string"||!/^[A-Z][A-Z0-9_]{1,63}$/.test(body.errorCode))return json({error:"Invalid runner error code."},400);
  const status=await failAstraExecutionJob(env,jobId,body.leaseToken,body.errorCode,body.retryable===true,fetchImpl,diagnostics||{});
  return status==="lease_lost"?json({error:"Job lease was lost."},409):json({ok:true,status});
 }catch{return json({error:"Runner callback could not be persisted."},503);}
}
