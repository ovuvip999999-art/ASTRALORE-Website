import test from "node:test";
import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {createNadiInferenceWorkerExecutor} from "./inference-worker-runtime.mjs";
import {signCommunityWorkerMessage} from "./worker-protocol.mjs";

globalThis.crypto??=webcrypto;
const secret="nadi-test-worker-secret-".padEnd(40,"x");
const revision="sha256:"+"a".repeat(64);
const now=()=>1_800_000_000_000;
const workerId="worker-test-0001";
function lease(overrides={}){
  return {
    protocolVersion:1,type:"inference.lease",requestId:"request-test-0001",
    leaseId:"lease-test-00001",workerId,model:"test/model",modelRevision:revision,
    issuedAt:now(),expiresAt:now()+60_000,
    messages:[{role:"user",content:"Create a simple homepage."}],
    generation:{maxTokens:256,temperature:0.2},
    privacy:{profile:"user-consented-content-only",consentReceiptId:"receipt-test-0001",
      includesUserIdentity:false,includesConnectedAppCredentials:false,includesToolExecutionCredentials:false},
    nonce:"lease-controller-nonce-0001",...overrides
  };
}
function executor(runModel=async()=>"<main>Generated page</main>"){
  return createNadiInferenceWorkerExecutor({
    workerId,secret,modelId:"test/model",modelRevision:revision,runModel,
    consumeControllerNonce:async()=>true,now
  });
}
async function envelope(payload){return {payload,signature:await signCommunityWorkerMessage(secret,payload)};}

test("executes a valid controller-signed inference lease and returns a signed bounded result",async()=>{
  const seen=[];
  const result=await executor(async(messages,options)=>{
    seen.push({messages,options});
    return "<main>Generated page</main>";
  }).execute(await envelope(lease()));
  assert.equal(result.payload.type,"inference.result");
  assert.equal(result.payload.output,"<main>Generated page</main>");
  assert.equal(result.payload.requestId,"request-test-0001");
  assert.equal(typeof result.signature,"string");
  assert.equal(seen[0].options.modelRevision,revision);
  assert.equal(seen[0].options.metadata.purpose,"consented-community-inference");
  assert.equal(Object.hasOwn(seen[0].options.metadata,"accountId"),false);
});

test("rejects system messages, identity fields and unsafe privacy contracts",async()=>{
  for(const payload of [
    lease({messages:[{role:"system",content:"private instructions"}]}),
    lease({accountId:"private-account-identifier"}),
    lease({privacy:{profile:"user-consented-content-only",consentReceiptId:"receipt-test-0001",
      includesUserIdentity:true,includesConnectedAppCredentials:false,includesToolExecutionCredentials:false}})
  ]){
    const signed=await envelope(payload);
    await assert.rejects(()=>executor().execute(signed));
  }
});

test("rejects expired leases and model revision substitution",async()=>{
  await assert.rejects(async()=>executor().execute(await envelope(lease({expiresAt:now()}))),/LEASE_BINDING_INVALID/);
  await assert.rejects(async()=>executor().execute(await envelope(lease({modelRevision:"sha256:"+"b".repeat(64)}))),/LEASE_BINDING_INVALID/);
});

test("rejects replayed or invalid controller signatures",async()=>{
  const signed=await envelope(lease());
  const worker= createNadiInferenceWorkerExecutor({
    workerId,secret,modelId:"test/model",modelRevision:revision,runModel:async()=>"ok",
    consumeControllerNonce:async()=>false,now
  });
  await assert.rejects(()=>worker.execute(signed),/SIGNATURE_NONCE_REPLAYED/);
  await assert.rejects(()=>executor().execute({...signed,signature:"0".repeat(64)}),/SIGNATURE_/);
});

test("passes an abort signal to the model runtime and respects caller cancellation",async()=>{
  const controller=new AbortController();
  let receivedSignal;
  let startedResolve;
  const started=new Promise(resolve=>{startedResolve=resolve;});
  const pending=executor((messages,options)=>{
    receivedSignal=options.signal;
    startedResolve();
    return new Promise((resolve,reject)=>{
      options.signal.addEventListener("abort",()=>reject(options.signal.reason),{once:true});
    });
  }).execute(await envelope(lease()),{signal:controller.signal});
  await started;
  controller.abort(new Error("caller cancelled"));
  await assert.rejects(()=>pending,/cancelled/);
  assert.equal(receivedSignal.aborted,true);
});

test("rejects empty or oversized model output",async()=>{
  await assert.rejects(async()=>executor(async()=>"  ").execute(await envelope(lease())),/OUTPUT_INVALID/);
  await assert.rejects(async()=>executor(async()=>"x".repeat(64_001)).execute(await envelope(lease())),/OUTPUT_INVALID/);
});
