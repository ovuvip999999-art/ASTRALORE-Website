import {
  ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
  signCommunityWorkerMessage,
  verifyCommunityWorkerMessage
} from "./worker-protocol.mjs";

const MAX_BODY_BYTES = 12_000;
const MAX_PROMPT_CHARS = 2_048;
const MAX_OUTPUT_CHARS = 4_096;
const CHALLENGE_WAIT_MS = 27_000;
const NONCE_TTL_MS = 2 * 60_000;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const REVISION_PATTERN = /^sha256:[a-f0-9]{64}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store, max-age=0",
      "pragma": "no-cache",
      "x-content-type-options": "nosniff"
    }
  });
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readJson(request) {
  const type = request.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|$)/i.test(type)) throw new Error("CONTENT_TYPE");
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BODY_BYTES) throw new Error("BODY_TOO_LARGE");
  const reader = request.body?.getReader();
  if (!reader) {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) throw new Error("BODY_TOO_LARGE");
    return JSON.parse(raw);
  }
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new Error("BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes));
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
function unhex(value) {
  if (typeof value !== "string" || !/^(?:[a-f0-9]{2})+$/i.test(value)) throw new Error("INVALID_CIPHERTEXT");
  return new Uint8Array(value.match(/.{2}/g).map(x => parseInt(x, 16)));
}
function randomBytes(size) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return bytes;
}
async function encryptionKey(master) {
  if (typeof master !== "string" || master.length < 32) throw new Error("NADI_MASTER_KEY_NOT_CONFIGURED");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(master));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt","decrypt"]);
}
async function encryptSecret(master, secret) {
  const iv = randomBytes(12);
  const key = await encryptionKey(master);
  const encrypted = await crypto.subtle.encrypt({name:"AES-GCM",iv}, key, new TextEncoder().encode(secret));
  return {iv:hex(iv),ciphertext:hex(encrypted),version:1};
}
async function decryptSecret(master, record) {
  if (!isRecord(record) || record.version !== 1) throw new Error("NADI_WORKER_SECRET_UNAVAILABLE");
  const key = await encryptionKey(master);
  const decrypted = await crypto.subtle.decrypt({name:"AES-GCM",iv:unhex(record.iv)}, key, unhex(record.ciphertext));
  return new TextDecoder("utf-8",{fatal:true}).decode(decrypted);
}
async function equalSecret(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const [a,b] = await Promise.all([
    crypto.subtle.digest("SHA-256",new TextEncoder().encode(left)),
    crypto.subtle.digest("SHA-256",new TextEncoder().encode(right))
  ]);
  const x=new Uint8Array(a), y=new Uint8Array(b);
  let difference=0;
  for(let i=0;i<x.length;i++) difference |= x[i]^y[i];
  return difference===0;
}
function validModelList(models) {
  return Array.isArray(models) && models.length>0 && models.length<=8 &&
    models.every(m=>isRecord(m) && typeof m.id==="string" && m.id.trim().length>0 &&
      m.id.length<=160 && typeof m.revision==="string" && REVISION_PATTERN.test(m.revision));
}

