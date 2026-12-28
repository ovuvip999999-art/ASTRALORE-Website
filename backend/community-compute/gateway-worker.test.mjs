import test from "node:test";
import assert from "node:assert/strict";
import gateway, {NadiWorkerDirectory} from "./gateway-worker.mjs";
import {signCommunityWorkerMessage} from "./worker-protocol.mjs";

const SECRET="nadi-test-worker-secret-with-at-least-32-characters";
const MASTER="nadi-test-master-key-with-at-least-32-characters";
const WORKER="worker-12345678";
const MODEL="Qwen/Qwen2.5-7B-Instruct";
const REVISION="sha256:"+"a".repeat(64);
const NOW=Date.now();

class MemoryStorage{
  constructor(){this.values=new Map();this.alarm=null;}
  async get(k){return this.values.get(k);}
  async put(k,v){this.values.set(k,structuredClone(v));}
  async delete(k){return this.values.delete(k);}
  async list({prefix=""}={}){return new Map([...this.values.entries()].filter(([k])=>k.startsWith(prefix)));}
  async transaction(fn){return fn(this);}
  async getAlarm(){return this.alarm;}
  async setAlarm(value){this.alarm=value;}
  async deleteAlarm(){this.alarm=null;}
}
function setup(){
  const state={storage:new MemoryStorage()};
  return {state,directory:new NadiWorkerDirectory(state,{NADI_MASTER_KEY:MASTER})};
}
async function provision(directory){
  const r=await directory.fetch(new Request("https://do/internal/provision",{
    method:"POST",body:JSON.stringify({workerId:WORKER,secret:SECRET,models:[{id:MODEL,revision:REVISION}]})
  }));
  assert.equal(r.status,200);
}
async function challengeEnvelope(){
  const payload={
    protocolVersion:1,type:"benchmark.challenge",workerId:WORKER,
    modelId:MODEL,modelRevision:REVISION,challengeId:"bench-12345678",
    challengeIndex:4,issuedAt:Date.now(),nonce:"controller-nonce-12345678",
    prompt:"Return the one-time synthetic benchmark response."
  };
  return {payload,signature:await signCommunityWorkerMessage(SECRET,payload)};
}
async function signed(payload){return {payload,signature:await signCommunityWorkerMessage(SECRET,payload)};}

test("stores per-worker HMAC secrets encrypted and never returns them",async()=>{
  const {state,directory}=setup();
  await provision(directory);
  const stored=await state.storage.get("worker");
  assert.equal(JSON.stringify(stored).includes(SECRET),false);
  assert.equal(stored.workerId,WORKER);
  assert.equal(stored.models[0].revision,REVISION);
});

test("rejects invalid or duplicate provisioning",async()=>{
  const {directory}=setup();
  let r=await directory.fetch(new Request("https://do/internal/provision",{method:"POST",body:JSON.stringify({workerId:WORKER,secret:"short",models:[]})}));
  assert.equal(r.status,400);
  await provision(directory);
  r=await directory.fetch(new Request("https://do/internal/provision",{method:"POST",body:JSON.stringify({workerId:WORKER,secret:SECRET,models:[{id:MODEL,revision:REVISION}]})}));
  assert.equal(r.status,409);
});

test("holds a controller challenge until an authenticated worker polls and returns a bound result",async()=>{
  const {directory}=setup();
  await provision(directory);
  const envelope=await challengeEnvelope();
  const challengeRequest=directory.fetch(new Request("https://do/internal/challenge",{
    method:"POST",body:JSON.stringify(envelope)
  }));
  for(let attempt=0;attempt<50 && !(await directory.state.storage.get("challenge:"+envelope.payload.challengeId));attempt++){
    await new Promise(r=>setTimeout(r,2));
  }
  assert.ok(await directory.state.storage.get("challenge:"+envelope.payload.challengeId));
  const poll=await signed({
    protocolVersion:1,type:"benchmark.poll",workerId:WORKER,
    issuedAt:Date.now(),nonce:"worker-poll-nonce-12345678"
  });
  const polled=await directory.fetch(new Request("https://do/internal/poll",{
    method:"POST",body:JSON.stringify(poll)
  }));
  assert.equal(polled.status,200);
  const delivered=await polled.json();
  assert.equal(delivered.payload.challengeId,envelope.payload.challengeId);
  const result=await signed({
    protocolVersion:1,type:"benchmark.result",workerId:WORKER,
    modelId:MODEL,modelRevision:REVISION,challengeId:envelope.payload.challengeId,
    challengeIndex:envelope.payload.challengeIndex,issuedAt:Date.now(),
    nonce:"worker-result-nonce-12345678",text:'{"nonce":"abc","answer":42}'
  });
  const accepted=await directory.fetch(new Request("https://do/internal/result",{
    method:"POST",body:JSON.stringify(result)
  }));
  assert.equal(accepted.status,200);
  const controllerResponse=await challengeRequest;
  assert.equal(controllerResponse.status,200);
  const returned=await controllerResponse.json();
  assert.equal(returned.payload.text,result.payload.text);
  assert.equal(returned.signature,result.signature);
});

