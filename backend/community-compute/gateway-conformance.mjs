import {
  signCommunityWorkerMessage
} from "./worker-protocol.mjs";

const MODEL_REVISION="sha256:"+"a".repeat(64);
const MODEL_ID="nadi-test/instruct";
const WORKER_ID="worker-conformance-01";
const SECRET="nadi-conformance-worker-secret-minimum-32";
const ADMIN_TOKEN="nadi-conformance-admin-token-minimum-32";

function wait(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
function nonce(label){return label+"-"+crypto.randomUUID().replaceAll("-","");}
function request(path,body,headers={}) {
  return new Request("https://nadi.test"+path,{
    method:body===undefined?"GET":"POST",
    headers:body===undefined?headers:{"content-type":"application/json",...headers},
    body:body===undefined?undefined:JSON.stringify(body)
  });
}
async function signed(payload){return {payload,signature:await signCommunityWorkerMessage(SECRET,payload)};}
async function admin(gateway,path,body,token=ADMIN_TOKEN){
  return gateway(request(path,body,{"authorization":"Bearer "+token}));
}
async function enroll(gateway){
  const response=await admin(gateway,"/v1/admin/workers",{
    workerId:WORKER_ID,secret:SECRET,models:[{id:MODEL_ID,revision:MODEL_REVISION}]
  });
  if(response.status!==200)throw new Error("Conformance harness could not enroll test worker: "+response.status);
}

export function registerNadiGatewayConformanceSuite({test,assert,createHarness}) {
  if(typeof test!=="function"||!assert||typeof createHarness!=="function")throw new TypeError("Conformance suite requires test, assert and createHarness.");
  test("NADI gateway conformance: health is ready but user dispatch remains disabled",async()=>{
    const h=await createHarness();
    try{
      const response=await h.gateway(request("/healthz"));
      const data=await response.json();
      assert.equal(response.status,200);
      assert.equal(data.protocolVersion,1);
      assert.equal(data.dispatchEnabled,false);
      assert.equal((await h.gateway(request("/v1/inference",{}))).status,404);
    }finally{h.store.close?.();}
  });
  test("NADI gateway conformance: request bodies require bounded JSON content",async()=>{
    const h=await createHarness();
    try{
      const wrongType=await h.gateway(new Request("https://nadi.test/v1/admin/workers",{
        method:"POST",headers:{"authorization":"Bearer "+ADMIN_TOKEN,"content-type":"text/plain"},body:"{}"
      }));
      assert.equal(wrongType.status,400);
      const oversized=await h.gateway(new Request("https://nadi.test/v1/admin/workers",{
        method:"POST",headers:{"authorization":"Bearer "+ADMIN_TOKEN,"content-type":"application/json"},
        body:JSON.stringify({padding:"x".repeat(13_000)})
      }));
      assert.equal(oversized.status,400);
    }finally{h.store.close?.();}
  });
  test("NADI gateway conformance: admin authentication and worker enrollment",async()=>{
    const h=await createHarness();
    try{
      const denied=await admin(h.gateway,"/v1/admin/workers",{workerId:WORKER_ID,secret:SECRET,models:[{id:MODEL_ID,revision:MODEL_REVISION}]},"wrong-token");
      assert.equal(denied.status,401);
      await enroll(h.gateway);
      const duplicate=await admin(h.gateway,"/v1/admin/workers",{workerId:WORKER_ID,secret:SECRET,models:[{id:MODEL_ID,revision:MODEL_REVISION}]});
      assert.equal(duplicate.status,409);
    }finally{h.store.close?.();}
  });
  test("NADI gateway conformance: signed benchmark challenge, atomic claim and bound signed result",async()=>{
    const h=await createHarness();
    try{
      await enroll(h.gateway);
      const challenge={
        protocolVersion:1,type:"benchmark.challenge",workerId:WORKER_ID,
        modelId:MODEL_ID,modelRevision:MODEL_REVISION,challengeId:nonce("bench"),
        challengeIndex:3,issuedAt:Date.now(),nonce:nonce("controller"),prompt:"synthetic test prompt"
      };
      const challengeEnvelope=await signed(challenge);
      const controllerPromise=h.gateway(request("/v1/benchmark",challenge,{"x-nadi-signature":challengeEnvelope.signature}));
      let claimed=null;
      for(let attempt=0;attempt<40&&!claimed;attempt++){
        const poll=await signed({protocolVersion:1,type:"benchmark.poll",workerId:WORKER_ID,issuedAt:Date.now(),nonce:nonce("poll")});
        const response=await h.gateway(request("/v1/worker/poll",poll));
        if(response.status===200)claimed=await response.json();
        else {assert.equal(response.status,204);await wait(5);}
      }
      assert.ok(claimed,"gateway did not expose pending benchmark challenge");
      assert.deepEqual(claimed.payload,challenge);
      const resultPayload={
        protocolVersion:1,type:"benchmark.result",workerId:WORKER_ID,modelId:MODEL_ID,
        modelRevision:MODEL_REVISION,challengeId:challenge.challengeId,challengeIndex:3,
        issuedAt:Date.now(),nonce:nonce("result"),text:"synthetic result"
      };
      const resultEnvelope=await signed(resultPayload);
      const accepted=await h.gateway(request("/v1/worker/result",resultEnvelope));
      assert.equal(accepted.status,200);
      assert.deepEqual(await accepted.json(),{accepted:true});
      const retry=await h.gateway(request("/v1/worker/result",resultEnvelope));
      assert.equal(retry.status,200);
      assert.deepEqual(await retry.json(),{accepted:true});
      const returned=await controllerPromise;
      assert.equal(returned.status,200);
      const returnedEnvelope=await returned.json();
      assert.deepEqual(returnedEnvelope.payload,resultPayload);
      assert.equal(returnedEnvelope.signature,resultEnvelope.signature);
    }finally{h.store.close?.();}
  });
  test("NADI gateway conformance: worker nonces are single-use",async()=>{
    const h=await createHarness();
    try{
      await enroll(h.gateway);
      const envelope=await signed({protocolVersion:1,type:"benchmark.poll",workerId:WORKER_ID,issuedAt:Date.now(),nonce:nonce("replay")});
      assert.equal((await h.gateway(request("/v1/worker/poll",envelope))).status,204);
      const replay=await h.gateway(request("/v1/worker/poll",envelope));
      assert.equal(replay.status,401);
      assert.match((await replay.json()).error,/NONCE_REPLAYED/);
    }finally{h.store.close?.();}
  });
  test("NADI gateway conformance: revocation immediately blocks worker access",async()=>{
    const h=await createHarness();
    try{
      await enroll(h.gateway);
      const revoked=await admin(h.gateway,"/v1/admin/workers/"+WORKER_ID+"/revoke",{});
      assert.equal(revoked.status,200);
      const poll=await signed({protocolVersion:1,type:"benchmark.poll",workerId:WORKER_ID,issuedAt:Date.now(),nonce:nonce("revoked")});
      assert.equal((await h.gateway(request("/v1/worker/poll",poll))).status,401);
    }finally{h.store.close?.();}
  });
  test("NADI gateway conformance: exact model revision is enforced before challenge acceptance",async()=>{
    const h=await createHarness();
    try{
      await enroll(h.gateway);
      const challenge={
        protocolVersion:1,type:"benchmark.challenge",workerId:WORKER_ID,
        modelId:MODEL_ID,modelRevision:"sha256:"+"b".repeat(64),
        challengeId:nonce("wrong-model"),challengeIndex:0,issuedAt:Date.now(),
        nonce:nonce("wrong-revision"),prompt:"synthetic test prompt"
      };
      const envelope=await signed(challenge);
      const response=await h.gateway(request("/v1/benchmark",challenge,{"x-nadi-signature":envelope.signature}));
      assert.equal(response.status,403);
    }finally{h.store.close?.();}
  });
}
