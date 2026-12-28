import { createHash, createPublicKey, randomUUID, verify as verifySignature } from "node:crypto";
import { canonicalizeNadiDirectoryPayload } from "./federated-directory.mjs";

const KEY_ID=/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;
const SAFE_ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const MODEL_REVISION=/^sha256:[a-f0-9]{64}$/;
const ACCOUNT_REF=/^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;
const CONSENT_SCOPE="nadi-community-inference";
const MAX_RECEIPT_LIFETIME_MS=5*60_000;
const MAX_CLOCK_SKEW_MS=30_000;

function record(value){return Boolean(value)&&typeof value==="object"&&!Array.isArray(value);}
function exactKeys(value,keys){return record(value)&&Object.keys(value).sort().join("|")===[...keys].sort().join("|");}
function digest(value){return createHash("sha256").update(canonicalizeNadiDirectoryPayload(value)).digest("hex");}
function fail(code){const error=new Error(code);error.code=code;return error;}
function consentPublicKey(value){
  try{
    if(value?.type==="public"&&value.asymmetricKeyType==="ed25519")return value;
    if(typeof value==="string"&&value.includes("PRIVATE KEY"))throw new Error("private key not allowed");
    const key=createPublicKey(value);
    if(key.type!=="public"||key.asymmetricKeyType!=="ed25519")throw new Error("Ed25519 public key required");
    return key;
  }catch{throw fail("NADI_CONSENT_TRUST_KEY_INVALID");}
}
function verifyReceipt(envelope,trustedKeys){
  if(!exactKeys(envelope,["keyId","payload","signature"])||!KEY_ID.test(envelope.keyId||"")||typeof envelope.signature!=="string")throw fail("NADI_CONSENT_RECEIPT_INVALID");
  const key=trustedKeys instanceof Map?trustedKeys.get(envelope.keyId):trustedKeys?.[envelope.keyId];
  if(!key)throw fail("NADI_CONSENT_SIGNING_KEY_UNTRUSTED");
  let signature;
  try{signature=Buffer.from(envelope.signature,"base64url");}catch{throw fail("NADI_CONSENT_SIGNATURE_INVALID");}
  let valid=false;
  try{valid=signature.length===64&&verifySignature(null,Buffer.from(canonicalizeNadiDirectoryPayload(envelope.payload)),consentPublicKey(key),signature);}catch{}
  if(!valid)throw fail("NADI_CONSENT_SIGNATURE_INVALID");
  return envelope.payload;
}
function validatePayload(payload){
  if(!exactKeys(payload,["messages","generation"])||!Array.isArray(payload.messages)||
    payload.messages.length<1||payload.messages.length>32||
    !exactKeys(payload.generation,["maxTokens","temperature"])||
    !Number.isSafeInteger(payload.generation.maxTokens)||payload.generation.maxTokens<1||
    payload.generation.maxTokens>8192||typeof payload.generation.temperature!=="number"||
    !Number.isFinite(payload.generation.temperature)||payload.generation.temperature<0||
    payload.generation.temperature>2)throw fail("NADI_REMOTE_PAYLOAD_NOT_ALLOWED");
  let total=0;
  for(const message of payload.messages){
    if(!exactKeys(message,["role","content"])||!["user","assistant"].includes(message.role)||
      typeof message.content!=="string"||message.content.length<1||message.content.length>32_000)
      throw fail("NADI_REMOTE_PAYLOAD_NOT_ALLOWED");
    total+=message.content.length;
  }
  if(total>64_000)throw fail("NADI_REMOTE_PAYLOAD_TOO_LARGE");
}
function validateReceipt(payload,{requestId,modelId,modelRevision,payloadSha256,nowMs}){
  if(!exactKeys(payload,["version","receiptId","accountRef","requestId","modelId","modelRevision","payloadSha256","scope","issuedAt","expiresAt","explicitConsent"])||
    payload.version!==1||!SAFE_ID.test(payload.receiptId||"")||!ACCOUNT_REF.test(payload.accountRef||"")||
    payload.requestId!==requestId||payload.modelId!==modelId||payload.modelRevision!==modelRevision||
    payload.payloadSha256!==payloadSha256||payload.scope!==CONSENT_SCOPE||payload.explicitConsent!==true||
    !Number.isSafeInteger(payload.issuedAt)||!Number.isSafeInteger(payload.expiresAt)||
    payload.issuedAt>nowMs+MAX_CLOCK_SKEW_MS||payload.expiresAt<=nowMs||
    payload.expiresAt<=payload.issuedAt||payload.expiresAt-payload.issuedAt>MAX_RECEIPT_LIFETIME_MS)
    throw fail("NADI_CONSENT_RECEIPT_BINDING_INVALID");
}

