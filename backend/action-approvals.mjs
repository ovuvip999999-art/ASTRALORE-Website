const MAX_ACTION_BYTES = 8000;
const MAX_SUMMARY = 500;
const DEFAULT_TTL_MS = 5 * 60 * 1000;

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function stableValue(value, depth = 0) {
  if (depth > 8) throw new TypeError("Approval input is too deeply nested.");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (value.length > 100) throw new TypeError("Approval input contains too many items.");
    return value.map(item => stableValue(item, depth + 1));
  }
  if (!isPlainObject(value)) throw new TypeError("Approval input must contain only plain JSON data.");
  const output = Object.create(null);
  const keys = Object.keys(value).sort();
  if (keys.length > 100) throw new TypeError("Approval input contains too many fields.");
  for (const key of keys) {
    if (["__proto__", "prototype", "constructor"].includes(key)) {
      throw new TypeError("Approval input contains an unsafe key.");
    }
    output[key] = stableValue(value[key], depth + 1);
  }
  return output;
}

export function canonicalActionJson(toolId, input) {
  if (typeof toolId !== "string" || !/^[a-z][a-z0-9_]{1,47}$/.test(toolId) || !isPlainObject(input)) {
    throw new TypeError("Approval tool id is invalid.");
  }
  const serialized = JSON.stringify({ toolId, input: stableValue(input) });
  if (serialized.length > MAX_ACTION_BYTES) throw new TypeError("Approval input is too large.");
  return serialized;
}

export async function actionFingerprint(toolId, input) {
  const bytes = new TextEncoder().encode(canonicalActionJson(toolId, input));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function createApprovalDraft({ userId, tool, input, now = Date.now(), ttlMs = DEFAULT_TTL_MS }) {
  if (typeof userId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId) ||
      !tool || tool.sideEffect !== true || typeof tool.id !== "string" ||
      typeof tool.name !== "string" || typeof tool.approvalSummary !== "function") {
    return { ok: false, error: "This action cannot request approval." };
  }
  if (!Number.isFinite(now) || !Number.isFinite(ttlMs) || ttlMs < 30000 || ttlMs > DEFAULT_TTL_MS) {
    return { ok: false, error: "Approval expiry is invalid." };
  }
  let summary;
  try {
    summary = tool.approvalSummary(input);
  } catch {
    return { ok: false, error: "A safe action summary could not be prepared." };
  }
  if (typeof summary !== "string" || !summary.trim() || summary.length > MAX_SUMMARY) {
    return { ok: false, error: "A safe action summary could not be prepared." };
  }
  return {
    ok: true,
    draft: {
      user_id: userId,
      tool_id: tool.id,
      action_input: input,
      summary: summary.trim(),
      status: "pending",
      action_hash_pending: true,
      expires_at: new Date(now + ttlMs).toISOString()
    }
  };
}

export async function sealApprovalDraft(draft) {
  if (!draft || draft.status !== "pending" || draft.action_hash_pending !== true) {
    throw new TypeError("Approval draft is invalid.");
  }
  const { action_hash_pending, ...record } = draft;
  return { ...record, action_hash: await actionFingerprint(record.tool_id, record.action_input) };
}

export async function verifyClaimedApproval(row, { userId, tool, now = Date.now() } = {}) {
  if (!row || row.status !== "consumed" || row.user_id !== userId ||
      !tool || tool.id !== row.tool_id || tool.sideEffect !== true ||
      typeof row.action_hash !== "string" || !/^[a-f0-9]{64}$/.test(row.action_hash) ||
      !Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= now) {
    return { ok: false, error: "Approval is invalid, expired, or no longer available." };
  }
  let fingerprint;
  try {
    fingerprint = await actionFingerprint(row.tool_id, row.action_input);
  } catch {
    return { ok: false, error: "Approved action data is invalid." };
  }
  if (fingerprint !== row.action_hash) return { ok: false, error: "Approved action details have changed." };
  return {
    ok: true,
    approval: Object.freeze({ toolId: row.tool_id, actionHash: row.action_hash, consumed: true }),
    input: row.action_input
  };
}

export function toApprovalCard(row) {
  if (!row || typeof row.id !== "string" || typeof row.tool_id !== "string" ||
      typeof row.summary !== "string" || typeof row.expires_at !== "string") return null;
  return {
    id: row.id,
    toolId: row.tool_id,
    toolName: typeof row.tool_name === "string" ? row.tool_name : row.tool_id,
    summary: row.summary.slice(0, MAX_SUMMARY),
    expiresAt: row.expires_at
  };
}
