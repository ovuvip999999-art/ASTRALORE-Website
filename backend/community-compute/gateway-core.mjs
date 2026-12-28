import {
  ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
  verifyCommunityWorkerMessage,
  signCommunityWorkerMessage
} from "./worker-protocol.mjs";

const WORKER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const REVISION = /^sha256:[a-f0-9]{64}$/;
const MAX_BODY = 12_000;
const MAX_PROMPT = 2_048;
const MAX_OUTPUT = 4_096;
const NONCE_TTL = 120_000;

function record(value) { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store, max-age=0",
    "x-content-type-options": "nosniff"
  }});
}
async function readJson(request) {
  if (!/^application\\/json(?:\\s*;|$)/i.test(request.headers.get("content-type") || "")) throw new Error("CONTENT_TYPE");
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BODY) throw new Error("BODY_TOO_LARGE");
  const reader = request.body?.getReader();
  if (!reader) { const raw = await request.text(); if (new TextEncoder().encode(raw).byteLength > MAX_BODY) throw new Error("BODY_TOO_LARGE"); return JSON.parse(raw); }
  const chunks = []; let total = 0;
  try { while (true) { const {done,value} = await reader.read(); if (done) break; total += value.byteLength; if (total > MAX_BODY) { await reader.cancel(); throw new Error("BODY_TOO_LARGE"); } chunks.push(value); } }
  finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes));
}
function exactKeys(value, keys) { return record(value) && Object.keys(value).sort().join("|") === [...keys].sort().join("|"); }
async function sameSecret(a,b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [x,y] = await Promise.all([crypto.subtle.digest("SHA-256",new TextEncoder().encode(a)),crypto.subtle.digest("SHA-256",new TextEncoder().encode(b))]);
  const left=new Uint8Array(x),right=new Uint8Array(y); let diff=0; for(let i=0;i<left.length;i++) diff|=left[i]^right[i]; return diff===0;
}
function validateModelList(models) {
  return Array.isArray(models) && models.length > 0 && models.length <= 8 && models.every(m => record(m) && typeof m.id === "string" && m.id.trim().length > 0 && m.id.length <= 160 && typeof m.revision === "string" && REVISION.test(m.revision));
}

/**
 * Provider-neutral benchmark gateway. `store` must implement atomic nonce
 * consumption, atomic challenge claiming, and idempotent result completion.
 * This service intentionally has no user-prompt inference dispatch route.
 */
