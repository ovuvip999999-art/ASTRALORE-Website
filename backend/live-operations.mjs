const EVENT_TYPES = new Set([
  "agent_plan_started",
  "agent_plan_completed",
  "agent_plan_failed"
]);
const COMPONENT = /^[a-z][a-z0-9_-]{1,47}$/;
const MAX_DETAILS_BYTES = 2048;

function safeString(value, max = 120) {
  return typeof value === "string"
    ? value.replace(/[\\x00-\\x1f\\x7f]/g, " ").trim().slice(0, max)
    : "";
}

function normalizeDetails(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const output = {};
  if (typeof value.intent === "string") output.intent = safeString(value.intent, 40);
  if (typeof value.workflow === "string") output.workflow = safeString(value.workflow, 40);
  if (Array.isArray(value.actions)) {
    output.actions = value.actions.slice(0, 8).map(item => ({
      id: safeString(item?.id, 48),
      ok: item?.ok === true
    })).filter(item => item.id);
  }
  if (typeof value.failedAction === "string") output.failedAction = safeString(value.failedAction, 48);
  if (typeof value.diagnosticCode === "string" && /^[A-Z0-9_]{2,64}$/.test(value.diagnosticCode)) {
    output.diagnosticCode = value.diagnosticCode;
  }
  const encoded = JSON.stringify(output);
  return encoded.length <= MAX_DETAILS_BYTES ? output : {};
}

function serviceHeaders(key, extra = {}) {
  return {
    apikey: key,
    Authorization: "Bearer " + key,
    Accept: "application/json",
    ...extra
  };
}

function validateConfig({ supabaseUrl, serviceRoleKey, userId }) {
  const base = typeof supabaseUrl === "string" ? supabaseUrl.replace(/\\/+$/, "") : "";
  if (!/^https:\\/\\//i.test(base) || typeof serviceRoleKey !== "string" ||
      serviceRoleKey.length < 32 || typeof userId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    throw new Error("Live Operations storage is not configured.");
  }
  return base;
}

export async function recordAstraLiveOperation({
  supabaseUrl,
  serviceRoleKey,
  userId,
  eventType,
  component = "agent_runtime",
  status,
  durationMs = null,
  details = {},
  fetchImpl = fetch
}) {
  if (!EVENT_TYPES.has(eventType) || !COMPONENT.test(component) ||
      !["started", "succeeded", "failed"].includes(status) ||
      (durationMs !== null && (!Number.isInteger(durationMs) || durationMs < 0 || durationMs > 600000))) {
    throw new TypeError("Live Operations event is invalid.");
  }
  const base = validateConfig({ supabaseUrl, serviceRoleKey, userId });
  const response = await fetchImpl(base + "/rest/v1/astra_live_operations_events", {
    method: "POST",
    headers: serviceHeaders(serviceRoleKey, {
      "Content-Type": "application/json",
      Prefer: "return=minimal"
    }),
    body: JSON.stringify({
      user_id: userId,
      event_type: eventType,
      component,
      status,
      duration_ms: durationMs,
      details: normalizeDetails(details)
    })
  });
  if (!response.ok) throw new Error("Live Operations event could not be persisted.");
  return { recorded: true };
}

export async function listAstraLiveOperations({
  supabaseUrl,
  serviceRoleKey,
  userId,
  limit = 50,
  fetchImpl = fetch
}) {
  const base = validateConfig({ supabaseUrl, serviceRoleKey, userId });
  const count = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 50;
  const query = new URLSearchParams({
    select: "id,event_type,component,status,duration_ms,details,created_at",
    user_id: "eq." + userId,
    order: "created_at.desc",
    limit: String(count)
  });
  const response = await fetchImpl(base + "/rest/v1/astra_live_operations_events?" + query, {
    method: "GET",
    headers: serviceHeaders(serviceRoleKey)
  });
  if (!response.ok) throw new Error("Live Operations events are temporarily unavailable.");
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("Live Operations returned an invalid event list.");
  return {
    events: rows.slice(0, count).map(row => ({
      id: safeString(row?.id, 80),
      eventType: EVENT_TYPES.has(row?.event_type) ? row.event_type : "agent_plan_failed",
      component: COMPONENT.test(row?.component || "") ? row.component : "agent_runtime",
      status: ["started", "succeeded", "failed"].includes(row?.status) ? row.status : "failed",
      durationMs: Number.isInteger(row?.duration_ms) ? row.duration_ms : null,
      details: normalizeDetails(row?.details),
      createdAt: safeString(row?.created_at, 40)
    }))
  };
}
