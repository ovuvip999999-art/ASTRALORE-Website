import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createNadiDirectoryVerifier, canonicalizeNadiDirectoryPayload } from "./federated-directory.mjs";
import { createNadiDispatchAuthorizationService, digestNadiRemotePayload } from "./dispatch-authorization.mjs";

const now=()=>1_798_000_000_000;
function keys(){return generateKeyPairSync("ed25519");}
function envelope(payload,keyId,pair){
  return {keyId,payload,signature:sign(null,Buffer.from(canonicalizeNadiDirectoryPayload(payload)),pair.privateKey).toString("base64url")};
}
function samplePayload(){
  return {messages:[{role:"user",content:"Please answer this test prompt."}],generation:{maxTokens:128,temperature:0.2}};
}
function memoryAuthorizationStore(){
  const byId=new Map(),byRequest=new Map();
  return {
    async create(record){
      if(byId.has(record.permitId)||byRequest.has(record.requestId))throw new Error("UNIQUE_CONSTRAINT");
      byId.set(record.permitId,{...record});byRequest.set(record.requestId,record.permitId);
    },
    async get(id){const value=byId.get(id);return value?{...value}:null;},
    async getByRequestId(id){const key=byRequest.get(id);const value=key&&byId.get(key);return value?{...value}:null;},
    async consume(id,binding,current){
      const value=byId.get(id);
      if(!value||value.status!=="authorized"||value.expiresAt<=current||
        value.requestId!==binding.requestId||value.modelId!==binding.modelId||
        value.modelRevision!==binding.modelRevision||value.payloadSha256!==binding.payloadSha256)return null;
      value.status="consumed";return {...value};
    },
    async revoke(id,current){
      const value=byId.get(id);
      if(!value||value.status!=="authorized"||value.expiresAt<=current)return null;
      value.status="settling";value.settlementStars=0;return {...value};
    },
    async beginSettlement(id,actualStars){
      const value=byId.get(id);if(!value)return null;
      if(value.status==="settled")return {alreadySettled:true,result:value.settlementResult};
      if(value.status==="settling"&&value.settlementStars!==actualStars)return null;
      if(!["authorized","consumed","settling"].includes(value.status))return null;
      value.status="settling";value.settlementStars=actualStars;
      return {record:{...value},alreadySettled:false};
    },
    async completeSettlement(id,result){
      const value=byId.get(id);if(!value||value.status!=="settling")throw new Error("INVALID_SETTLEMENT_STATE");
      value.status="settled";value.settlementResult={settled:true,chargedStars:result.actualStars};
    }
  };
}
function makeReceipt(payload,pair,overrides={}){
  const t=now();
  const body={
    version:1,receiptId:"consent-receipt-0001",accountRef:"opaque-account-reference-0001",
    requestId:"request-nadi-0001",modelId:"open-model/instruct",
    modelRevision:"sha256:"+"a".repeat(64),payloadSha256:digestNadiRemotePayload(payload),
    scope:"nadi-community-inference",issuedAt:t,expiresAt:t+180_000,explicitConsent:true,
    ...overrides
  };
  return envelope(body,"astra-consent-v1",pair);
}

test("signed directory verifies trusted Ed25519 signature and monotonic sequence",async()=>{
  const pair=keys(),sequences=new Map();
  const verifier=createNadiDirectoryVerifier({
    trustedKeys:new Map([["nadi-directory-v1",pair.publicKey]]),
    sequenceStore:{async acceptSequence(id,seq){const old=sequences.get(id)||0;if(seq<=old)return false;sequences.set(id,seq);return true;}},
    now
  });
  const payload={version:1,sequence:1,issuedAt:now(),expiresAt:now()+300_000,gateways:[
    {gatewayId:"gateway-operator-01",origin:"https://nadi-one.example.net",protocolVersion:1,capabilities:["synthetic-benchmark"]}
  ]};
  const envelopeValue=envelope(payload,"nadi-directory-v1",pair);
  const result=await verifier.verify(envelopeValue);
  assert.equal(result.gateways[0].origin,"https://nadi-one.example.net");
  await assert.rejects(verifier.verify(envelopeValue),/NADI_DIRECTORY_SEQUENCE_REPLAYED/);
});