export class NadiWorkerDirectory {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.waiters = new Map();
  }

  async consumeNonce(nonce, expiresAt) {
    if (typeof nonce!=="string" || !SAFE_ID_PATTERN.test(nonce) ||
        !Number.isSafeInteger(expiresAt) || expiresAt<=Date.now() ||
        expiresAt>Date.now()+NONCE_TTL_MS) return false;
    const accepted = await this.state.storage.transaction(async tx => {
      const key="nonce:"+nonce;
      const existing=await tx.get(key);
      if (Number(existing)>Date.now()) return false;
      await tx.put(key,expiresAt);
      return true;
    });
    if (accepted) {
      const alarm=await this.state.storage.getAlarm();
      if (!alarm || alarm>Date.now()+30_000) await this.state.storage.setAlarm(Date.now()+30_000);
    }
    return accepted;
  }

  async getWorker() {
    return this.state.storage.get("worker");
  }

  async getSecret(worker) {
    if (!worker || worker.revoked===true) throw new Error("NADI_WORKER_CREDENTIAL_REVOKED");
    return decryptSecret(this.env.NADI_MASTER_KEY,worker.secret);
  }

  async verifyEnvelope(envelope, worker, nowMs=Date.now()) {
    if (!isRecord(envelope) || !isRecord(envelope.payload) || typeof envelope.signature!=="string") {
      return {valid:false,reason:"INVALID_ENVELOPE"};
    }
    const secret=await this.getSecret(worker);
    return verifyCommunityWorkerMessage({
      secret,payload:envelope.payload,signature:envelope.signature,nowMs,
      consumeNonce:(nonce,expiresAt)=>this.consumeNonce(nonce,expiresAt)
    });
  }

  async fetch(request) {
    const url=new URL(request.url);
    if (request.method==="POST" && url.pathname==="/internal/registry/add") {
      const input=await request.json();
      if (!isRecord(input) || !ID_PATTERN.test(input.workerId||"") || input.workerId==="nadi-registry") {
        return json({error:"INVALID_WORKER_ID"},400);
      }
      const key="registered:"+input.workerId;
      if (await this.state.storage.get(key)===true) return json({error:"WORKER_ALREADY_REGISTERED"},409);
      await this.state.storage.put(key,true);
      return json({registered:true,workerId:input.workerId});
    }
    if (request.method==="POST" && url.pathname==="/internal/registry/has") {
      const input=await request.json();
      if (!isRecord(input) || !ID_PATTERN.test(input.workerId||"") || input.workerId==="nadi-registry") {
        return json({error:"INVALID_WORKER_ID"},400);
      }
      return json({registered:(await this.state.storage.get("registered:"+input.workerId))===true});
    }
    if (request.method==="POST" && url.pathname==="/internal/registry/remove") {
      const input=await request.json();
      if (!isRecord(input) || !ID_PATTERN.test(input.workerId||"") || input.workerId==="nadi-registry") {
        return json({error:"INVALID_WORKER_ID"},400);
      }
      await this.state.storage.delete("registered:"+input.workerId);
      return json({registered:false,workerId:input.workerId});
    }
    if (request.method==="POST" && url.pathname==="/internal/provision") {
      const input=await request.json();
      if (!isRecord(input) || !ID_PATTERN.test(input.workerId||"") ||
          typeof input.secret!=="string" || input.secret.length<32 || input.secret.length>256 ||
          !validModelList(input.models)) return json({error:"INVALID_PROVISIONING_INPUT"},400);
      if (await this.getWorker()) return json({error:"WORKER_CREDENTIAL_ALREADY_EXISTS"},409);
      const worker={
        workerId:input.workerId,
        secret:await encryptSecret(this.env.NADI_MASTER_KEY,input.secret),
        models:input.models.map(m=>({id:m.id,revision:m.revision})),
        createdAt:Date.now(),
        revoked:false
      };
      await this.state.storage.put("worker",worker);
      return json({created:true,workerId:worker.workerId,models:worker.models});
    }

    if (request.method==="POST" && url.pathname==="/internal/revoke") {
      const worker=await this.getWorker();
      if (!worker) return json({error:"WORKER_NOT_FOUND"},404);
      worker.revoked=true;
      worker.revokedAt=Date.now();
      await this.state.storage.put("worker",worker);
      const pending=await this.state.storage.list({prefix:"challenge:"});
      for (const [key,value] of pending) {
        if (value.state!=="completed") await this.state.storage.delete(key);
      }
      for (const [key,waiter] of this.waiters) {
        waiter.resolve(null);
        this.waiters.delete(key);
      }
      return json({revoked:true});
    }

    const worker=await this.getWorker();
    if (!worker) return json({error:"NADI_WORKER_NOT_ENROLLED"},401);

    if (request.method==="POST" && url.pathname==="/internal/challenge") {
      const envelope=await request.json();
      const payload=envelope?.payload;
      if (!isRecord(payload) || Object.keys(payload).sort().join("|")!==["challengeId","challengeIndex","issuedAt","modelId","modelRevision","nonce","protocolVersion","prompt","type","workerId"].sort().join("|") ||
          payload.type!=="benchmark.challenge" ||
          payload.protocolVersion!==ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION ||
          payload.workerId!==worker.workerId || !SAFE_ID_PATTERN.test(payload.challengeId||"") ||
          !Number.isSafeInteger(payload.challengeIndex) || payload.challengeIndex<0 ||
          typeof payload.modelId!=="string" || !REVISION_PATTERN.test(payload.modelRevision||"") ||
          typeof payload.prompt!=="string" || payload.prompt.length<1 || payload.prompt.length>MAX_PROMPT_CHARS) {
        return json({error:"NADI_BENCHMARK_CHALLENGE_INVALID"},400);
      }
      if (!worker.models.some(m=>m.id===payload.modelId && m.revision===payload.modelRevision)) {
        return json({error:"NADI_WORKER_MODEL_REVISION_NOT_REGISTERED"},403);
      }
      if (worker.revoked) return json({error:"NADI_WORKER_CREDENTIAL_REVOKED"},403);
      const verified=await this.verifyEnvelope(envelope,worker);
      if (!verified.valid) return json({error:"NADI_BENCHMARK_REQUEST_"+verified.reason},401);
      const key="challenge:"+payload.challengeId;
      if (await this.state.storage.get(key)) return json({error:"NADI_BENCHMARK_CHALLENGE_REPLAYED"},409);
      let resolve;
      const resultPromise=new Promise(r=>{resolve=r;});
      this.waiters.set(payload.challengeId,{resolve});
      await this.state.storage.put(key,{
        payload,signature:envelope.signature,state:"pending",
        expiresAt:Date.now()+CHALLENGE_WAIT_MS
      });
      await this.state.storage.setAlarm(Date.now()+30_000);
      let timer;
      try {
        const result=await Promise.race([
          resultPromise,
          new Promise(r=>{timer=setTimeout(()=>r(null),CHALLENGE_WAIT_MS);})
        ]);
        if (!result) {
          const saved=await this.state.storage.get(key);
          if (saved && saved.state!=="completed") await this.state.storage.delete(key);
          return json({error:"NADI_WORKER_RESULT_TIMEOUT"},504);
        }
        return json(result);
      } finally {
        clearTimeout(timer);
        this.waiters.delete(payload.challengeId);
      }
    }

    if (request.method==="POST" && url.pathname==="/internal/poll") {
      const envelope=await request.json();
      const payload=envelope?.payload;
      if (!isRecord(payload) || Object.keys(payload).sort().join("|")!==["issuedAt","nonce","protocolVersion","type","workerId"].sort().join("|") ||
          payload.type!=="benchmark.poll" ||
          payload.protocolVersion!==ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION ||
          payload.workerId!==worker.workerId) return json({error:"NADI_WORKER_POLL_INVALID"},400);
      if (worker.revoked) return json({error:"NADI_WORKER_CREDENTIAL_REVOKED"},403);
      const verified=await this.verifyEnvelope(envelope,worker);
      if (!verified.valid) return json({error:"NADI_WORKER_POLL_"+verified.reason},401);
      const challenges=await this.state.storage.list({prefix:"challenge:"});
      const selected=[...challenges.entries()].find(([,item])=>item.state==="pending" && item.expiresAt>Date.now());
      if (!selected) return new Response(null,{status:204,headers:{"cache-control":"no-store"}});
      const [key,challenge]=selected;
      challenge.state="claimed";
      challenge.claimedAt=Date.now();
      await this.state.storage.put(key,challenge);
      return json({payload:challenge.payload,signature:challenge.signature});
    }

    if (request.method==="POST" && url.pathname==="/internal/result") {
      const envelope=await request.json();
      const payload=envelope?.payload;
      if (!isRecord(payload) || Object.keys(payload).sort().join("|")!==["challengeId","challengeIndex","issuedAt","modelId","modelRevision","nonce","protocolVersion","text","type","workerId"].sort().join("|") ||
          payload.type!=="benchmark.result" ||
          payload.protocolVersion!==ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION ||
          payload.workerId!==worker.workerId || !SAFE_ID_PATTERN.test(payload.challengeId||"") ||
          !Number.isSafeInteger(payload.challengeIndex) || typeof payload.text!=="string" ||
          payload.text.length<1 || payload.text.length>MAX_OUTPUT_CHARS ||
          !REVISION_PATTERN.test(payload.modelRevision||"") || typeof payload.modelId!=="string") {
        return json({error:"NADI_WORKER_RESULT_INVALID"},400);
      }
      if (worker.revoked) return json({error:"NADI_WORKER_CREDENTIAL_REVOKED"},403);
      const verified=await this.verifyEnvelope(envelope,worker);
      if (!verified.valid) return json({error:"NADI_WORKER_RESULT_"+verified.reason},401);
      const key="challenge:"+payload.challengeId;
      const challenge=await this.state.storage.get(key);
      if (!challenge || challenge.state!=="claimed" || challenge.expiresAt<=Date.now() ||
          payload.modelId!==challenge.payload.modelId ||
          payload.modelRevision!==challenge.payload.modelRevision ||
          payload.challengeIndex!==challenge.payload.challengeIndex) {
        return json({error:"NADI_WORKER_RESULT_CHALLENGE_MISMATCH"},409);
      }
      const result={payload,signature:envelope.signature};
      challenge.state="completed";
      challenge.completedAt=Date.now();
      await this.state.storage.put(key,challenge);
      const waiter=this.waiters.get(payload.challengeId);
      if (waiter) waiter.resolve(result);
      return json({accepted:true});
    }

    return json({error:"NOT_FOUND"},404);
  }

  async alarm() {
    const now=Date.now();
    const entries=await this.state.storage.list();
    for (const [key,value] of entries) {
      if (key.startsWith("nonce:") && Number(value)<=now) await this.state.storage.delete(key);
      if (key.startsWith("challenge:") && value.expiresAt<=now) {
        await this.state.storage.delete(key);
        const waiter=this.waiters.get(key.slice("challenge:".length));
        if (waiter) waiter.resolve(null);
      }
    }
    const remaining=await this.state.storage.list();
    const transientRemains=[...remaining.keys()].some(key=>key.startsWith("nonce:")||key.startsWith("challenge:"));
    if (transientRemains) await this.state.storage.setAlarm(now+60_000);
    else await this.state.storage.deleteAlarm();
  }
}

