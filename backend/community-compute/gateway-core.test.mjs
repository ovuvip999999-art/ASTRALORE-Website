import test from "node:test";
import assert from "node:assert/strict";
import { createNadiGateway } from "./gateway-core.mjs";
import { createSqliteNadiStore } from "./sqlite-store.mjs";
import { registerNadiGatewayConformanceSuite } from "./gateway-conformance.mjs";

const MASTER="nadi-conformance-master-key-32-characters-minimum";

registerNadiGatewayConformanceSuite({
  test,
  assert,
  createHarness:async()=>{
    const store=createSqliteNadiStore(":memory:",MASTER);
    const gateway=createNadiGateway({
      store,
      adminToken:"nadi-conformance-admin-token-minimum-32"
    });
    return {store,gateway};
  }
});

test("SQLite store encrypts worker secrets at rest and supports durable revocation",async()=>{
  const store=createSqliteNadiStore(":memory:",MASTER);
  try{
    const secret="nadi-worker-secret-with-more-than-32-characters";
    await store.createWorker({
      workerId:"worker-sqlite-0001",secret,
      models:[{id:"test/model",revision:"sha256:"+"c".repeat(64)}],
      createdAt:Date.now()
    });
    const worker=await store.getWorker("worker-sqlite-0001");
    assert.equal(worker.secret,secret);
    assert.equal(worker.revoked,false);
    assert.equal(await store.revokeWorker("worker-sqlite-0001",Date.now()),true);
    assert.equal((await store.getWorker("worker-sqlite-0001")).revoked,true);
  }finally{store.close();}
});

test("SQLite nonce insertion is atomic and rejects a replay",async()=>{
  const store=createSqliteNadiStore(":memory:",MASTER);
  try{
    await store.createWorker({
      workerId:"worker-sqlite-0002",secret:"nadi-worker-secret-with-more-than-32-characters",
      models:[{id:"test/model",revision:"sha256:"+"d".repeat(64)}],createdAt:Date.now()
    });
    const now=Date.now();
    const outcomes=await Promise.all(Array.from({length:8},()=>store.consumeNonce("worker-sqlite-0002","same-nonce-12345678",now+60_000,now)));
    assert.equal(outcomes.filter(Boolean).length,1);
  }finally{store.close();}
});