test("signed directory rejects tampering, unsafe origins and stale expiry",async()=>{
  const pair=keys(),sequences=new Map();
  const verifier=createNadiDirectoryVerifier({
    trustedKeys:new Map([["nadi-directory-v1",pair.publicKey]]),
    sequenceStore:{async acceptSequence(id,seq){const old=sequences.get(id)||0;if(seq<=old)return false;sequences.set(id,seq);return true;}},
    now
  });
  const base={version:1,sequence:1,issuedAt:now(),expiresAt:now()+300_000,gateways:[
    {gatewayId:"gateway-operator-01",origin:"https://nadi-one.example.net",protocolVersion:1,capabilities:["synthetic-benchmark"]}
  ]};
  const tampered=envelope({...base,sequence:2},"nadi-directory-v1",pair);
  tampered.payload.sequence=3;
  await assert.rejects(verifier.verify(tampered),/NADI_DIRECTORY_SIGNATURE_INVALID/);
  const unsafe={...base,sequence:4,gateways:[{...base.gateways[0],origin:"http://127.0.0.1"}]};
  await assert.rejects(verifier.verify(envelope(unsafe,"nadi-directory-v1",pair)),/NADI_DIRECTORY_GATEWAY_ORIGIN_INVALID/);
  const stale={...base,sequence:5,expiresAt:now()-1};
  await assert.rejects(verifier.verify(envelope(stale,"nadi-directory-v1",pair)),/NADI_DIRECTORY_EXPIRED_OR_INVALID_TIME/);
});

test("consent-bound Stars authorization reserves, consumes and settles without leaking account identity",async()=>{
  const pair=keys(),payload=samplePayload(),store=memoryAuthorizationStore(),calls=[];
  const ledger={
    async reserve(input){calls.push({type:"reserve",...input});return {allowed:true,reservedStars:23};},
    async settle(input){calls.push({type:"settle",...input});return {settled:true};}
  };
  const service=createNadiDispatchAuthorizationService({
    trustedConsentKeys:new Map([["astra-consent-v1",pair.publicKey]]),
    authorizationStore:store,starsLedger:ledger,quoteStars:async()=>23,now
  });
  const receiptEnvelope=makeReceipt(payload,pair);
  const permit=await service.authorize({
    receiptEnvelope,requestId:"request-nadi-0001",modelId:"open-model/instruct",
    modelRevision:"sha256:"+"a".repeat(64),payload
  });
  assert.equal(permit.reservedStars,23);
  assert.equal("accountRef" in permit,false);
  const repeated=await service.authorize({
    receiptEnvelope,requestId:"request-nadi-0001",modelId:"open-model/instruct",
    modelRevision:"sha256:"+"a".repeat(64),payload
  });
  assert.equal(repeated.permitId,permit.permitId);
  assert.equal(calls.filter(x=>x.type==="reserve").length,1);
  const consumed=await service.consume({
    permitId:permit.permitId,requestId:"request-nadi-0001",modelId:"open-model/instruct",
    modelRevision:"sha256:"+"a".repeat(64),payload
  });
  assert.equal(consumed.reservedStars,23);
  await assert.rejects(service.consume({
    permitId:permit.permitId,requestId:"request-nadi-0001",modelId:"open-model/instruct",
    modelRevision:"sha256:"+"a".repeat(64),payload
  }),/NADI_DISPATCH_PERMIT_UNAVAILABLE/);
  const settled=await service.settle({permitId:permit.permitId,actualStars:17});
  assert.deepEqual(settled,{settled:true,chargedStars:17});
  assert.equal(calls.find(x=>x.type==="settle").actualStars,17);
  assert.equal(calls.find(x=>x.type==="settle").accountRef,"opaque-account-reference-0001");
});

