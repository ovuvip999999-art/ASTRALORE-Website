import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

function keyFrom(value) {
  if (typeof value !== "string" || value.length < 32) throw new Error("NADI_MASTER_KEY must contain at least 32 characters.");
  return createHash("sha256").update(value,"utf8").digest();
}
function encrypt(key, value) {
  const iv=randomBytes(12); const cipher=createCipheriv("aes-256-gcm",key,iv);
  const ciphertext=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return JSON.stringify({v:1,iv:iv.toString("hex"),tag:cipher.getAuthTag().toString("hex"),data:ciphertext.toString("hex")});
}
function decrypt(key, value) {
  const item=JSON.parse(value); if(item?.v!==1) throw new Error("NADI_WORKER_SECRET_FORMAT_INVALID");
  const decipher=createDecipheriv("aes-256-gcm",key,Buffer.from(item.iv,"hex"));
  decipher.setAuthTag(Buffer.from(item.tag,"hex"));
  return Buffer.concat([decipher.update(Buffer.from(item.data,"hex")),decipher.final()]).toString("utf8");
}
function wait(ms) { return new Promise(resolve=>setTimeout(resolve,ms)); }

/** SQLite-backed durable store for a single self-hosted gateway process. */
export function createSqliteNadiStore(path, masterKey) {
  if (typeof path!=="string" || !path.trim()) throw new TypeError("A SQLite database path is required.");
  const key=keyFrom(masterKey);
  const db=new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  db.exec([
    "CREATE TABLE IF NOT EXISTS workers (worker_id TEXT PRIMARY KEY, secret_enc TEXT NOT NULL, models_json TEXT NOT NULL, created_at INTEGER NOT NULL, revoked_at INTEGER)",
    "CREATE TABLE IF NOT EXISTS nonces (worker_id TEXT NOT NULL, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(worker_id,nonce), FOREIGN KEY(worker_id) REFERENCES workers(worker_id) ON DELETE CASCADE)",
    "CREATE TABLE IF NOT EXISTS challenges (challenge_id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, model_id TEXT NOT NULL, model_revision TEXT NOT NULL, challenge_index INTEGER NOT NULL, payload_json TEXT NOT NULL, signature TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','claimed','completed')), expires_at INTEGER NOT NULL, result_json TEXT, result_signature TEXT, claimed_at INTEGER, completed_at INTEGER, FOREIGN KEY(worker_id) REFERENCES workers(worker_id) ON DELETE CASCADE)",
    "CREATE INDEX IF NOT EXISTS challenges_worker_state ON challenges(worker_id,state,expires_at)",
    "CREATE INDEX IF NOT EXISTS nonces_expiry ON nonces(expires_at)"
  ].join(";"));
  const statements={
    getWorker:db.prepare("SELECT worker_id,secret_enc,models_json,revoked_at FROM workers WHERE worker_id=?"),
    createWorker:db.prepare("INSERT INTO workers(worker_id,secret_enc,models_json,created_at) VALUES(?,?,?,?)"),
    revokeWorker:db.prepare("UPDATE workers SET revoked_at=? WHERE worker_id=? AND revoked_at IS NULL"),
    consumeNonce:db.prepare("INSERT INTO nonces(worker_id,nonce,expires_at) VALUES(?,?,?) ON CONFLICT(worker_id,nonce) DO NOTHING"),
    createChallenge:db.prepare("INSERT INTO challenges(challenge_id,worker_id,model_id,model_revision,challenge_index,payload_json,signature,state,expires_at) VALUES(?,?,?,?,?,?,?,'pending',?)"),
    selectPending:db.prepare("SELECT payload_json,signature,challenge_id FROM challenges WHERE worker_id=? AND state='pending' AND expires_at>? ORDER BY rowid LIMIT 1"),
    claim:db.prepare("UPDATE challenges SET state='claimed',claimed_at=? WHERE challenge_id=? AND state='pending' AND expires_at>?"),
    selectChallenge:db.prepare("SELECT * FROM challenges WHERE challenge_id=?"),
    complete:db.prepare("UPDATE challenges SET state='completed',result_json=?,result_signature=?,completed_at=? WHERE challenge_id=? AND state='claimed' AND expires_at>?"),
    cleanup:db.prepare("DELETE FROM nonces WHERE expires_at<=?")
  };
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try { const result=fn(); db.exec("COMMIT"); return result; }
    catch(error) { db.exec("ROLLBACK"); throw error; }
  }
  return Object.freeze({
    kind:"sqlite-single-process",
    async getWorker(workerId) {
      const row=statements.getWorker.get(workerId);
      if(!row)return null;
      return {workerId:row.worker_id,secret:decrypt(key,row.secret_enc),models:JSON.parse(row.models_json),revoked:row.revoked_at!==null};
    },
    async createWorker(input) {
      try { statements.createWorker.run(input.workerId,encrypt(key,input.secret),JSON.stringify(input.models),input.createdAt); }
      catch(error) { if(String(error?.message).includes("UNIQUE")) error.code="WORKER_ALREADY_EXISTS"; throw error; }
    },
    async revokeWorker(workerId,at) { return statements.revokeWorker.run(at,workerId).changes===1; },
    async consumeNonce(workerId,nonce,expiresAt,nowMs) {
      if(!Number.isSafeInteger(expiresAt)||expiresAt<=nowMs||expiresAt>nowMs+120_000)return false;
      statements.cleanup.run(nowMs);
      return statements.consumeNonce.run(workerId,nonce,expiresAt).changes===1;
    },
    async createChallenge({payload,signature,expiresAt}) {
      statements.createChallenge.run(payload.challengeId,payload.workerId,payload.modelId,payload.modelRevision,payload.challengeIndex,JSON.stringify(payload),signature,expiresAt);
    },
    async claimChallenge(workerId,nowMs) {
      return transaction(()=>{
        const row=statements.selectPending.get(workerId,nowMs);
        if(!row)return null;
        const changed=statements.claim.run(nowMs,row.challenge_id,nowMs).changes;
        return changed===1?{payload:JSON.parse(row.payload_json),signature:row.signature}:null;
      });
    },
    async isCompletedResult(payload,signature) {
      const row=statements.selectChallenge.get(payload.challengeId);
      return Boolean(row && row.state==="completed" && row.result_json===JSON.stringify(payload) && row.result_signature===signature);
    },
    async completeChallenge(payload,signature,nowMs) {
      return transaction(()=>{
        const row=statements.selectChallenge.get(payload.challengeId);
        if(row && row.state==="completed" && row.result_json===JSON.stringify(payload) && row.result_signature===signature)return {accepted:true};
        if(!row||row.worker_id!==payload.workerId||row.state!=="claimed"||row.expires_at<=nowMs||row.model_id!==payload.modelId||row.model_revision!==payload.modelRevision||row.challenge_index!==payload.challengeIndex)return {accepted:false,reason:"NADI_WORKER_RESULT_CHALLENGE_MISMATCH"};
        const result=JSON.stringify(payload);
        if(statements.complete.run(result,signature,nowMs,payload.challengeId,nowMs).changes!==1)return {accepted:false,reason:"NADI_WORKER_RESULT_CHALLENGE_MISMATCH"};
        return {accepted:true};
      });
    },
    async waitForChallenge(challengeId,timeoutMs) {
      const deadline=Date.now()+timeoutMs;
      while(Date.now()<deadline) {
        const row=statements.selectChallenge.get(challengeId);
        if(!row)return null;
        if(row.state==="completed")return {payload:JSON.parse(row.result_json),signature:row.result_signature};
        if(row.expires_at<=Date.now())return null;
        await wait(20);
      }
      return null;
    },
    close() { db.close(); }
  });
}
