import {
  issueCommunityConsentPreviewReceipt,
  revokeCommunityConsentReceipt
} from "./consent.mjs";
import { createSupabaseCommunityConsentStore } from "./consent-store.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MODEL_REVISION = /^sha256:[a-f0-9]{64}$/i;
const WORKER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const MAX_ISSUE_BODY_BYTES = 80_000;
const MAX_REVOKE_BODY_BYTES = 4_000;

function json(body, status = 200) {
  return {
    status,
    body,
    headers: {
      "Cache-Control": "no-store, private",
      "Pragma": "no-cache",
      "X-Content-Type-Options": "nosniff"
    }
  };
}

/**
 * Decode only after the caller has verified this bearer token with Supabase
 * Auth /auth/v1/user. The sub claim is cross-checked with that verified user.
 */
export function getVerifiedSupabaseSessionId(authorization, verifiedUserId, {
  supabaseUrl,
  nowSeconds = Math.floor(Date.now() / 1000)
} = {}) {
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ") ||
      typeof verifiedUserId !== "string" || !UUID.test(verifiedUserId)) return null;
  const token = authorization.slice(7);
  if (token.length > 8192) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1] || !parts[2]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
    const payload = JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(padded), char => char.charCodeAt(0))
    ));
    if (payload.sub !== verifiedUserId || typeof payload.session_id !== "string" ||
        !UUID.test(payload.session_id) || payload.aud !== "authenticated" ||
        !Number.isSafeInteger(payload.exp) || payload.exp <= nowSeconds) return null;
    if (supabaseUrl) {
      const expectedIssuer = new URL(supabaseUrl).origin + "/auth/v1";
      if (payload.iss !== expectedIssuer) return null;
    }
    return payload.session_id;
  } catch {
    return null;
  }
}

function consentConfiguration(env) {
  const workerId = env?.NADI_COMMUNITY_WORKER_ID;
  const modelId = env?.NADI_COMMUNITY_MODEL_ID;
  const modelRevision = env?.NADI_COMMUNITY_MODEL_REVISION;
  const ready = env?.ASTRA_COMMUNITY_CONSENT_MIGRATION_READY === "true" &&
    typeof env?.SUPABASE_SERVICE_ROLE_KEY === "string" &&
    env.SUPABASE_SERVICE_ROLE_KEY.length >= 32 &&
    typeof env?.SUPABASE_URL === "string" &&
    /^https:\/\//i.test(env.SUPABASE_URL) &&
    typeof workerId === "string" && WORKER_ID.test(workerId) &&
    typeof modelId === "string" && modelId.length > 0 && modelId.length <= 160 &&
    typeof modelRevision === "string" && MODEL_REVISION.test(modelRevision);
  return {
    ready,
    workerId: ready ? workerId : null,
    modelId: ready ? modelId : null,
    modelRevision: ready ? modelRevision.toLowerCase() : null
  };
}

/** Read a bounded JSON body without buffering an unbounded request. */
async function readJson(request, maxBytes) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) {
    throw Object.assign(new Error("Content-Type must be application/json."), { status: 415 });
  }

  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > maxBytes) {
    throw Object.assign(new Error("Consent request is too large."), { status: 413 });
  }
  if (!request.body) {
    throw Object.assign(new Error("Invalid consent request."), { status: 400 });
  }

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw Object.assign(new Error("Consent request is too large."), { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON body must be an object.");
    }
    return parsed;
  } catch {
    throw Object.assign(new Error("Invalid consent request."), { status: 400 });
  }
}

/**
 * Consent API is authenticated by the Worker before this function is called.
 * No browser-supplied identity or destination is trusted. Community dispatch
 * deliberately remains disabled until a separate reviewed dispatcher exists.
 */
export async function handleCommunityConsentApiRequest({
  request, env, user, sessionId,
  storeFactory = createSupabaseCommunityConsentStore
}) {
  if (!user || typeof user.id !== "string" || !UUID.test(user.id) ||
      typeof sessionId !== "string" || !UUID.test(sessionId)) {
    return json({ error: "A verified active ASTRA session is required." }, 401);
  }

  const url = new URL(request.url);
  const config = consentConfiguration(env);

  if (url.pathname === "/community-consent/status") {
    if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
    return json({
      consentInfrastructureReady: config.ready,
      communityDispatchEnabled: false,
      consentUiEnabled: config.ready,
      available: false,
      message: "Community inference is not active yet. No prompt or conversation content will be sent to a community worker."
    });
  }

  if (url.pathname === "/community-consent/issue") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    if (!config.ready) {
      return json({
        error: "Consent storage is not configured. No receipt was created and no prompt was shared."
      }, 503);
    }

    let body;
    try { body = await readJson(request, MAX_ISSUE_BODY_BYTES); }
    catch (error) { return json({ error: error.message }, error.status || 400); }

    if (body.explicitConsent !== true) {
      return json({ error: "Explicit affirmative consent is required." }, 400);
    }

    try {
      const store = storeFactory({ env });
      const receipt = await issueCommunityConsentPreviewReceipt({
        explicitConsent: true,
        userId: user.id,
        sessionId,
        conversationId: body.conversationId,
        destinationWorkerId: config.workerId,
        modelId: config.modelId,
        modelRevision: config.modelRevision,
        messages: body.messages,
        selectedContext: body.selectedContext ?? [],
        generation: body.generation ?? {}
      }, { store });

      return json({
        receiptId: receipt.receiptId,
        purpose: "community-consent-preview",
        expiresAt: new Date(receipt.expiresAt).toISOString(),
        communityDispatchEnabled: false,
        message: "Preview-only consent receipt created. It is not permission to send this prompt to a community worker. No community worker received this prompt."
      }, 201);
    } catch (error) {
      if (error instanceof TypeError || error?.message === "EXPLICIT_COMMUNITY_CONSENT_REQUIRED") {
        return json({
          error: error?.message === "EXPLICIT_COMMUNITY_CONSENT_REQUIRED"
            ? "Explicit affirmative consent is required."
            : "The consent preview request is invalid."
        }, 400);
      }
      return json({
        error: "The consent preview could not be created. No prompt was shared."
      }, 503);
    }
  }

  if (url.pathname === "/community-consent/revoke") {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    if (!config.ready) return json({ error: "Consent storage is not configured." }, 503);

    let body;
    try { body = await readJson(request, MAX_REVOKE_BODY_BYTES); }
    catch (error) { return json({ error: error.message }, error.status || 400); }

    if (typeof body.receiptId !== "string" || !UUID.test(body.receiptId)) {
      return json({ error: "A valid consent receipt ID is required." }, 400);
    }

    try {
      const store = storeFactory({ env });
      const revoked = await revokeCommunityConsentReceipt({
        receiptId: body.receiptId,
        userId: user.id,
        sessionId
      }, { store });
      return json({
        revoked,
        message: revoked
          ? "The unused preview receipt was revoked."
          : "No active, unused preview receipt matched this account and session."
      });
    } catch {
      return json({ error: "The consent receipt could not be revoked. Retry or contact support." }, 503);
    }
  }

  return json({ error: "Not found." }, 404);
}
