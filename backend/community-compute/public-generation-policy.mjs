const MODEL_REVISION=/^sha256:[a-f0-9]{64}$/;
const MAX_MESSAGES=32;
const MAX_MESSAGE_CHARS=32_000;
const MAX_TOTAL_CHARS=64_000;

function record(value){return Boolean(value)&&typeof value==="object"&&!Array.isArray(value);}
function fail(code){const error=new Error(code);error.code=code;return error;}

/**
 * Construct the only payload shape that may cross the community-inference
 * boundary. System/developer messages, tools, files, account data and unknown
 * fields are rejected rather than silently forwarded.
 */
export function createNadiRemoteInferencePayload({messages,maxTokens=1024,temperature=0.2}={}){
  if(!Array.isArray(messages)||messages.length<1||messages.length>MAX_MESSAGES)
    throw fail("NADI_REMOTE_MESSAGES_INVALID");
  if(!Number.isSafeInteger(maxTokens)||maxTokens<1||maxTokens>8192||
    typeof temperature!=="number"||!Number.isFinite(temperature)||temperature<0||temperature>2)
    throw fail("NADI_REMOTE_GENERATION_SETTINGS_INVALID");
  let total=0;
  const safeMessages=messages.map((message,index)=>{
    if(!record(message)||Object.keys(message).sort().join("|")!=="content|role"||
      !["user","assistant"].includes(message.role)||typeof message.content!=="string"||
      !message.content.trim()||message.content.length>MAX_MESSAGE_CHARS)
      throw fail("NADI_REMOTE_MESSAGE_NOT_ALLOWED_"+index);
    total+=message.content.length;
    return Object.freeze({role:message.role,content:message.content});
  });
  if(total>MAX_TOTAL_CHARS)throw fail("NADI_REMOTE_PAYLOAD_TOO_LARGE");
  return Object.freeze({
    messages:Object.freeze(safeMessages),
    generation:Object.freeze({maxTokens,temperature})
  });
}

/**
 * Fail-closed route policy. This function makes no network calls and does not
 * grant consent, reserve Stars, or claim capacity; those must be independently
 * verified by the trusted backend before remote dispatch.
 */
export function selectNadiGenerationRoute({
  local={},remote={},fallbackAvailable=true
}={}){
  const localRevision=typeof local.modelRevision==="string"&&MODEL_REVISION.test(local.modelRevision);
  if(local.available===true&&local.qualityEligible===true&&
    typeof local.modelId==="string"&&local.modelId.length>2&&localRevision&&
    local.capacityAvailable===true){
    return Object.freeze({route:"local",reason:"LOCAL_MODEL_READY",modelId:local.modelId,modelRevision:local.modelRevision});
  }

  const remoteReady=remote.explicitConsent===true&&remote.receiptVerified===true&&
    remote.starsAuthorized===true&&remote.directoryVerified===true&&
    remote.gatewayAvailable===true&&remote.capacityAvailable===true&&
    remote.modelCompatible===true&&typeof remote.modelId==="string"&&
    remote.modelId.length>2&&typeof remote.modelRevision==="string"&&
    MODEL_REVISION.test(remote.modelRevision);
  if(remoteReady){
    return Object.freeze({route:"community",reason:"CONSENTED_VERIFIED_CAPACITY",modelId:remote.modelId,modelRevision:remote.modelRevision});
  }

  if(fallbackAvailable===true){
    const reason=remote.explicitConsent!==true?"REMOTE_CONSENT_NOT_GRANTED":
      remote.receiptVerified!==true?"REMOTE_CONSENT_RECEIPT_NOT_VERIFIED":
      remote.starsAuthorized!==true?"STARS_NOT_AUTHORIZED":
      remote.directoryVerified!==true?"GATEWAY_DIRECTORY_NOT_VERIFIED":
      remote.gatewayAvailable!==true?"NO_VERIFIED_GATEWAY":
      remote.capacityAvailable!==true?"NO_REMOTE_CAPACITY":
      remote.modelCompatible!==true?"REMOTE_MODEL_NOT_COMPATIBLE":"AI_ROUTE_UNAVAILABLE";
    return Object.freeze({route:"deterministic",reason});
  }
  return Object.freeze({route:"unavailable",reason:"NO_ELIGIBLE_GENERATION_CAPACITY"});
}
