const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TENANT_ID = /^[A-Za-z0-9_-]{1,100}$/;
const LEASE_MS = 90_000;
function fail(message, code, retryable = false, status = 503) { return Object.assign(new Error(message), { code, retryable, status }); }
function boundedInt(value, fallback, min, max) {
  const parsed = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error("RunR provisioning quota configuration is invalid.");
  return parsed;
}
function config(env) {
  const base = String(env?.ASTRA_RUNR_API_URL || "").replace(/\/+$/, "");
  const key = env?.ASTRA_RUNR_API_KEY, regionId = String(env?.ASTRA_RUNR_REGION_ID || "").trim();
  if (!/^https:\/\//i.test(base) || typeof key !== "string" || key.length < 32 || !regionId || regionId.length > 128 || /[\r\n]/.test(regionId))
    throw fail("Automatic RunR provisioning is not configured.", "RUNR_PROVISIONING_NOT_CONFIGURED");
  const regionCpu = boundedInt(env.ASTRA_RUNR_REGION_CPU_QUOTA_M, 0, 0, 4000);
  const regionMemory = boundedInt(env.ASTRA_RUNR_REGION_MEMORY_QUOTA_MB, 0, 0, 8192);
  const sandboxSeconds = boundedInt(env.ASTRA_RUNR_MAX_SANDBOX_SECONDS_MONTH, 3600, 1, 31_536_000);
  const maxConcurrent = boundedInt(env.ASTRA_RUNR_MAX_CONCURRENT, 1, 1, 20);
  const sandboxCpu = boundedInt(env.ASTRA_RUNR_SANDBOX_MAX_CPU_M, 500, 1, 4000);
  const sandboxMemory = boundedInt(env.ASTRA_RUNR_SANDBOX_MAX_MEMORY_MB, 512, 1, 8192);
  if ((regionCpu > 0 && sandboxCpu > regionCpu) || (regionMemory > 0 && sandboxMemory > regionMemory)) throw new Error("RunR sandbox quotas cannot exceed a nonzero tenant region quota.");
  return { apiUrl: base.endsWith("/api") ? base : base + "/api", apiKey: key, regionId, regionCpu, regionMemory,
    sandboxQuota: { max_concurrent: maxConcurrent, max_cpu_m: sandboxCpu, max_memory_mb: sandboxMemory,
      max_sandbox_seconds_month: sandboxSeconds, max_pool_size: 0, allowed_classes: ["kata", "gvisor"] } };
}
function headers(key, extra = {}) { return { Authorization: "Bearer " + key, Accept: "application/json", "Content-Type": "application/json", ...extra }; }
async function readResponse(response, label) {
  const raw = await response.text(); let data = null;
  if (raw) { try { data = JSON.parse(raw); } catch { throw fail("RunR returned an invalid " + label + " response.", "RUNR_INVALID_RESPONSE", response.status >= 500); } }
  if (!response.ok) {
    const retryable = response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
    throw fail("RunR " + label + " request failed (HTTP " + response.status + ").",
      response.status === 429 ? "RUNR_RATE_LIMITED" : response.status >= 500 ? "RUNR_UNAVAILABLE" : "RUNR_REQUEST_REJECTED", retryable, response.status);
  }
  return data?.data ?? data;
}
function mapRow(value) { return Array.isArray(value) ? value[0] || null : value || null; }
function tenantFrom(value) {
  const root = value?.tenant ?? value?.data?.tenant ?? value?.data ?? value;
  const id = root?.id ?? root?.tenant_id;
  if (typeof id !== "string" || !TENANT_ID.test(id)) throw fail("RunR did not return a valid tenant ID.", "RUNR_TENANT_RESPONSE_INVALID");
  return { id, slug: root.slug };
}
function tenantList(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.tenants)) return value.tenants;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.tenants)) return value.data.tenants;
  throw fail("RunR tenant lookup returned an unsupported response.", "RUNR_TENANT_LOOKUP_INVALID", true);
}
function compact(userId) { return userId.replace(/-/g, "").toLowerCase(); }
export function createAstraRunrTenantSlug(userId) { return "astra-u-" + compact(userId); }
function mapUrl(base, userId) {
  return base + "/rest/v1/astra_runr_tenant_map?" + new URLSearchParams({
    select: "user_id,runr_tenant_id,status,tenant_slug,provisioning_token,provisioning_lease_until",
    user_id: "eq." + userId, limit: "1"
  });
}
function supabaseConfig(env) {
  const base = String(env?.SUPABASE_URL || "").replace(/\/+$/, ""), key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\//i.test(base) || typeof key !== "string" || key.length < 32) throw fail("ASTRA tenant mapping storage is not configured.", "RUNR_MAPPING_NOT_CONFIGURED");
  return { base, key };
}
async function loadMapping(env, userId, fetchImpl) {
  const { base, key } = supabaseConfig(env);
  const response = await fetchImpl(mapUrl(base, userId), { headers: headers(key) });
  if (!response.ok) throw fail("ASTRA tenant mapping lookup failed.", "RUNR_MAPPING_STORAGE_FAILED", response.status >= 500 || response.status === 429);
  const raw = await response.text(); return mapRow(raw ? JSON.parse(raw) : []);
}
async function runrRequest(cfg, path, method, body, fetchImpl) {
  const response = await fetchImpl(cfg.apiUrl + path, { method, redirect: "error", headers: headers(cfg.apiKey),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return readResponse(response, "tenant provisioning");
}
async function findTenant(cfg, slug, fetchImpl) {
  const listed = await runrRequest(cfg, "/tenants", "GET", undefined, fetchImpl);
  const found = tenantList(listed).find(item => item?.slug === slug);
  return found ? tenantFrom(found) : null;
}
async function ensureRemoteTenant(cfg, slug, userId, fetchImpl) {
  const existing = await findTenant(cfg, slug, fetchImpl);
  if (existing) return existing;
  try {
    return tenantFrom(await runrRequest(cfg, "/tenants", "POST", { name: "ASTRA Account " + userId.slice(0, 8), slug }, fetchImpl));
  } catch (error) {
    if (error?.status !== 409 && error?.status !== 422) throw error;
    const recovered = await findTenant(cfg, slug, fetchImpl);
    if (recovered) return recovered;
    throw fail("RunR tenant creation conflicted but the existing tenant could not be recovered.", "RUNR_TENANT_CREATE_CONFLICT", true);
  }
}
async function ensureRegionAndQuota(cfg, tenantId, fetchImpl) {
  const path = "/tenants/" + encodeURIComponent(tenantId) + "/regions";
  const current = await runrRequest(cfg, path, "GET", undefined, fetchImpl);
  const rows = Array.isArray(current) ? current : Array.isArray(current?.regions) ? current.regions : [];
  let assignment = rows.find(row => String(row?.region_id ?? row?.id ?? row?.region?.id) === cfg.regionId);
  if (!assignment) {
    try {
      assignment = await runrRequest(cfg, path, "POST", { region_id: cfg.regionId, cpu_quota_m: cfg.regionCpu, memory_quota_mb: cfg.regionMemory }, fetchImpl);
    } catch (error) {
      if (error?.status !== 409 && error?.status !== 422) throw error;
      const verify = await runrRequest(cfg, path, "GET", undefined, fetchImpl);
      const verified = Array.isArray(verify) ? verify : Array.isArray(verify?.regions) ? verify.regions : [];
      assignment = verified.find(row => String(row?.region_id ?? row?.id ?? row?.region?.id) === cfg.regionId);
      if (!assignment) throw error;
    }
  }
  const verifiedResponse = await runrRequest(cfg, path, "GET", undefined, fetchImpl);
  const verifiedRows = Array.isArray(verifiedResponse) ? verifiedResponse : Array.isArray(verifiedResponse?.regions) ? verifiedResponse.regions : [];
  const verifiedAssignment = verifiedRows.find(row => String(row?.region_id ?? row?.id ?? row?.region?.id) === cfg.regionId) || assignment;
  const shareStatus = verifiedAssignment?.share_status ?? verifiedAssignment?.status;
  if (shareStatus === "pending") throw fail("The RunR region assignment requires tenant acceptance before execution can be enabled.", "RUNR_REGION_ASSIGNMENT_PENDING");
  if (shareStatus && !["active", "ready"].includes(shareStatus)) throw fail("The RunR region assignment is not active.", "RUNR_REGION_ASSIGNMENT_INACTIVE");
  await runrRequest(cfg, "/sandbox-quotas/" + encodeURIComponent(tenantId), "PUT", cfg.sandboxQuota, fetchImpl);
}
async function reserveOrClaim(env, userId, fetchImpl) {
  const { base, key } = supabaseConfig(env), token = crypto.randomUUID(), now = Date.now();
  const leaseUntil = new Date(now + LEASE_MS).toISOString(), slug = createAstraRunrTenantSlug(userId);
  const pendingId = "pending_" + compact(userId);
  const response = await fetchImpl(base + "/rest/v1/astra_runr_tenant_map", {
    method: "POST", headers: headers(key, { Prefer: "return=representation" }),
    body: JSON.stringify({ user_id: userId, runr_tenant_id: pendingId, status: "provisioning", tenant_slug: slug,
      provisioning_token: token, provisioning_lease_until: leaseUntil, updated_at: new Date(now).toISOString() })
  });
  if (response.ok) return { token, slug };
  if (response.status !== 409) throw fail("Could not reserve the ASTRA tenant mapping.", "RUNR_MAPPING_RESERVATION_FAILED", response.status >= 500);
  const row = await loadMapping(env, userId, fetchImpl);
  if (!row) throw fail("ASTRA tenant reservation could not be read back.", "RUNR_MAPPING_RESERVATION_FAILED", true);
  if (row.status === "active" && typeof row.runr_tenant_id === "string" && TENANT_ID.test(row.runr_tenant_id))
    return { activeTenantId: row.runr_tenant_id };
  if (row.status !== "provisioning" || row.tenant_slug !== slug) throw fail("ASTRA tenant mapping is disabled or inconsistent.", "RUNR_MAPPING_NOT_PROVISIONABLE");
  const expires = Date.parse(row.provisioning_lease_until || "");
  if (Number.isFinite(expires) && expires > now)
    throw fail("Your isolated execution environment is being prepared. Retry shortly.", "RUNR_TENANT_PROVISIONING_IN_PROGRESS", true);
  const patchUrl = base + "/rest/v1/astra_runr_tenant_map?" + new URLSearchParams({
    user_id: "eq." + userId, status: "eq.provisioning", provisioning_lease_until: "lt." + new Date(now).toISOString()
  });
  const claimedResponse = await fetchImpl(patchUrl, { method: "PATCH", headers: headers(key, { Prefer: "return=representation" }),
    body: JSON.stringify({ provisioning_token: token, provisioning_lease_until: leaseUntil, updated_at: new Date(now).toISOString() }) });
  if (!claimedResponse.ok) throw fail("Could not claim the ASTRA tenant provisioning lease.", "RUNR_MAPPING_LEASE_FAILED", claimedResponse.status >= 500);
  const claimed = await claimedResponse.json();
  if (!Array.isArray(claimed) || !claimed.length)
    throw fail("Your isolated execution environment is being prepared. Retry shortly.", "RUNR_TENANT_PROVISIONING_IN_PROGRESS", true);
  return { token, slug };
}
async function patchMapping(env, userId, token, patch, fetchImpl) {
  const { base, key } = supabaseConfig(env);
  const url = base + "/rest/v1/astra_runr_tenant_map?" + new URLSearchParams({
    user_id: "eq." + userId, status: "eq.provisioning", provisioning_token: "eq." + token
  });
  const response = await fetchImpl(url, { method: "PATCH", headers: headers(key, { Prefer: "return=representation" }), body: JSON.stringify(patch) });
  if (!response.ok) throw fail("ASTRA tenant mapping update failed.", "RUNR_MAPPING_UPDATE_FAILED", response.status >= 500);
  return response.status === 204 ? [] : await response.json();
}
async function releaseLease(env, userId, token, code, fetchImpl) {
  try { await patchMapping(env, userId, token, { provisioning_lease_until: new Date(0).toISOString(),
    last_error_code: String(code || "RUNR_PROVISIONING_FAILED").slice(0, 64), updated_at: new Date().toISOString() }, fetchImpl); } catch {}
}
export async function ensureAstraRunrTenant(env, userId, fetchImpl = fetch) {
  if (!UUID.test(userId || "")) throw new TypeError("A valid signed-in ASTRA account is required.");
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
  const cfg = config(env), claim = await reserveOrClaim(env, userId, fetchImpl);
  if (claim.activeTenantId) return { tenantId: claim.activeTenantId, status: "active", created: false };
  try {
    const tenant = await ensureRemoteTenant(cfg, claim.slug, userId, fetchImpl);
    await ensureRegionAndQuota(cfg, tenant.id, fetchImpl);
    const rows = await patchMapping(env, userId, claim.token, { runr_tenant_id: tenant.id, status: "active",
      provisioning_token: null, provisioning_lease_until: null, last_error_code: null, updated_at: new Date().toISOString() }, fetchImpl);
    if (!Array.isArray(rows) || !rows.length) {
      const current = await loadMapping(env, userId, fetchImpl);
      if (current?.status !== "active" || current.runr_tenant_id !== tenant.id)
        throw fail("The ASTRA tenant provisioning lease expired before activation.", "RUNR_MAPPING_LEASE_LOST", true);
    }
    return { tenantId: tenant.id, status: "active", created: true };
  } catch (error) {
    await releaseLease(env, userId, claim.token, error?.code || "RUNR_PROVISIONING_FAILED", fetchImpl);
    throw error;
  }
}
export function isAstraRunrProvisioningConfigured(env) { try { config(env); return true; } catch { return false; } }
