import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalizeNadiDirectoryPayload } from "./federated-directory.mjs";
import { createNadiFederatedGatewayDiscovery } from "./federated-gateway-discovery.mjs";

const now=()=>1_798_000_000_000;
function signedDirectory(pair,overrides={}){
  const payload={
    version:1,sequence:1,issuedAt:now(),expiresAt:now()+300_000,
    gateways:[
      {gatewayId:"gateway-operator-01",origin:"https://nadi-one.example.net",protocolVersion:1,capabilities:["synthetic-benchmark"]},
      {gatewayId:"gateway-operator-02",origin:"https://nadi-two.example.net",protocolVersion:1,capabilities:["synthetic-benchmark"]},
      {gatewayId:"gateway-operator-03",origin:"https://nadi-three.example.net",protocolVersion:1,capabilities:["synthetic-benchmark"]}
    ],
    ...overrides
  };
  return {
    keyId:"nadi-directory-v1",payload,
    signature:sign(null,Buffer.from(canonicalizeNadiDirectoryPayload(payload)),pair.privateKey).toString("base64url")
  };
}
const healthy={
  status:200,
  body:{
    ok:true,service:"nadi-gateway",protocolVersion:1,ready:true,
    dispatchEnabled:false,capabilities:["synthetic-benchmark"]
  }
};

test("federated discovery probes only signed directory origins and accepts benchmark-only health",async()=>{
  const pair=generateKeyPairSync("ed25519"),sequences=new Map(),calls=[];
  const discovery=createNadiFederatedGatewayDiscovery({
    trustedKeys:new Map([["nadi-directory-v1",pair.publicKey]]),
    sequenceStore:{async acceptSequence(id,sequence){const old=sequences.get(id)||0;if(sequence<=old)return false;sequences.set(id,sequence);return true;}},
    now,
    async probeGateway(input){
      calls.push(input);
      if(input.origin==="https://nadi-one.example.net")return healthy;
      if(input.origin==="https://nadi-two.example.net")return {
        status:200,body:{...healthy.body,dispatchEnabled:true}
      };
      throw new Error("network unavailable");
    }
  });
  const result=await discovery.refresh(signedDirectory(pair));
  assert.equal(calls.length,3);
  assert.ok(calls.every(call=>call.method==="GET"&&call.path==="/healthz"&&call.redirect==="error"));
  assert.deepEqual(result.available,[{
    gatewayId:"gateway-operator-01",origin:"https://nadi-one.example.net",
    available:true,capability:"synthetic-benchmark",protocolVersion:1
  }]);
  assert.equal(result.unavailable.length,2);
  assert.equal(result.unavailable[0].reason,"HEALTH_CONTRACT_MISMATCH");
  assert.equal(result.unavailable[1].reason,"HEALTH_PROBE_FAILED");
  assert.equal(result.dispatchEnabled,false);
  assert.equal(result.capability,"synthetic-benchmark");
});

test("invalid or replayed directory signatures never cause gateway probes",async()=>{
  const pair=generateKeyPairSync("ed25519"),sequences=new Map();let probes=0;
  const discovery=createNadiFederatedGatewayDiscovery({
    trustedKeys:new Map([["nadi-directory-v1",pair.publicKey]]),
    sequenceStore:{async acceptSequence(id,sequence){const old=sequences.get(id)||0;if(sequence<=old)return false;sequences.set(id,sequence);return true;}},
    now,async probeGateway(){probes++;return healthy;}
  });
  const envelope=signedDirectory(pair);
  const tampered={...envelope,payload:{...envelope.payload,sequence:9}};
  await assert.rejects(discovery.refresh(tampered),/NADI_DIRECTORY_SIGNATURE_INVALID/);
  await discovery.refresh(envelope);
  await assert.rejects(discovery.refresh(envelope),/NADI_DIRECTORY_SEQUENCE_REPLAYED/);
  assert.equal(probes,3);
});

test("discovery rejects inference-capable directory entries before network access",async()=>{
  const pair=generateKeyPairSync("ed25519");let probes=0;
  const discovery=createNadiFederatedGatewayDiscovery({
    trustedKeys:new Map([["nadi-directory-v1",pair.publicKey]]),
    sequenceStore:{async acceptSequence(){return true;}},
    now,async probeGateway(){probes++;return healthy;}
  });
  const envelope=signedDirectory(pair,{gateways:[{
    gatewayId:"gateway-operator-01",origin:"https://nadi-one.example.net",
    protocolVersion:1,capabilities:["inference"]
  }]});
  await assert.rejects(discovery.refresh(envelope),/NADI_DIRECTORY_GATEWAY_ENTRY_INVALID/);
  assert.equal(probes,0);
});

test("discovery bounds the number of concurrent gateway health probes",async()=>{
  const pair=generateKeyPairSync("ed25519");let active=0,maxActive=0;
  const gateways=Array.from({length:24},(_,index)=>({
    gatewayId:"gateway-"+String(index).padStart(8,"0"),
    origin:"https://node-"+index+".example.net",
    protocolVersion:1,capabilities:["synthetic-benchmark"]
  }));
  const discovery=createNadiFederatedGatewayDiscovery({
    trustedKeys:new Map([["nadi-directory-v1",pair.publicKey]]),
    sequenceStore:{async acceptSequence(){return true;}},now,
    async probeGateway(){
      active++;maxActive=Math.max(maxActive,active);
      await new Promise(resolve=>setTimeout(resolve,2));
      active--;return healthy;
    }
  });
  const result=await discovery.refresh(signedDirectory(pair,{gateways}));
  assert.equal(result.available.length,24);
  assert.ok(maxActive<=8);
});