test("authorization refuses changed payload, missing explicit consent and system instructions before Stars reservation",async()=>{
  const pair=keys(),payload=samplePayload(),calls=[];
  const service=createNadiDispatchAuthorizationService({
    trustedConsentKeys:new Map([["astra-consent-v1",pair.publicKey]]),
    authorizationStore:memoryAuthorizationStore(),
    starsLedger:{async reserve(x){calls.push(x);return {allowed:true,reservedStars:23};},async settle(){}},
    quoteStars:async()=>23,now
  });
  const wrongPayload={...payload,messages:[{role:"user",content:"Different prompt"}]};
  await assert.rejects(service.authorize({
    receiptEnvelope:makeReceipt(payload,pair),requestId:"request-nadi-0001",
    modelId:"open-model/instruct",modelRevision:"sha256:"+"a".repeat(64),payload:wrongPayload
  }),/NADI_CONSENT_RECEIPT_BINDING_INVALID/);
  await assert.rejects(service.authorize({
    receiptEnvelope:makeReceipt(payload,pair,{explicitConsent:false}),requestId:"request-nadi-0001",
    modelId:"open-model/instruct",modelRevision:"sha256:"+"a".repeat(64),payload
  }),/NADI_CONSENT_RECEIPT_BINDING_INVALID/);
  await assert.rejects(service.authorize({
    receiptEnvelope:makeReceipt(payload,pair),requestId:"request-nadi-0001",
    modelId:"open-model/instruct",modelRevision:"sha256:"+"a".repeat(64),
    payload:{...payload,messages:[{role:"system",content:"hidden system instruction"}]}
  }),/NADI_REMOTE_PAYLOAD_NOT_ALLOWED/);
  assert.equal(calls.length,0);
});

test("partial Stars reservation is immediately released and never produces a permit",async()=>{
  const pair=keys(),payload=samplePayload(),settlements=[];
  const service=createNadiDispatchAuthorizationService({
    trustedConsentKeys:new Map([["astra-consent-v1",pair.publicKey]]),
    authorizationStore:memoryAuthorizationStore(),
    starsLedger:{
      async reserve(){return {allowed:true,reservedStars:8};},
      async settle(input){settlements.push(input);return {settled:true};}
    },
    quoteStars:async()=>23,now
  });
  await assert.rejects(service.authorize({
    receiptEnvelope:makeReceipt(payload,pair),requestId:"request-nadi-0001",
    modelId:"open-model/instruct",modelRevision:"sha256:"+"a".repeat(64),payload
  }),/NADI_STARS_RESERVATION_INCOMPLETE/);
  assert.equal(settlements.length,1);
  assert.equal(settlements[0].actualStars,0);
});


test("explicit pre-dispatch revocation releases the full Stars reservation",async()=>{
  const pair=keys(),payload=samplePayload(),settlements=[];
  const service=createNadiDispatchAuthorizationService({
    trustedConsentKeys:new Map([["astra-consent-v1",pair.publicKey]]),
    authorizationStore:memoryAuthorizationStore(),
    starsLedger:{
      async reserve(){return {allowed:true,reservedStars:23};},
      async settle(input){settlements.push(input);return {settled:true};}
    },
    quoteStars:async()=>23,now
  });
  const permit=await service.authorize({
    receiptEnvelope:makeReceipt(payload,pair),requestId:"request-nadi-0001",
    modelId:"open-model/instruct",modelRevision:"sha256:"+"a".repeat(64),payload
  });
  const result=await service.revoke({permitId:permit.permitId});
  assert.deepEqual(result,{revoked:true,refundedStars:23});
  assert.equal(settlements.length,1);
  assert.equal(settlements[0].actualStars,0);
  assert.deepEqual(await service.revoke({permitId:permit.permitId}),{
    revoked:false,reason:"ALREADY_CONSUMED_OR_UNAVAILABLE"
  });
});
