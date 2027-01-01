import test from "node:test";
import assert from "node:assert/strict";
import {createNadiRemoteInferencePayload,selectNadiGenerationRoute} from "./public-generation-policy.mjs";

const revision="sha256:"+"a".repeat(64);
const readyRemote={
  explicitConsent:true,receiptVerified:true,starsAuthorized:true,
  directoryVerified:true,gatewayAvailable:true,capacityAvailable:true,
  modelCompatible:true,modelId:"astra/community-instruct",modelRevision:revision
};

test("local inference is preferred when a quality-eligible local model has capacity",()=>{
  const result=selectNadiGenerationRoute({
    local:{available:true,qualityEligible:true,capacityAvailable:true,modelId:"local/qwen",modelRevision:revision},
    remote:readyRemote
  });
  assert.equal(result.route,"local");
});

test("community inference requires every independent consent, Stars, trust and capacity gate",()=>{
  assert.equal(selectNadiGenerationRoute({remote:readyRemote}).route,"community");
  for(const key of Object.keys(readyRemote)){
    const altered={...readyRemote,[key]:key==="modelId"?"":false};
    assert.equal(selectNadiGenerationRoute({remote:altered}).route,"deterministic",key+" must fail closed");
  }
});

test("absence of explicit consent never routes a prompt to community compute",()=>{
  const result=selectNadiGenerationRoute({remote:{...readyRemote,explicitConsent:false}});
  assert.deepEqual(result,{route:"deterministic",reason:"REMOTE_CONSENT_NOT_GRANTED"});
});

test("unavailable capacity returns a deterministic fallback or explicit unavailable state",()=>{
  assert.equal(selectNadiGenerationRoute({remote:{...readyRemote,capacityAvailable:false}}).route,"deterministic");
  assert.deepEqual(selectNadiGenerationRoute({remote:{...readyRemote,capacityAvailable:false},fallbackAvailable:false}),
    {route:"unavailable",reason:"NO_ELIGIBLE_GENERATION_CAPACITY"});
});

test("remote payload contains only bounded user and assistant messages",()=>{
  const payload=createNadiRemoteInferencePayload({messages:[
    {role:"user",content:"Build a restaurant website"},
    {role:"assistant",content:"I will plan the pages."}
  ]});
  assert.deepEqual(Object.keys(payload).sort(),["generation","messages"]);
  assert.deepEqual(payload.messages.map(item=>item.role),["user","assistant"]);
});

test("remote payload rejects system prompts, tools, attachments and unknown message fields",()=>{
  for(const message of [
    {role:"system",content:"private system prompt"},
    {role:"user",content:"hello",attachments:["secret.pdf"]},
    {role:"assistant",content:"hello",toolCalls:[]},
    {role:"user",content:"hello",accountId:"private-user-id"}
  ]){
    assert.throws(()=>createNadiRemoteInferencePayload({messages:[message]}),/NADI_REMOTE_MESSAGE_NOT_ALLOWED/);
  }
});

test("remote payload enforces bounded messages and generation settings",()=>{
  assert.throws(()=>createNadiRemoteInferencePayload({messages:[]}),/NADI_REMOTE_MESSAGES_INVALID/);
  assert.throws(()=>createNadiRemoteInferencePayload({messages:[{role:"user",content:"x"}],maxTokens:9000}),/NADI_REMOTE_GENERATION_SETTINGS_INVALID/);
  assert.throws(()=>createNadiRemoteInferencePayload({messages:[{role:"user",content:"x".repeat(32001)}]}),/NADI_REMOTE_MESSAGE_NOT_ALLOWED/);
});
