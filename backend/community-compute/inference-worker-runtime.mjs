import {
  ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
  signCommunityWorkerMessage,
  verifyCommunityWorkerMessage
} from "./worker-protocol.mjs";

const REVISION=/^sha256:[a-f0-9]{64}$/;
const SAFE_ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const MAX_MESSAGES=32;
const MAX_MESSAGE_CHARS=32_000;
const MAX_TOTAL_CHARS=64_000;
const MAX_OUTPUT_CHARS=64_000;

function record(value){return Boolean(value)&&typeof value==="object"&&!Array.isArray(value);}
function exactKeys(value,keys){return record(value)&&Object.keys(value).sort().join("|")===[...keys].sort().join("|");}
function fail(code){const error=new Error(code);error.code=code;return error;}
function validateLease(payload,{workerId,modelId,modelRevision,nowMs}){
  const keys=["protocolVersion","type","requestId","leaseId","workerId","model","modelRevision","issuedAt","expiresAt","messages","generation","privacy","nonce"];
  if(!exactKeys(payload,keys)||payload.protocolVersion!==ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION||
    payload.type!=="inference.lease"||payload.workerId!==workerId||
    payload.model!==modelId||payload.modelRevision!==modelRevision||
    !SAFE_ID.test(payload.requestId||"")||!SAFE_ID.test(payload.leaseId||"")||
    !Number.isSafeInteger(payload.issuedAt)||!Number.isSafeInteger(payload.expiresAt)||
    payload.issuedAt>nowMs+30_000||payload.expiresAt<=nowMs||
    payload.expiresAt-payload.issuedAt>10*60_000)
    throw fail("NADI_INFERENCE_LEASE_BINDING_INVALID");
  if(!Array.isArray(payload.messages)||payload.messages.length<1||payload.messages.length>MAX_MESSAGES)
    throw fail("NADI_INFERENCE_MESSAGES_INVALID");
  let total=0;
  for(const message of payload.messages){
    if(!exactKeys(message,["role","content"])||!["user","assistant"].includes(message.role)||
      typeof message.content!=="string"||!message.content.trim()||message.content.length>MAX_MESSAGE_CHARS)
      throw fail("NADI_INFERENCE_MESSAGE_NOT_ALLOWED");
    total+=message.content.length;
  }
  if(total>MAX_TOTAL_CHARS)throw fail("NADI_INFERENCE_PAYLOAD_TOO_LARGE");
  if(!exactKeys(payload.generation,["maxTokens","temperature"])||
    !Number.isSafeInteger(payload.generation.maxTokens)||payload.generation.maxTokens<1||
    payload.generation.maxTokens>8192||typeof payload.generation.temperature!=="number"||
    !Number.isFinite(payload.generation.temperature)||payload.generation.temperature<0||
    payload.generation.temperature>2)
    throw fail("NADI_INFERENCE_SETTINGS_INVALID");
  if(!exactKeys(payload.privacy,["profile","consentReceiptId","includesUserIdentity","includesConnectedAppCredentials","includesToolExecutionCredentials"])||
    payload.privacy.profile!=="user-consented-content-only"||
    !SAFE_ID.test(payload.privacy.consentReceiptId||"")||
    payload.privacy.includesUserIdentity!==false||
    payload.privacy.includesConnectedAppCredentials!==false||
    payload.privacy.includesToolExecutionCredentials!==false)
    throw fail("NADI_INFERENCE_PRIVACY_CONTRACT_INVALID");
}

/**
 * Inference-capable worker task executor. It accepts only controller-signed,
 * short-lived leases for one pinned model and returns a signed, bounded result.
 * The supplied model runtime receives no account identity, tools, credentials,
 * memory, files, or connected-app context.
 */
export function createNadiInferenceWorkerExecutor({
  workerId,secret,modelId,modelRevision,runModel,consumeControllerNonce,
  now=()=>Date.now(),maxExecutionMs=120_000
}={}){
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/.test(workerId||"")||
    typeof secret!=="string"||secret.length<32||
    typeof modelId!=="string"||!modelId.trim()||modelId.length>160||
    !REVISION.test(modelRevision||"")||typeof runModel!=="function"||
    typeof consumeControllerNonce!=="function"||
    !Number.isSafeInteger(maxExecutionMs)||maxExecutionMs<1_000||maxExecutionMs>600_000)
    throw new TypeError("NADI inference worker configuration is incomplete.");

  return Object.freeze({
    async execute(envelope,{signal}={}){
      if(!record(envelope)||!record(envelope.payload)||typeof envelope.signature!=="string")
        throw fail("NADI_INFERENCE_ENVELOPE_INVALID");
      const payload=envelope.payload;
      const current=now();
      validateLease(payload,{workerId,modelId,modelRevision,nowMs:current});
      const verified=await verifyCommunityWorkerMessage({
        secret,payload,signature:envelope.signature,nowMs:current,
        consumeNonce:consumeControllerNonce,maxClockSkewMs:10*60_000
      });
      if(!verified.valid)throw fail("NADI_INFERENCE_SIGNATURE_"+verified.reason);
      if(signal?.aborted)throw signal.reason||fail("NADI_INFERENCE_CANCELLED");

      const controller=new AbortController();
      const abort=()=>controller.abort(signal?.reason||fail("NADI_INFERENCE_CANCELLED"));
      signal?.addEventListener("abort",abort,{once:true});
      const timer=setTimeout(()=>controller.abort(fail("NADI_INFERENCE_TIMEOUT")),Math.min(maxExecutionMs,payload.expiresAt-current));
      try{
        const output=await runModel(payload.messages.map(message=>({role:message.role,content:message.content})),{
          modelId,modelRevision,signal:controller.signal,
          maxTokens:payload.generation.maxTokens,
          temperature:payload.generation.temperature,
          metadata:Object.freeze({purpose:"consented-community-inference",requestId:payload.requestId,leaseId:payload.leaseId})
        });
        if(controller.signal.aborted)throw controller.signal.reason||fail("NADI_INFERENCE_CANCELLED");
        if(typeof output!=="string"||!output.trim()||output.length>MAX_OUTPUT_CHARS)
          throw fail("NADI_INFERENCE_OUTPUT_INVALID");
        const resultPayload={
          protocolVersion:ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
          type:"inference.result",workerId,requestId:payload.requestId,
          leaseId:payload.leaseId,modelId,modelRevision,
          issuedAt:now(),nonce:Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,"0")).join(""),
          output
        };
        const signature=await signCommunityWorkerMessage(secret,resultPayload);
        return Object.freeze({payload:Object.freeze(resultPayload),signature});
      }catch(error){
        if(controller.signal.aborted)throw controller.signal.reason||fail("NADI_INFERENCE_CANCELLED");
        throw error;
      }finally{
        clearTimeout(timer);
        signal?.removeEventListener("abort",abort);
      }
    }
  });
}