async function internalCall(env, workerId, path, body) {
  if (!env.WORKER_DIRECTORY) throw new Error("NADI_WORKER_DIRECTORY_BINDING_MISSING");
  const stub=env.WORKER_DIRECTORY.get(env.WORKER_DIRECTORY.idFromName(workerId));
  return stub.fetch("https://nadi-directory.internal"+path,{
    method:"POST",
    headers:{"content-type":"application/json","cache-control":"no-store"},
    body:JSON.stringify(body)
  });
}

async function registryCall(env,path,body) {
  const response=await internalCall(env,"nadi-registry",path,body);
  let data={};
  try{data=await response.json();}catch{}
  return {response,data};
}
async function isWorkerRegistered(env,workerId) {
  const {response,data}=await registryCall(env,"/internal/registry/has",{workerId});
  return response.ok && data.registered===true;
}

function authorizedAdmin(request, env) {
  const header=request.headers.get("authorization")||"";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if (request.method==="GET" && url.pathname==="/healthz") {
      return json({ok:true,service:"nadi-benchmark-gateway",dispatchEnabled:false,workerEnrollment:"operator-provisioned-only"});
    }
    if (url.pathname.startsWith("/v1/admin/")) {
      if (!env.NADI_ADMIN_TOKEN || !await equalSecret(authorizedAdmin(request,env),env.NADI_ADMIN_TOKEN)) {
        return json({error:"UNAUTHORIZED"},401);
      }
      if (request.method==="POST" && url.pathname==="/v1/admin/workers") {
        let input;
        try { input=await readJson(request); } catch { return json({error:"INVALID_JSON"},400); }
        if (!isRecord(input) || !ID_PATTERN.test(input.workerId||"")) return json({error:"INVALID_WORKER_ID"},400);
        if (input.workerId==="nadi-registry") return json({error:"RESERVED_WORKER_ID"},400);
        const registered=await registryCall(env,"/internal/registry/add",{workerId:input.workerId});
        if (!registered.response.ok) return new Response(JSON.stringify(registered.data),{status:registered.response.status,headers:{"content-type":"application/json","cache-control":"no-store"}});
        const response=await internalCall(env,input.workerId,"/internal/provision",input);
        if (!response.ok) await registryCall(env,"/internal/registry/remove",{workerId:input.workerId});
        return new Response(response.body,response);
      }
      const revoke=url.pathname.match(/^\/v1\/admin\/workers\/([A-Za-z0-9][A-Za-z0-9._-]{7,63})\/revoke$/);
      if (request.method==="POST" && revoke) {
        if (!await isWorkerRegistered(env,revoke[1])) return json({error:"WORKER_NOT_FOUND"},404);
        const response=await internalCall(env,revoke[1],"/internal/revoke",{});
        if (response.ok) await registryCall(env,"/internal/registry/remove",{workerId:revoke[1]});
        return new Response(response.body,response);
      }
      return json({error:"NOT_FOUND"},404);
    }

    if (request.method!=="POST") return json({error:"METHOD_NOT_ALLOWED"},405);
    if (url.pathname==="/v1/benchmark") {
      let payload;
      try { payload=await readJson(request); } catch { return json({error:"INVALID_JSON"},400); }
      if (!isRecord(payload) || !ID_PATTERN.test(payload.workerId||"")) return json({error:"INVALID_WORKER_ID"},400);
      if (!await isWorkerRegistered(env,payload.workerId)) return json({error:"NADI_WORKER_NOT_ENROLLED"},401);
      const signature=request.headers.get("x-nadi-signature");
      if (!signature) return json({error:"SIGNATURE_REQUIRED"},401);
      const response=await internalCall(env,payload.workerId,"/internal/challenge",{payload,signature});
      return new Response(response.body,response);
    }

    if (url.pathname==="/v1/worker/poll" || url.pathname==="/v1/worker/result") {
      let envelope;
      try { envelope=await readJson(request); } catch { return json({error:"INVALID_JSON"},400); }
      const workerId=envelope?.payload?.workerId;
      if (!ID_PATTERN.test(workerId||"") || typeof envelope.signature!=="string") {
        return json({error:"INVALID_WORKER_ENVELOPE"},400);
      }
      if (!await isWorkerRegistered(env,workerId)) return json({error:"NADI_WORKER_NOT_ENROLLED"},401);
      const path=url.pathname.endsWith("/poll")?"/internal/poll":"/internal/result";
      const response=await internalCall(env,workerId,path,envelope);
      return new Response(response.body,response);
    }
    return json({error:"NOT_FOUND"},404);
  }
};

