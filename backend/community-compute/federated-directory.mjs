import { createPublicKey, verify as verifySignature } from "node:crypto";
import { isIP } from "node:net";

const KEY_ID=/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;
const GATEWAY_ID=/^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const MAX_DIRECTORY_LIFETIME_MS=15*60_000;
const MAX_CLOCK_SKEW_MS=30_000;

function record(value){return Boolean(value)&&typeof value==="object"&&!Array.isArray(value);}
function exactKeys(value,keys){return record(value)&&Object.keys(value).sort().join("|")===[...keys].sort().join("|");}
function canonical(value){
  if(value===null||typeof value==="string"||typeof value==="boolean")return JSON.stringify(value);
  if(typeof value==="number"){if(!Number.isFinite(value))throw new TypeError("NON_CANONICAL_NUMBER");return JSON.stringify(value);}
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(record(value)){
    const proto=Object.getPrototypeOf(value);
    if(proto!==Object.prototype&&proto!==null)throw new TypeError("NON_CANONICAL_OBJECT");
    return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  }
  throw new TypeError("NON_CANONICAL_VALUE");
}
function publicKey(value){
  try{
    if(value?.type==="public"&&value.asymmetricKeyType==="ed25519")return value;
    if(typeof value==="string"&&value.includes("PRIVATE KEY"))throw new Error("private key not allowed");
    const key=createPublicKey(value);
    if(key.type!=="public"||key.asymmetricKeyType!=="ed25519")throw new Error("Ed25519 public key required");
    return key;
  }catch{throw new Error("NADI_DIRECTORY_TRUST_KEY_INVALID");}
}
function verifyEnvelope(envelope,trustedKeys){
  if(!exactKeys(envelope,["keyId","payload","signature"])||!KEY_ID.test(envelope.keyId||"")||typeof envelope.signature!=="string")throw new Error("NADI_DIRECTORY_ENVELOPE_INVALID");
  const key=trustedKeys instanceof Map?trustedKeys.get(envelope.keyId):trustedKeys?.[envelope.keyId];
  if(!key)throw new Error("NADI_DIRECTORY_SIGNING_KEY_UNTRUSTED");
  let signature;
  try{signature=Buffer.from(envelope.signature,"base64url");}catch{throw new Error("NADI_DIRECTORY_SIGNATURE_INVALID");}
  if(signature.length!==64||!verifySignature(null,Buffer.from(canonical(envelope.payload)),publicKey(key),signature))throw new Error("NADI_DIRECTORY_SIGNATURE_INVALID");
  return envelope.payload;
}
function validateOrigin(origin){
  if(typeof origin!=="string"||origin.length>253)throw new Error("NADI_DIRECTORY_GATEWAY_ORIGIN_INVALID");
  let url;
  try{url=new URL(origin);}catch{throw new Error("NADI_DIRECTORY_GATEWAY_ORIGIN_INVALID");}
  const host=url.hostname.toLowerCase();
  if(url.protocol!=="https:"||url.username||url.password||url.pathname!=="/"||url.search||url.hash||
    isIP(host)!==0||!host.includes(".")||host.endsWith(".")||
    host==="localhost"||host.endsWith(".localhost")||host.endsWith(".local")||
    host.endsWith(".internal")||host.endsWith(".test")||host.endsWith(".invalid")||
    host.endsWith(".onion"))throw new Error("NADI_DIRECTORY_GATEWAY_ORIGIN_INVALID");
  return url.origin;
}
function validateGateway(item){
  if(!exactKeys(item,["gatewayId","origin","protocolVersion","capabilities"])||
    !GATEWAY_ID.test(item.gatewayId||"")||item.protocolVersion!==1||
    !Array.isArray(item.capabilities)||item.capabilities.length!==1||
    item.capabilities[0]!=="synthetic-benchmark")throw new Error("NADI_DIRECTORY_GATEWAY_ENTRY_INVALID");
  return Object.freeze({gatewayId:item.gatewayId,origin:validateOrigin(item.origin),protocolVersion:1,capabilities:Object.freeze(["synthetic-benchmark"])});
}

/**
 * Verify a signed, short-lived operator directory. sequenceStore.acceptSequence
 * must atomically accept only a strictly increasing sequence for each keyId.
 */
export function createNadiDirectoryVerifier({trustedKeys,sequenceStore,now=()=>Date.now()}={}){
  if(!(trustedKeys instanceof Map)&&(!record(trustedKeys)||Object.keys(trustedKeys).length===0))throw new TypeError("Pinned NADI directory public keys are required.");
  if(!sequenceStore||typeof sequenceStore.acceptSequence!=="function")throw new TypeError("An atomic directory sequence store is required.");
  return Object.freeze({
    async verify(envelope){
      const payload=verifyEnvelope(envelope,trustedKeys);
      if(!exactKeys(payload,["version","sequence","issuedAt","expiresAt","gateways"])||
        payload.version!==1||!Number.isSafeInteger(payload.sequence)||payload.sequence<1||
        !Number.isSafeInteger(payload.issuedAt)||!Number.isSafeInteger(payload.expiresAt)||
        !Array.isArray(payload.gateways)||payload.gateways.length>100)throw new Error("NADI_DIRECTORY_PAYLOAD_INVALID");
      const current=now();
      if(payload.issuedAt>current+MAX_CLOCK_SKEW_MS||payload.expiresAt<=current||
        payload.expiresAt<=payload.issuedAt||payload.expiresAt-payload.issuedAt>MAX_DIRECTORY_LIFETIME_MS)
        throw new Error("NADI_DIRECTORY_EXPIRED_OR_INVALID_TIME");
      const gateways=payload.gateways.map(validateGateway);
      if(new Set(gateways.map(g=>g.gatewayId)).size!==gateways.length||
        new Set(gateways.map(g=>g.origin)).size!==gateways.length)throw new Error("NADI_DIRECTORY_DUPLICATE_GATEWAY");
      if(!await sequenceStore.acceptSequence(envelope.keyId,payload.sequence))throw new Error("NADI_DIRECTORY_SEQUENCE_REPLAYED");
      return Object.freeze({version:1,keyId:envelope.keyId,sequence:payload.sequence,issuedAt:payload.issuedAt,expiresAt:payload.expiresAt,gateways:Object.freeze(gateways)});
    }
  });
}

export function canonicalizeNadiDirectoryPayload(payload){return canonical(payload);}
