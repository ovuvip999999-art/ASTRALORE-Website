const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TASKS = new Set(["build","test","browser_test"]);
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

function config(env) {
  const baseUrl=String(env?.SUPABASE_URL||"").replace(/\/+$/,"");
  const key=env?.SUPABASE_SERVICE_ROLE_KEY;
  if(!/^https:\/\//i.test(baseUrl)||typeof key!=="string"||key.length<32) {
    const error=new Error("Private ASTRA execution queue storage is not configured.");
    error.code="EXECUTION_QUEUE_CONFIG_MISSING"; throw error;
  }
  return {baseUrl,key};
}
function headers(key,extra={}) { return {apikey:key,Authorization:"Bearer "+key,Accept:"application/json",...extra}; }
async function rpc(env,name,body,fetchImpl=fetch) {
  const {baseUrl,key}=config(env);
  const response=await fetchImpl(baseUrl+"/rest/v1/rpc/"+name,{
    method:"POST",headers:headers(key,{"Content-Type":"application/json"}),body:JSON.stringify(body)
  });
  if(!response.ok) {
    const error=new Error("ASTRA execution queue rejected "+name+" (HTTP "+response.status+").");
    error.httpStatus=response.status;error.code="EXECUTION_QUEUE_RPC_FAILED";throw error;
  }
  return response.json();
}
function validateId(value,label) {
  if(typeof value!=="string"||!UUID.test(value)) throw new TypeError("Invalid ASTRA execution "+label+".");
}
function validateWorker(workerId) {
  if(typeof workerId!=="string"||workerId.trim().length<1||workerId.length>100) throw new TypeError("Invalid ASTRA execution worker identity.");
}
function validateLease(jobId,leaseToken) {
  validateId(jobId,"job ID");validateId(leaseToken,"lease token");
}
function boundedObject(value,maxBytes,label) {
  if(!value||typeof value!=="object"||Array.isArray(value)) throw new TypeError("Invalid ASTRA execution "+label+".");
  let json;
  try{json=JSON.stringify(value);}catch{throw new TypeError("Invalid ASTRA execution "+label+".");}
  if(typeof json!=="string"||new TextEncoder().encode(json).byteLength>maxBytes) throw new TypeError("ASTRA execution "+label+" exceeds its size limit.");
  return value;
}
export async function enqueueAstraExecutionJob(env,input,fetchImpl=fetch) {
  if(!input||!UUID.test(input.userId||"")||!TASKS.has(input.taskType)||
    typeof input.idempotencyKey!=="string"||input.idempotencyKey.length<8||input.idempotencyKey.length>128) {
    throw new TypeError("Invalid ASTRA execution queue request.");
  }
  const payload=boundedObject(input.payload,16384,"job payload");
  return rpc(env,"astra_enqueue_execution_job",{
    p_user_id:input.userId,p_task_type:input.taskType,p_payload:payload,p_idempotency_key:input.idempotencyKey
  },fetchImpl);
}
export async function claimAstraExecutionJob(env,workerId,leaseSeconds=120,fetchImpl=fetch) {
  validateWorker(workerId);
  if(!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>600) throw new TypeError("Invalid ASTRA execution lease duration.");
  return rpc(env,"astra_claim_execution_job",{p_worker_id:workerId,p_lease_seconds:leaseSeconds},fetchImpl);
}
export async function heartbeatAstraExecutionJob(env,jobId,leaseToken,leaseSeconds=120,fetchImpl=fetch) {
  validateLease(jobId,leaseToken);
  if(!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>600) throw new TypeError("Invalid ASTRA execution lease duration.");
  return rpc(env,"astra_heartbeat_execution_job",{p_job_id:jobId,p_lease_token:leaseToken,p_lease_seconds:leaseSeconds},fetchImpl);
}
export async function finishAstraExecutionJob(env,jobId,leaseToken,result,fetchImpl=fetch) {
  validateLease(jobId,leaseToken);
  const safeResult=boundedObject(result,8192,"result metadata");
  return rpc(env,"astra_finish_execution_job",{p_job_id:jobId,p_lease_token:leaseToken,p_result:safeResult},fetchImpl);
}
export async function failAstraExecutionJob(env,jobId,leaseToken,errorCode,retryable=true,fetchImpl=fetch) {
  validateLease(jobId,leaseToken);
  if(typeof errorCode!=="string"||!ERROR_CODE.test(errorCode)) throw new TypeError("Invalid ASTRA execution error code.");
  return rpc(env,"astra_fail_execution_job",{p_job_id:jobId,p_lease_token:leaseToken,p_error_code:errorCode,p_retryable:retryable===true},fetchImpl);
}
export async function cancelAstraExecutionJob(env,jobId,userId,fetchImpl=fetch) {
  validateId(jobId,"job ID");validateId(userId,"user ID");
  return rpc(env,"astra_cancel_execution_job",{p_job_id:jobId,p_user_id:userId},fetchImpl);
}
export { TASKS as ASTRA_EXECUTION_QUEUE_TASKS };
