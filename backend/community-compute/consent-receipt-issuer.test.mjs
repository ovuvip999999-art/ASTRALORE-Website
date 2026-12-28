import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify, createHash } from "node:crypto";
import { issueNadiConsentReceipt } from "./consent-receipt-issuer.mjs";
import { canonicalizeNadiDirectoryPayload } from "./federated-directory.mjs";
import { digestNadiRemotePayload, NADI_CONSENT_SCOPE } from "./dispatch-authorization.mjs";

const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const userId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accountRef="opaque-account-reference-issuer-0001";
const message="Please explain how NADI community compute protects prompt privacy.";
const now=1_798_000_000_000;
const env={
  NADI_CONSENT_MODEL_ID:"open-model/instruct",
  NADI_CONSENT_MODEL_REVISION:"sha256:"+"a".repeat(64),
  NADI_CONSENT_SIGNING_KEY_ID:"astra-consent-test-v1",
  NADI_CONSENT_SIGNING_PRIVATE_KEY:privateKey.export({type:"pkcs8",format:"pem"}).toString()
};
const store={async getOrCreateAccountRef(id){assert.equal(id,userId);return accountRef;}};

test("issuer requires an authenticated account and explicit affirmative consent",async()=>{
  await assert.rejects(issueNadiConsentReceipt({env,userId,message,explicitConsent:false,store}),
    error=>error.code==="NADI_EXPLICIT_CONSENT_REQUIRED");
  await assert.rejects(issueNadiConsentReceipt({env,userId:null,message,explicitConsent:true,store}),
    error=>error.code==="NADI_AUTHENTICATED_ACCOUNT_REQUIRED");
});

test("issuer returns a valid short-lived Ed25519 receipt bound to exact prompt and pinned model",async()=>{
  const result=await issueNadiConsentReceipt({
    env,userId,message,explicitConsent:true,store,now:()=>now,
    idFactory:(()=>{let i=0;return()=>"test-receipt-id-"+(++i);})()
  });
  const envelope=result.receiptEnvelope;
  assert.equal(envelope.keyId,env.NADI_CONSENT_SIGNING_KEY_ID);
  assert.equal(envelope.payload.scope,NADI_CONSENT_SCOPE);
  assert.equal(envelope.payload.accountRef,accountRef);
  assert.equal(envelope.payload.modelId,env.NADI_CONSENT_MODEL_ID);
  assert.equal(envelope.payload.modelRevision,env.NADI_CONSENT_MODEL_REVISION);
  assert.equal(envelope.payload.explicitConsent,true);
  assert.equal(envelope.payload.issuedAt,now);
  assert.equal(envelope.payload.expiresAt,now+120_000);
  const payload={
    messages:[{role:"user",content:message}],
    generation:{maxTokens:1024,temperature:0.6}
  };
  assert.equal(envelope.payload.payloadSha256,digestNadiRemotePayload(payload));
  assert.equal(envelope.payload.payloadSha256,createHash("sha256")
    .update(canonicalizeNadiDirectoryPayload(payload)).digest("hex"));
  assert.equal(verify(null,Buffer.from(canonicalizeNadiDirectoryPayload(envelope.payload)),
    publicKey,Buffer.from(envelope.signature,"base64url")),true);
  assert.equal(result.dispatchEnabled,false);
  assert.equal(result.promptDispatched,false);
  assert.equal(result.expiresAt,now+120_000);
});

test("issuer rejects missing key, unpinned model revision, and oversized prompt",async()=>{
  await assert.rejects(issueNadiConsentReceipt({
    env:{...env,NADI_CONSENT_SIGNING_PRIVATE_KEY:undefined},
    userId,message,explicitConsent:true,store
  }),error=>error.code==="NADI_CONSENT_SIGNING_KEY_NOT_CONFIGURED");
  await assert.rejects(issueNadiConsentReceipt({
    env:{...env,NADI_CONSENT_MODEL_REVISION:"latest"},
    userId,message,explicitConsent:true,store
  }),error=>error.code==="NADI_CONSENT_MODEL_OR_KEY_ID_NOT_CONFIGURED");
  await assert.rejects(issueNadiConsentReceipt({
    env,userId,message:"x".repeat(32_001),explicitConsent:true,store
  }),error=>error.code==="NADI_CONSENT_PROMPT_INVALID");
});
