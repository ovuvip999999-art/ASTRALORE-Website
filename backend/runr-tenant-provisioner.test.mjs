import test from "node:test";
import assert from "node:assert/strict";
import { ensureAstraRunrTenant, isAstraRunrProvisioningConfigured, createAstraRunrTenantSlug } from "./runr-tenant-provisioner.mjs";
const userId = "11111111-1111-4111-8111-111111111111";
const env = { SUPABASE_URL: "https://dev.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "supabase-service-role-key-long-enough-for-tests",
  ASTRA_RUNR_API_URL: "https://runr.example.com", ASTRA_RUNR_API_KEY: "runr-platform-api-key-long-enough-for-tests",
  ASTRA_RUNR_REGION_ID: "region-dev", ASTRA_RUNR_REGION_CPU_QUOTA_M: "500", ASTRA_RUNR_REGION_MEMORY_QUOTA_MB: "512",
  ASTRA_RUNR_MAX_SANDBOX_SECONDS_MONTH: "3600" };
const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
function fakeFetch({ mapping = null, tenantExists = false, failQuota = false, regionPending = false } = {}) {
  const calls = []; let row = mapping;
  let tenant = tenantExists ? { id: "runr-tenant-123", slug: createAstraRunrTenantSlug(userId) } : null;
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url)); calls.push({ url: String(url), init });
    if (parsed.hostname === "dev.supabase.co") {
      if (parsed.pathname.endsWith("/astra_runr_tenant_map") && init.method === "POST") {
        if (row) return response({ message: "duplicate key" }, 409);
        row = { user_id: userId, runr_tenant_id: "pending_11111111111141118111111111111111", status: "provisioning",
          tenant_slug: createAstraRunrTenantSlug(userId), provisioning_token: JSON.parse(init.body).provisioning_token,
          provisioning_lease_until: JSON.parse(init.body).provisioning_lease_until };
        return response([row], 201);
      }
      if (parsed.pathname.endsWith("/astra_runr_tenant_map") && init.method === "PATCH") {
        const patch = JSON.parse(init.body); row = { ...row, ...patch }; return response([row]);
      }
      if (parsed.pathname.endsWith("/astra_runr_tenant_map")) return response(row ? [row] : []);
      throw new Error("Unexpected Supabase call " + parsed.pathname);
    }
    assert.equal(init.headers.Authorization, "Bearer " + env.ASTRA_RUNR_API_KEY);
    assert.equal(init.headers["X-Tenant-ID"], undefined, "platform provisioning must run in central context");
    if (parsed.pathname === "/api/tenants" && init.method === "GET") return response(tenant ? [tenant] : []);
    if (parsed.pathname === "/api/tenants" && init.method === "POST") {
      tenant = { id: "runr-tenant-123", slug: JSON.parse(init.body).slug }; return response({ tenant }, 201);
    }
    if (parsed.pathname === "/api/tenants/runr-tenant-123/regions" && init.method === "GET") return response([]);
    if (parsed.pathname === "/api/tenants/runr-tenant-123/regions" && init.method === "POST") {
      const body = JSON.parse(init.body); assert.equal(body.region_id, "region-dev"); assert.equal(body.cpu_quota_m, 500);
      assert.equal(body.memory_quota_mb, 512); return response({ region_id: "region-dev", share_status: regionPending ? "pending" : "active" }, 201);
    }
    if (parsed.pathname === "/api/sandbox-quotas/runr-tenant-123" && init.method === "PUT") {
      if (failQuota) return response({ error: "quota unavailable" }, 503);
      const body = JSON.parse(init.body); assert.equal(body.max_sandbox_seconds_month, 3600); assert.equal(body.max_concurrent, 1);
      assert.equal(body.max_pool_size, 0); assert.deepEqual(body.allowed_classes, ["kata", "gvisor"]); return response(body);
    }
    throw new Error("Unexpected RunR call " + parsed.pathname + " " + init.method);
  };
  return { fetchImpl, calls, get row() { return row; } };
}
test("creates a per-account tenant, assigns its region and applies finite sandbox quotas", async () => {
  const mock = fakeFetch(), result = await ensureAstraRunrTenant(env, userId, mock.fetchImpl);
  assert.deepEqual(result, { tenantId: "runr-tenant-123", status: "active", created: true });
  assert.equal(mock.row.status, "active"); assert.equal(mock.row.runr_tenant_id, "runr-tenant-123");
  assert.equal(mock.row.provisioning_token, null);
  assert.ok(mock.calls.some(c => c.url.endsWith("/api/tenants") && c.init.method === "POST"));
  assert.ok(mock.calls.some(c => c.url.endsWith("/api/sandbox-quotas/runr-tenant-123") && c.init.method === "PUT"));
});
test("recovers an existing remote tenant after an interrupted attempt", async () => {
  const mock = fakeFetch({ tenantExists: true }), result = await ensureAstraRunrTenant(env, userId, mock.fetchImpl);
  assert.equal(result.tenantId, "runr-tenant-123");
  assert.equal(mock.calls.some(c => c.url.endsWith("/api/tenants") && c.init.method === "POST"), false);
});
test("retries an expired mapping lease without creating a duplicate tenant", async () => {
  const mock = fakeFetch({ tenantExists: true, mapping: { user_id: userId, runr_tenant_id: "pending_11111111111141118111111111111111",
    status: "provisioning", tenant_slug: createAstraRunrTenantSlug(userId), provisioning_token: "old-token",
    provisioning_lease_until: "2000-01-01T00:00:00.000Z" } });
  const result = await ensureAstraRunrTenant(env, userId, mock.fetchImpl);
  assert.equal(result.tenantId, "runr-tenant-123"); assert.equal(mock.row.status, "active");
  assert.equal(mock.calls.some(c => c.url.endsWith("/api/tenants") && c.init.method === "POST"), false);
});
test("does not provision while another request owns a live lease", async () => {
  const mock = fakeFetch({ mapping: { user_id: userId, runr_tenant_id: "pending_11111111111141118111111111111111",
    status: "provisioning", tenant_slug: createAstraRunrTenantSlug(userId), provisioning_token: "other-token",
    provisioning_lease_until: new Date(Date.now() + 60000).toISOString() } });
  await assert.rejects(ensureAstraRunrTenant(env, userId, mock.fetchImpl), e => e.code === "RUNR_TENANT_PROVISIONING_IN_PROGRESS");
  assert.equal(mock.calls.some(c => c.url.includes("runr.example.com")), false);
});
test("keeps the mapping inactive and releases its lease when quota setup fails", async () => {
  const mock = fakeFetch({ failQuota: true });
  await assert.rejects(ensureAstraRunrTenant(env, userId, mock.fetchImpl), e => e.code === "RUNR_UNAVAILABLE");
  assert.equal(mock.row.status, "provisioning"); assert.equal(Date.parse(mock.row.provisioning_lease_until), 0);
  assert.equal(mock.row.last_error_code, "RUNR_UNAVAILABLE");
});
test("reuses an existing active mapping without calling RunR", async () => {
  const mock = fakeFetch({ mapping: { user_id: userId, runr_tenant_id: "runr-tenant-123", status: "active",
    tenant_slug: createAstraRunrTenantSlug(userId) } });
  const result = await ensureAstraRunrTenant(env, userId, mock.fetchImpl);
  assert.deepEqual(result, { tenantId: "runr-tenant-123", status: "active", created: false });
  assert.equal(mock.calls.some(c => c.url.includes("runr.example.com")), false);
});
test("fails closed for missing region and unbounded quota configuration", () => {
  assert.equal(isAstraRunrProvisioningConfigured(env), true);
  assert.equal(isAstraRunrProvisioningConfigured({ ...env, ASTRA_RUNR_REGION_ID: "" }), false);
  assert.equal(isAstraRunrProvisioningConfigured({ ...env, ASTRA_RUNR_MAX_SANDBOX_SECONDS_MONTH: "0" }), false);
  assert.equal(isAstraRunrProvisioningConfigured({ ...env, ASTRA_RUNR_SANDBOX_MAX_CPU_M: "900" }), false);
  assert.equal(isAstraRunrProvisioningConfigured({ ...env, ASTRA_RUNR_REGION_CPU_QUOTA_M: "0", ASTRA_RUNR_REGION_MEMORY_QUOTA_MB: "0" }), true);
});
test("generates deterministic account-scoped tenant slugs", () => {
  assert.equal(createAstraRunrTenantSlug(userId), "astra-u-11111111111141118111111111111111");
  assert.notEqual(createAstraRunrTenantSlug(userId), createAstraRunrTenantSlug("22222222-2222-4222-8222-222222222222"));
});

test("does not activate a tenant when the region assignment awaits billing acceptance", async () => {
  const mock = fakeFetch({ regionPending: true });
  await assert.rejects(ensureAstraRunrTenant(env, userId, mock.fetchImpl), error => error.code === "RUNR_REGION_ASSIGNMENT_PENDING");
  assert.equal(mock.row.status, "provisioning");
  assert.equal(mock.row.last_error_code, "RUNR_REGION_ASSIGNMENT_PENDING");
});