/**
 * Consent + Stars gate for a trusted ASTRA backend. It deliberately does not
 * dispatch prompts. The caller must supply a durable authorization store and
 * an idempotent Stars ledger adapter.
 */
export function createNadiDispatchAuthorizationService({
  trustedConsentKeys,authorizationStore,starsLedger,quoteStars,now=()=>Date.now()
}={}){
  if(!(trustedConsentKeys instanceof Map)&&(!record(trustedConsentKeys)||Object.keys(trustedConsentKeys).length===0))throw new TypeError("Pinned ASTRA consent signing keys are required.");
  for(const method of ["create","get","getByRequestId","consume","revoke","beginSettlement","completeSettlement"])
    if(typeof authorizationStore?.[method]!=="function")throw new TypeError("Durable authorizationStore."+method+" adapter is required.");
  if(typeof starsLedger?.reserve!=="function"||typeof starsLedger?.settle!=="function")throw new TypeError("Idempotent Stars ledger reserve/settle adapters are required.");
  if(typeof quoteStars!=="function")throw new TypeError("A backend-owned Stars quote function is required.");

  async function authorize({receiptEnvelope,requestId,modelId,modelRevision,payload}={}){
    if(!SAFE_ID.test(requestId||"")||typeof modelId!=="string"||!modelId.trim()||modelId.length>160||
      !MODEL_REVISION.test(modelRevision||""))throw fail("NADI_DISPATCH_BINDING_INVALID");
    validatePayload(payload);
    const payloadSha256=digest(payload);
    const receipt=verifyReceipt(receiptEnvelope,trustedConsentKeys);
    const current=now();
    validateReceipt(receipt,{requestId,modelId,modelRevision,payloadSha256,nowMs:current});
    const existing=await authorizationStore.getByRequestId(requestId);
    if(existing){
      if(existing.payloadSha256!==payloadSha256||existing.modelId!==modelId||existing.modelRevision!==modelRevision||existing.receiptId!==receipt.receiptId)
        throw fail("NADI_REQUEST_ID_CONFLICT");
      if(existing.status==="authorized"&&existing.expiresAt>current)return Object.freeze({
        permitId:existing.permitId,receiptId:existing.receiptId,requestId,modelId,modelRevision,
        payloadSha256,reservedStars:existing.reservedStars,expiresAt:existing.expiresAt
      });
      throw fail("NADI_REQUEST_ALREADY_PROCESSED");
    }
    const stars=await quoteStars({modelId,modelRevision,payload});
    if(!Number.isSafeInteger(stars)||stars<1||stars>50_000)throw fail("NADI_STARS_QUOTE_INVALID");
    const reservationId=randomUUID();
    const idempotencyKey="nadi:"+requestId+":reserve";
    const reservation=await starsLedger.reserve({
      accountRef:receipt.accountRef,reservationId,stars,idempotencyKey
    });
    if(!reservation?.allowed)throw fail("NADI_STARS_ALLOWANCE_UNAVAILABLE");
    if(reservation.reservedStars!==stars){
      const released=await starsLedger.settle({accountRef:receipt.accountRef,reservationId,actualStars:0,idempotencyKey:"nadi:"+requestId+":release-partial"});
      if(released?.settled!==true)throw fail("NADI_STARS_REFUND_REQUIRES_RECONCILIATION");
      throw fail("NADI_STARS_RESERVATION_INCOMPLETE");
    }
    const permitId=randomUUID();
    const expiresAt=Math.min(receipt.expiresAt,current+120_000);
    const stored={
      permitId,receiptId:receipt.receiptId,accountRef:receipt.accountRef,reservationId,
      requestId,modelId,modelRevision,payloadSha256,reservedStars:stars,expiresAt,
      status:"authorized",settlementStars:null,createdAt:current
    };
    try{await authorizationStore.create(stored);}
    catch(error){
      try{
        const released=await starsLedger.settle({accountRef:receipt.accountRef,reservationId,actualStars:0,idempotencyKey:"nadi:"+requestId+":release-store-failure"});
        if(released?.settled!==true)throw new Error("Stars refund not confirmed");
      }catch{throw fail("NADI_STARS_REFUND_REQUIRES_RECONCILIATION");}
      throw error;
    }
    return Object.freeze({
      permitId,receiptId:receipt.receiptId,requestId,modelId,modelRevision,
      payloadSha256,reservedStars:stars,expiresAt
    });
  }

  async function consume({permitId,requestId,modelId,modelRevision,payload}={}){
    if(typeof permitId!=="string"||!SAFE_ID.test(permitId)||!SAFE_ID.test(requestId||"")||
      typeof modelId!=="string"||!MODEL_REVISION.test(modelRevision||""))throw fail("NADI_DISPATCH_PERMIT_INVALID");
    validatePayload(payload);
    const binding={requestId,modelId,modelRevision,payloadSha256:digest(payload)};
    const stored=await authorizationStore.consume(permitId,binding,now());
    if(!stored)throw fail("NADI_DISPATCH_PERMIT_UNAVAILABLE");
    return Object.freeze({
      permitId:stored.permitId,receiptId:stored.receiptId,requestId:stored.requestId,
      modelId:stored.modelId,modelRevision:stored.modelRevision,
      payloadSha256:stored.payloadSha256,reservationId:stored.reservationId,
      reservedStars:stored.reservedStars,expiresAt:stored.expiresAt
    });
  }

  async function settle({permitId,actualStars}={}){
    if(typeof permitId!=="string"||!SAFE_ID.test(permitId))throw fail("NADI_DISPATCH_PERMIT_INVALID");
    if(!Number.isSafeInteger(actualStars)||actualStars<0)throw fail("NADI_STARS_SETTLEMENT_INVALID");
    const currentRecord=await authorizationStore.get(permitId);
    if(!currentRecord||actualStars>currentRecord.reservedStars)throw fail("NADI_STARS_SETTLEMENT_EXCEEDS_RESERVATION");
    const state=await authorizationStore.beginSettlement(permitId,actualStars);
    if(!state)throw fail("NADI_DISPATCH_PERMIT_UNAVAILABLE");
    if(state.alreadySettled)return state.result;
    if(actualStars>state.record.reservedStars)throw fail("NADI_STARS_SETTLEMENT_EXCEEDS_RESERVATION");
    const result=await starsLedger.settle({
      accountRef:state.record.accountRef,reservationId:state.record.reservationId,
      actualStars,idempotencyKey:"nadi:"+state.record.requestId+":settle"
    });
    if(result?.settled!==true)throw fail("NADI_STARS_SETTLEMENT_NOT_CONFIRMED");
    await authorizationStore.completeSettlement(permitId,{actualStars,result,settledAt:now()});
    return Object.freeze({settled:true,chargedStars:actualStars});
  }

  async function revoke({permitId}={}){
    if(typeof permitId!=="string"||!SAFE_ID.test(permitId))throw fail("NADI_DISPATCH_PERMIT_INVALID");
    const record=await authorizationStore.revoke(permitId,now());
    if(!record)return Object.freeze({revoked:false,reason:"ALREADY_CONSUMED_OR_UNAVAILABLE"});
    const result=await starsLedger.settle({
      accountRef:record.accountRef,reservationId:record.reservationId,actualStars:0,
      idempotencyKey:"nadi:"+record.requestId+":revoke"
    });
    if(result?.settled!==true)throw fail("NADI_STARS_REFUND_REQUIRES_RECONCILIATION");
    await authorizationStore.completeSettlement(permitId,{actualStars:0,result,settledAt:now()});
    return Object.freeze({revoked:true,refundedStars:record.reservedStars});
  }

  return Object.freeze({authorize,consume,settle,revoke,refund:({permitId})=>settle({permitId,actualStars:0})});
}

export function digestNadiRemotePayload(payload){validatePayload(payload);return digest(payload);}
export const NADI_CONSENT_SCOPE=CONSENT_SCOPE;
