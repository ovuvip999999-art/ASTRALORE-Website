import { createPrivateKey, randomUUID, sign } from "node:crypto";
import { canonicalizeNadiDirectoryPayload } from "./federated-directory.mjs";
import { createSupabaseNadiAuthorizationStore } from "./supabase-nadi-durable-adapters.mjs";

const MAX_PROMPT_CHARS=32_000;
const RECEIPT_LIFETIME_MS=120_000;
const MODEL_ID=/^[A-Za-z0-9][A-Za-z0-9._:/-]{2,159}$/;
const MODEL_REVISION=/^sha256:[a-f0-9]{64}$/;

function fail(code){const error=new Error(code);error.code=code;return error;}
function parseSigningKey(value){
  if(typeof value!=="string"||!value.trim())throw fail("NADI_CONSENT_SIGNING_KEY_NOT_CONFIGURED");
  try{
    const key=createPrivateKey(value.includes("BEGIN PRIVATE KEY")?value:Buffer.from(value,"base64").toString("utf8"));
    if(key.type!=="private"||key.asymmetricKeyType!=="ed25519")throw new Error("Ed25519 private key required");
    return key;
  }catch{throw fail("NADI_CONSENT_SIGNING_KEY_INVALID");}
}

/**
 * Issues a short-lived, request/model/payload-bound receipt after an explicit
 * affirmative action. It never dispatches or forwards the prompt.
 */
export async function issueNadiConsentReceipt({
  env,userId,message,explicitConsent,store,now=()=>Date.now(),idFactory=randomUUID
}={}){
  if(explicitConsent!==true)throw fail("NADI_EXPLICIT_CONSENT_REQUIRED");
  if(typeof userId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId))
    throw fail("NADI_AUTHENTICATED_ACCOUNT_REQUIRED");
  if(typeof message!=="string"||!message.trim()||message.length>MAX_PROMPT_CHARS)
    throw fail("NADI_CONSENT_PROMPT_INVALID");
  const modelId=String(env?.NADI_CONSENT_MODEL_ID||"");
  const modelRevision=String(env?.NADI_CONSENT_MODEL_REVISION||"");
  const keyId=String(env?.NADI_CONSENT_SIGNING_KEY_ID||"");
  if(!MODEL_ID.test(modelId)||!MODEL_REVISION.test(modelRevision)||!/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(keyId))
    throw fail("NADI_CONSENT_MODEL_OR_KEY_ID_NOT_CONFIGURED");
  const signingKey=parseSigningKey(env?.NADI_CONSENT_SIGNING_PRIVATE_KEY);
  const durableStore=store||createSupabaseNadiAuthorizationStore({env});
  if(typeof durableStore.getOrCreateAccountRef!=="function")
    throw new TypeError("Durable account-reference adapter is required.");
  const accountRef=await durableStore.getOrCreateAccountRef(userId);
  if(typeof accountRef!=="string"||!/^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/.test(accountRef))
    throw fail("NADI_ACCOUNT_REFERENCE_INVALID");
  const issuedAt=now();
  const payload={
    version:1,receiptId:idFactory(),accountRef,requestId:idFactory(),
    modelId,modelRevision,
    payloadSha256:(await import("node:crypto")).createHash("sha256")
      .update(canonicalizeNadiDirectoryPayload({
        messages:[{role:"user",content:message}],
        generation:{maxTokens:1024,temperature:0.6}
      })).digest("hex"),
    scope:"nadi-community-inference",issuedAt,
    expiresAt:issuedAt+RECEIPT_LIFETIME_MS,explicitConsent:true
  };
  const signature=sign(null,Buffer.from(canonicalizeNadiDirectoryPayload(payload)),signingKey).toString("base64url");
  return Object.freeze({
    receiptEnvelope:Object.freeze({keyId,payload:Object.freeze(payload),signature}),
    dispatchEnabled:false,
    promptDispatched:false,
    expiresAt:payload.expiresAt
  });
}
