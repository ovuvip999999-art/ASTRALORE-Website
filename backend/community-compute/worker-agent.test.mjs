import test from "node:test";
import assert from "node:assert/strict";
import {createNadiWorkerAgent} from "./worker-agent.mjs";
import {signCommunityWorkerMessage} from "./worker-protocol.mjs";

const SECRET="nadi-test-worker-secret-with-at-least-32-characters";
const WORKER="worker-12345678";
const MODEL="Qwen/Qwen2.5-7B-Instruct";
const REVISION="sha256:"+"a".repeat(64);

test("agent polls, verifies exact model binding, runs only the supplied challenge and signs its result",async()=>{
  let resultEnvelope;
  const challenge={
    protocolVersion:1,type:"benchmark.challenge",workerId:WORKER,modelId:MODEL,
    modelRevision:REVISION,challengeId:"bench-12345678",challengeIndex:2,
    issuedAt:Date.now(),nonce:"controller-challenge-nonce-12345678",
    prompt:"synthetic prompt"
  };
  const challengeEnvelope={payload:challenge,signature:await signCommunityWorkerMessage(SECRET,challenge)};
  const agent=createNadiWorkerAgent({
    gatewayUrl:"https://gateway.example",workerId:WORKER,secret:SECRET,
    modelId:MODEL,modelRevision:REVISION,
    runModel:async prompt=>{assert.equal(prompt,"synthetic prompt");return '{"nonce":"n","answer":1}';},
    consumeControllerNonce:async()=>true,
    now:()=>Date.now(),
    fetchImpl:async(url,options)=>{
      if(url.endsWith("/v1/worker/poll"))return new Response(JSON.stringify(challengeEnvelope),{headers:{"content-type":"application/json"}});
      resultEnvelope=JSON.parse(options.body);
      return new Response(JSON.stringify({accepted:true}),{headers:{"content-type":"application/json"}});
    }
  });
  assert.equal(await agent.runOnce(),true);
  assert.equal(resultEnvelope.payload.type,"benchmark.result");
  assert.equal(resultEnvelope.payload.modelRevision,REVISION);
  assert.equal(resultEnvelope.payload.text,'{"nonce":"n","answer":1}');
  assert.equal(typeof resultEnvelope.signature,"string");
});

test("agent rejects a challenge for a different model revision before invoking inference",async()=>{
  const challenge={protocolVersion:1,type:"benchmark.challenge",workerId:WORKER,modelId:MODEL,
    modelRevision:"sha256:"+"c".repeat(64),challengeId:"bench-12345678",challengeIndex:1,
    issuedAt:Date.now(),nonce:"controller-challenge-nonce-12345678",prompt:"no"};
  const envelope={payload:challenge,signature:await signCommunityWorkerMessage(SECRET,challenge)};
  let called=false;
  const agent=createNadiWorkerAgent({
    gatewayUrl:"https://gateway.example",workerId:WORKER,secret:SECRET,
    modelId:MODEL,modelRevision:REVISION,runModel:async()=>{called=true;return "x";},
    consumeControllerNonce:async()=>true,
    fetchImpl:async()=>new Response(JSON.stringify(envelope),{headers:{"content-type":"application/json"}})
  });
  await assert.rejects(()=>agent.runOnce(),/BINDING_INVALID/);
  assert.equal(called,false);
});

test("agent requires HTTPS, pinned model revision and durable nonce adapter",()=>{
  const base={workerId:WORKER,secret:SECRET,modelId:MODEL,modelRevision:REVISION,runModel:async()=>"x",consumeControllerNonce:async()=>true};
  assert.throws(()=>createNadiWorkerAgent({...base,gatewayUrl:"http://gateway.example"}),/HTTPS origin/);
  assert.throws(()=>createNadiWorkerAgent({...base,gatewayUrl:"https://gateway.example",modelRevision:"main"}),/configuration is incomplete/);
  assert.throws(()=>createNadiWorkerAgent({...base,gatewayUrl:"https://gateway.example",consumeControllerNonce:undefined}),/configuration is incomplete/);
});
