/**
 * Server-only Supabase REST adapter for durable community consent receipts.
 * The service-role key is read only from backend environment configuration and
 * is never returned, logged, or included in an inference payload.
 */

function isLoopback(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function createRpcClient({ env, fetchImpl = globalThis.fetch }) {
  const rawUrl = String(env?.SUPABASE_URL || "").trim();
  const serviceKey = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!rawUrl || typeof serviceKey !== "string" || !serviceKey.trim() ||
      typeof fetchImpl !== "function") {
    throw new Error("COMMUNITY_CONSENT_STORAGE_NOT_CONFIGURED");
  }

  let base;
  try {
    const parsed = new URL(rawUrl);
    if ((parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback(parsed.hostname))) ||
        parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("invalid");
    }
    base = parsed.origin;
  } catch {
    throw new Error("COMMUNITY_CONSENT_STORAGE_URL_INVALID");
  }

  const headers = Object.freeze({
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey,
    "Content-Type": "application/json",
    Accept: "application/json"
  });

  return async function rpc(name, args) {
    const response = await fetchImpl(base + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      cache: "no-store"
    });
    if (!response.ok) {
      // Do not include the response body: database errors can contain details.
      throw new Error("COMMUNITY_CONSENT_RPC_FAILED:" + response.status);
    }
    return response.json();
  };
}

export function createSupabaseCommunityConsentStore(options = {}) {
  const rpc = createRpcClient(options);
  return Object.freeze({
    async insertReceipt(row) {
      const result = await rpc("astra_community_issue_consent", {
        p_user_id: row.userId,\n        p_purpose: row.purpose,
        p_session_id: row.sessionId,
        p_conversation_id: row.conversationId,
        p_destination_worker_id: row.destinationWorkerId,
        p_model_id: row.modelId,
        p_model_revision: row.modelRevision,
        p_payload_sha256: row.payloadDigest,
        p_context_sha256: row.contextDigest,
        p_binding_sha256: row.bindingDigest,
        p_consent_version: row.consentVersion,
        p_expires_at: row.expiresAt
      });
      if (typeof result !== "string" || !/^[0-9a-f-]{36}$/i.test(result)) {
        throw new Error("COMMUNITY_CONSENT_RPC_INVALID_RECEIPT");
      }
      return result;
    },

    async consumeReceipt(row) {
      const result = await rpc("astra_community_consume_consent", {
        p_receipt_id: row.receiptId,
        p_request_id: row.requestId,
        p_user_id: row.userId,
        p_session_id: row.sessionId,
        p_conversation_id: row.conversationId,
        p_destination_worker_id: row.destinationWorkerId,
        p_model_id: row.modelId,
        p_model_revision: row.modelRevision,
        p_payload_sha256: row.payloadDigest,
        p_context_sha256: row.contextDigest,
        p_binding_sha256: row.bindingDigest,
        p_consent_version: row.consentVersion
      });
      return result === true;
    },

    async revokeReceipt(row) {
      const result = await rpc("astra_community_revoke_consent", {
        p_receipt_id: row.receiptId,
        p_user_id: row.userId,
        p_session_id: row.sessionId
      });
      return result === true;
    }
  });
}
