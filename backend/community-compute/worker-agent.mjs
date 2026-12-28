import {
  ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
  signCommunityWorkerMessage,
  verifyCommunityWorkerMessage
} from "./worker-protocol.mjs";

const REVISION_PATTERN=/^sha256:[a-f0-9]{64}$/;
function randomNonce() {
  const bytes=new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
function isRecord(value){return Boolean(value)&&typeof value==="object"&&!Array.isArray(value);}
async function readJson(response,maxBytes=12_000){
  const reader=response.body?.getReader();
  if(!reader){
    const raw=await response.arrayBuffer();
    if(raw.byteLength>maxBytes)throw new Error("NADI_GATEWAY_RESPONSE_TOO_LARGE");
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
  }
  const chunks=[];let total=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>maxBytes){await reader.cancel();throw new Error("NADI_GATEWAY_RESPONSE_TOO_LARGE");}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
function sleep(ms,signal){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted) return reject(signal.reason||new Error("Aborted"));
    const timer=setTimeout(done,ms);
    function done(){signal?.removeEventListener("abort",abort);resolve();}
    function abort(){clearTimeout(timer);reject(signal.reason||new Error("Aborted"));}
    signal?.addEventListener("abort",abort,{once:true});
  });
}

/**
 * Create a pull-based community worker agent. The caller supplies its local
 * model runtime and a durable local nonce store; this module never receives
 * ASTRA account credentials, user history, tools, memory or app integrations.
 */
export function createNadiWorkerAgent({
  gatewayUrl,workerId,secret,modelId,modelRevision,runModel,
  consumeControllerNonce,fetchImpl=globalThis.fetch,now=()=>Date.now()
}={}){
  let origin;
  try{const u=new URL(gatewayUrl);const host=u.hostname.toLowerCase();
    const ipLiteral=host.startsWith("[")||/^\\d{1,3}(?:\\.\\d{1,3}){3}$/.test(host);
    if(u.protocol!=="https:"||u.username||u.password||u.pathname!=="/"||u.search||u.hash||
       ipLiteral||host==="localhost"||host.endsWith(".localhost")||host.endsWith(".local"))throw new Error();origin=u.origin;}
  catch{throw new TypeError("NADI_GATEWAY_URL must be a public HTTPS origin.");}
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/.test(workerId||"") ||
     typeof secret!=="string"||secret.length<32 ||
     typeof modelId!=="string"||!modelId.trim()||!REVISION_PATTERN.test(modelRevision||"") ||
     typeof runModel!=="function"||typeof consumeControllerNonce!=="function"||typeof fetchImpl!=="function"){
    throw new TypeError("NADI worker agent configuration is incomplete.");
  }

  async function post(path,envelope){
    const response=await fetchImpl(origin+path,{
      method:"POST",redirect:"error",
      headers:{"content-type":"application/json","accept":"application/json","cache-control":"no-store"},
      signal:AbortSignal.timeout(15_000),
      body:JSON.stringify(envelope)
    });
    if(response.status===204)return null;
    if(!response.ok)throw new Error("NADI_GATEWAY_HTTP_"+response.status);
    return readJson(response);
  }

  async function runOnce(){
    const pollPayload={
      protocolVersion:ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
      type:"benchmark.poll",workerId,issuedAt:now(),nonce:randomNonce()
    };
    const pollSignature=await signCommunityWorkerMessage(secret,pollPayload);
    const challengeEnvelope=await post("/v1/worker/poll",{payload:pollPayload,signature:pollSignature});
    if(!challengeEnvelope)return false;
    if(!isRecord(challengeEnvelope)||!isRecord(challengeEnvelope.payload)||typeof challengeEnvelope.signature!=="string"){
      throw new Error("NADI_GATEWAY_CHALLENGE_ENVELOPE_INVALID");
    }
    const challenge=challengeEnvelope.payload;
    const verified=await verifyCommunityWorkerMessage({
      secret,payload:challenge,signature:challengeEnvelope.signature,nowMs:now(),
      consumeNonce:consumeControllerNonce
    });
    if(!verified.valid)throw new Error("NADI_CONTROLLER_CHALLENGE_"+verified.reason);
    if(challenge.type!=="benchmark.challenge"||
       challenge.protocolVersion!==ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION||
       challenge.workerId!==workerId||challenge.modelId!==modelId||
       challenge.modelRevision!==modelRevision||
       !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(challenge.challengeId||"")||
       !Number.isSafeInteger(challenge.challengeIndex)||
       typeof challenge.prompt!=="string"||challenge.prompt.length<1||challenge.prompt.length>2048){
      throw new Error("NADI_CONTROLLER_CHALLENGE_BINDING_INVALID");
    }
    const text=await runModel(challenge.prompt,{
      modelId,modelRevision,signal:undefined,
      metadata:{purpose:"synthetic-benchmark",challengeId:challenge.challengeId}
    });
    if(typeof text!=="string"||text.length<1||text.length>4096)throw new Error("NADI_MODEL_OUTPUT_INVALID");
    const resultPayload={
      protocolVersion:ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
      type:"benchmark.result",workerId,modelId,modelRevision,
      challengeId:challenge.challengeId,challengeIndex:challenge.challengeIndex,
      issuedAt:now(),nonce:randomNonce(),text
    };
    const signature=await signCommunityWorkerMessage(secret,resultPayload);
    await post("/v1/worker/result",{payload:resultPayload,signature});
    return true;
  }

  async function start({signal,pollIntervalMs=1000,onError=()=>{}}={}){
    if(!Number.isSafeInteger(pollIntervalMs)||pollIntervalMs<250||pollIntervalMs>10_000){
      throw new TypeError("pollIntervalMs must be between 250 and 10000.");
    }
    while(!signal?.aborted){
      try{
        const worked=await runOnce();
        if(!worked)await sleep(pollIntervalMs,signal);
      }catch(error){
        if(signal?.aborted)break;
        onError(error);
        await sleep(Math.min(10_000,pollIntervalMs*2),signal);
      }
    }
  }
  return Object.freeze({runOnce,start});
}