export function createNadiGateway({ store, adminToken, now = () => Date.now() } = {}) {
  const required = ["getWorker","createWorker","revokeWorker","consumeNonce","createChallenge","claimChallenge","completeChallenge","isCompletedResult"];
  if (!store || required.some(name => typeof store[name] !== "function")) throw new TypeError("A complete durable NADI store adapter is required.");
  if (typeof adminToken !== "string" || adminToken.length < 32) throw new TypeError("NADI_ADMIN_TOKEN must contain at least 32 characters.");
  async function verify(envelope, worker, type) {
    if (!record(envelope) || !record(envelope.payload) || typeof envelope.signature !== "string" || envelope.payload.workerId !== worker.workerId || envelope.payload.protocolVersion !== ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION || envelope.payload.type !== type) return {valid:false,reason:"INVALID_ENVELOPE"};
    return verifyCommunityWorkerMessage({ secret:worker.secret, payload:envelope.payload, signature:envelope.signature, nowMs:now(), consumeNonce:async(nonce,expiresAt)=>{ const accepted=await store.consumeNonce(worker.workerId,nonce,expiresAt,now()); return accepted || (type==="benchmark.result" && await store.isCompletedResult(envelope.payload,envelope.signature)); } });
  }
  async function workerFor(id) {
    if (!WORKER_ID.test(id || "")) return null;
    const worker = await store.getWorker(id);
    return worker && worker.revoked !== true ? worker : null;
  }
  return async function fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/healthz") return json({ok:true,service:"nadi-gateway",protocolVersion:ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,ready:true,dispatchEnabled:false,capabilities:["synthetic-benchmark"]});
    if (url.pathname.startsWith("/v1/admin/")) {
      const header=request.headers.get("authorization") || "";
      if (!await sameSecret(header.startsWith("Bearer ") ? header.slice(7) : "",adminToken)) return json({error:"UNAUTHORIZED"},401);
      if (request.method === "POST" && url.pathname === "/v1/admin/workers") {
        let input; try { input=await readJson(request); } catch { return json({error:"INVALID_JSON"},400); }
        if (!record(input) || !WORKER_ID.test(input.workerId || "") || input.workerId === "nadi-registry" || typeof input.secret !== "string" || input.secret.length < 32 || input.secret.length > 256 || !validateModelList(input.models)) return json({error:"INVALID_PROVISIONING_INPUT"},400);
        try { await store.createWorker({workerId:input.workerId,secret:input.secret,models:input.models,createdAt:now()}); } catch (error) { return json({error:error?.code || "WORKER_ALREADY_EXISTS"},409); }
        return json({created:true,workerId:input.workerId,models:input.models});
      }
      const revoke=url.pathname.match(/^\\/v1\\/admin\\/workers\\/([A-Za-z0-9][A-Za-z0-9._-]{7,63})\\/revoke$/);
      if (request.method === "POST" && revoke) { const ok=await store.revokeWorker(revoke[1],now()); return ok ? json({revoked:true}) : json({error:"WORKER_NOT_FOUND"},404); }
      return json({error:"NOT_FOUND"},404);
    }
    if (request.method !== "POST") return json({error:"METHOD_NOT_ALLOWED"},405);
    if (url.pathname === "/v1/benchmark") {
      let payload; try { payload=await readJson(request); } catch { return json({error:"INVALID_JSON"},400); }
      if (!record(payload) || !WORKER_ID.test(payload.workerId || "")) return json({error:"INVALID_WORKER_ID"},400);
      const worker=await workerFor(payload.workerId); if (!worker) return json({error:"NADI_WORKER_NOT_ENROLLED"},401);
      const signature=request.headers.get("x-nadi-signature"); if (typeof signature !== "string") return json({error:"SIGNATURE_REQUIRED"},401);
      const envelope={payload,signature};
      if (!exactKeys(payload,["protocolVersion","type","workerId","modelId","modelRevision","challengeId","challengeIndex","issuedAt","nonce","prompt"]) || payload.type!=="benchmark.challenge" || payload.protocolVersion!==ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION || !SAFE_ID.test(payload.challengeId || "") || !Number.isSafeInteger(payload.challengeIndex) || payload.challengeIndex<0 || typeof payload.modelId!=="string" || !REVISION.test(payload.modelRevision || "") || typeof payload.prompt!=="string" || payload.prompt.length<1 || payload.prompt.length>MAX_PROMPT) return json({error:"NADI_BENCHMARK_CHALLENGE_INVALID"},400);
      if (!worker.models.some(m=>m.id===payload.modelId && m.revision===payload.modelRevision)) return json({error:"NADI_WORKER_MODEL_REVISION_NOT_REGISTERED"},403);
      const checked=await verify(envelope,worker,"benchmark.challenge"); if (!checked.valid) return json({error:"NADI_BENCHMARK_REQUEST_"+checked.reason},401);
      try { await store.createChallenge({payload,signature,expiresAt:now()+30_000}); } catch (error) { return json({error:error?.code || "CHALLENGE_CONFLICT"},409); }
      const result=await store.waitForChallenge?.(payload.challengeId,30_000);
      return result ? json(result) : json({error:"NADI_WORKER_RESULT_TIMEOUT"},504);
    }
    if (url.pathname === "/v1/worker/poll" || url.pathname === "/v1/worker/result") {
      let envelope; try { envelope=await readJson(request); } catch { return json({error:"INVALID_JSON"},400); }
      const payload=envelope?.payload;
      if (!record(payload) || typeof payload.workerId!=="string" || typeof envelope.signature!=="string") return json({error:"INVALID_WORKER_ENVELOPE"},400);
      const worker=await workerFor(payload.workerId); if (!worker) return json({error:"NADI_WORKER_NOT_ENROLLED"},401);
      const type=url.pathname.endsWith("/poll") ? "benchmark.poll" : "benchmark.result";
      if (type==="benchmark.poll" && !exactKeys(payload,["protocolVersion","type","workerId","issuedAt","nonce"])) return json({error:"NADI_WORKER_POLL_INVALID"},400);
      if (type==="benchmark.result" && (!exactKeys(payload,["protocolVersion","type","workerId","modelId","modelRevision","challengeId","challengeIndex","issuedAt","nonce","text"]) || !SAFE_ID.test(payload.challengeId || "") || !Number.isSafeInteger(payload.challengeIndex) || typeof payload.modelId!=="string" || !REVISION.test(payload.modelRevision || "") || typeof payload.text!=="string" || payload.text.length<1 || payload.text.length>MAX_OUTPUT)) return json({error:"NADI_WORKER_RESULT_INVALID"},400);
      const checked=await verify(envelope,worker,type); if (!checked.valid) return json({error:"NADI_WORKER_"+type.toUpperCase().replace(".","_")+"_"+checked.reason},401);
      if (type==="benchmark.poll") { const challenge=await store.claimChallenge(worker.workerId,now()); return challenge ? json(challenge) : new Response(null,{status:204,headers:{"cache-control":"no-store"}}); }
      const result=await store.completeChallenge(payload,envelope.signature,now()); return result.accepted ? json({accepted:true}) : json({error:result.reason || "NADI_WORKER_RESULT_CHALLENGE_MISMATCH"},409);
    }
    return json({error:"NOT_FOUND"},404);
  };
}

export { ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION };
