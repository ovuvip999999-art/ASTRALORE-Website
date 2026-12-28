export const NOVA_PROVIDER_CAPACITY_TABLE = "nova_provider_capacity";

export function nextNovaProviderResetAt(now = Date.now()) {
  const date = new Date(Number(now) || Date.now());
  date.setUTCHours(24, 0, 0, 0);
  return date.getTime();
}

function capacityDatabase(env) {
  const db = env?.NOVA_DB;
  return db && typeof db.prepare === "function" ? db : null;
}

async function ensureCapacityTable(db) {
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS " + NOVA_PROVIDER_CAPACITY_TABLE +
    " (id INTEGER PRIMARY KEY CHECK (id = 1), reset_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL)"
  ).run();
}

export async function getNovaProviderCapacityStatus(env, now = Date.now()) {
  const db = capacityDatabase(env);
  if (!db) return { available: true, supported: false, resetAt: null, remainingMs: 0, estimated: true };
  await ensureCapacityTable(db);
  const row = await db.prepare(
    "SELECT reset_at_ms FROM " + NOVA_PROVIDER_CAPACITY_TABLE + " WHERE id = 1"
  ).first();
  const resetAt = Number(row?.reset_at_ms || 0);
  if (!resetAt || resetAt <= now) {
    if (resetAt) {
      await db.prepare("DELETE FROM " + NOVA_PROVIDER_CAPACITY_TABLE + " WHERE id = 1").run();
    }
    return { available: true, supported: true, resetAt: null, remainingMs: 0, estimated: true };
  }
  return {
    available: false,
    supported: true,
    resetAt,
    remainingMs: resetAt - now,
    estimated: true,
    provider: "cloudflare-workers-ai"
  };
}

export async function recordNovaProviderCapacityExhaustion(env, error, now = Date.now()) {
  if (String(error?.code || "") !== "NOVA_WORKERS_AI_DAILY_CAPACITY") {
    return getNovaProviderCapacityStatus(env, now);
  }
  const db = capacityDatabase(env);
  if (!db) {
    const resetAt = nextNovaProviderResetAt(now);
    return { available: false, supported: false, resetAt, remainingMs: resetAt - now, estimated: true };
  }
  await ensureCapacityTable(db);
  const resetAt = nextNovaProviderResetAt(now);
  await db.prepare(
    "INSERT INTO " + NOVA_PROVIDER_CAPACITY_TABLE + " (id, reset_at_ms, updated_at_ms) VALUES (1, ?, ?) " +
    "ON CONFLICT(id) DO UPDATE SET reset_at_ms = excluded.reset_at_ms, updated_at_ms = excluded.updated_at_ms"
  ).bind(resetAt, now).run();
  return { available: false, supported: true, resetAt, remainingMs: resetAt - now, estimated: true, provider: "cloudflare-workers-ai" };
}