test("rejects invalid signatures and replayed poll nonces",async()=>{
  const {directory}=setup();
  await provision(directory);
  const bad={payload:{protocolVersion:1,type:"benchmark.poll",workerId:WORKER,issuedAt:Date.now(),nonce:"poll-nonce-12345678"},signature:"0".repeat(64)};
  let r=await directory.fetch(new Request("https://do/internal/poll",{method:"POST",body:JSON.stringify(bad)}));
  assert.equal(r.status,401);
  const good=await signed(bad.payload);
  r=await directory.fetch(new Request("https://do/internal/poll",{method:"POST",body:JSON.stringify(good)}));
  assert.equal(r.status,204);
  r=await directory.fetch(new Request("https://do/internal/poll",{method:"POST",body:JSON.stringify(good)}));
  assert.equal(r.status,401);
});

test("rejects wrong model and mismatched worker result",async()=>{
  const {directory}=setup();
  await provision(directory);
  const envelope=await challengeEnvelope();
  envelope.payload.modelRevision="sha256:"+"b".repeat(64);
  envelope.signature=await signCommunityWorkerMessage(SECRET,envelope.payload);
  let r=await directory.fetch(new Request("https://do/internal/challenge",{method:"POST",body:JSON.stringify(envelope)}));
  assert.equal(r.status,403);
  const wrong=await signed({
    protocolVersion:1,type:"benchmark.result",workerId:WORKER,
    modelId:MODEL,modelRevision:REVISION,challengeId:"bench-not-pending-123",
    challengeIndex:0,issuedAt:Date.now(),nonce:"wrong-result-nonce-12345678",text:"bad"
  });
  r=await directory.fetch(new Request("https://do/internal/result",{method:"POST",body:JSON.stringify(wrong)}));
  assert.equal(r.status,409);
});

test("revocation prevents further authenticated worker requests",async()=>{
  const {directory}=setup();
  await provision(directory);
  let r=await directory.fetch(new Request("https://do/internal/revoke",{method:"POST"}));
  assert.equal(r.status,200);
  const poll=await signed({protocolVersion:1,type:"benchmark.poll",workerId:WORKER,issuedAt:Date.now(),nonce:"after-revoke-nonce-12345678"});
  r=await directory.fetch(new Request("https://do/internal/poll",{method:"POST",body:JSON.stringify(poll)}));
  assert.equal(r.status,403);
});

test("gateway registry prevents random worker IDs from creating per-worker Durable Objects",async()=>{
  const registry=new NadiWorkerDirectory({storage:new MemoryStorage()},{NADI_MASTER_KEY:MASTER});
  const instances=new Map();
  const namespace={
    idFromName:name=>name,
    get:id=>{
      if(id==="nadi-registry")return {fetch:(input,init)=>registry.fetch(new Request(input,init))};
      if(!instances.has(id))instances.set(id,new NadiWorkerDirectory({storage:new MemoryStorage()},{NADI_MASTER_KEY:MASTER}));
      const instance=instances.get(id);
      return {fetch:(input,init)=>instance.fetch(new Request(input,init))};
    }
  };
  const env={WORKER_DIRECTORY:namespace,NADI_ADMIN_TOKEN:"nadi-test-admin-token-at-least-32-characters",NADI_MASTER_KEY:MASTER};
  const payload={protocolVersion:1,type:"benchmark.challenge",workerId:"random-unknown-1234"};
  const response=await gateway.fetch(new Request("https://gateway.example/v1/benchmark",{
    method:"POST",headers:{"content-type":"application/json","x-nadi-signature":"0".repeat(64)},
    body:JSON.stringify(payload)
  }),env);
  assert.equal(response.status,401);
  assert.equal(instances.size,0);
});

test("admin provisioning registers an ID before creating its encrypted per-worker credential",async()=>{
  const registry=new NadiWorkerDirectory({storage:new MemoryStorage()},{NADI_MASTER_KEY:MASTER});
  const instances=new Map();
  const namespace={
    idFromName:name=>name,
    get:id=>{
      if(id==="nadi-registry")return {fetch:(input,init)=>registry.fetch(new Request(input,init))};
      if(!instances.has(id))instances.set(id,new NadiWorkerDirectory({storage:new MemoryStorage()},{NADI_MASTER_KEY:MASTER}));
      const instance=instances.get(id);
      return {fetch:(input,init)=>instance.fetch(new Request(input,init))};
    }
  };
  const adminToken="nadi-test-admin-token-at-least-32-characters";
  const env={WORKER_DIRECTORY:namespace,NADI_ADMIN_TOKEN:adminToken,NADI_MASTER_KEY:MASTER};
  const response=await gateway.fetch(new Request("https://gateway.example/v1/admin/workers",{
    method:"POST",
    headers:{"content-type":"application/json","authorization":"Bearer "+adminToken},
    body:JSON.stringify({workerId:WORKER,secret:SECRET,models:[{id:MODEL,revision:REVISION}]})
  }),env);
  assert.equal(response.status,200);
  assert.equal(await response.text().then(t=>t.includes(SECRET)),false);
  assert.equal((await registry.state.storage.get("registered:"+WORKER)),true);
  const stored=await instances.get(WORKER).state.storage.get("worker");
  assert.equal(JSON.stringify(stored).includes(SECRET),false);
});
