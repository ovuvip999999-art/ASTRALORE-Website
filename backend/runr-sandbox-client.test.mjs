import test from "node:test";
import assert from "node:assert/strict";
import { ASTRA_RUNR_SANDBOX_DEFAULTS, createRunrSandboxClient, isRunrExecutionConfigured, resolveAstraRunrTenantId } from "./runr-sandbox-client.mjs";
import { RUNNER_RUNTIME_LIMITS } from "./runner-runtime-contract.mjs";

const env = {
  ASTRA_RUNR_API_URL: "https://runr.example.com",
  ASTRA_RUNR_API_KEY: "runr-platform-token-that-is-long-enough-for-tests",
  SUPABASE_URL: "https://dev.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "supabase-service-role-key-long-enough-for-tests"
};
const tenantId = "tenant_abc123";
const sandboxId = "sandbox-12345678";
const response = (data, status = 200) => new Response(JSON.stringify({ data }), {
  status, headers: { "Content-Type": "application/json" }
});

test("RunR client scopes every request to a trusted tenant and uses the documented API prefix", async () => {
  const calls = [];
  const client = createRunrSandboxClient({ env, tenantId, fetchImpl: async (url, init) => {
    calls.push({ url, init });
    return response({ id: sandboxId, status: "running" }, 201);
  }});
  const created = await client.createSandbox();
  assert.equal(created.id, sandboxId);
  assert.equal(calls[0].url, "https://runr.example.com/api/sandboxes");
  assert.equal(calls[0].init.headers.Authorization, "Bearer " + env.ASTRA_RUNR_API_KEY);
  assert.equal(calls[0].init.headers["X-Tenant-ID"], tenantId);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.network, "none");
  assert.equal(body.read_only_root, true);
  assert.equal(body.sandbox_class, "auto");
  assert.equal(body.pids_limit, RUNNER_RUNTIME_LIMITS.processLimit);
  assert.equal(body.memory, RUNNER_RUNTIME_LIMITS.memoryMiB);
  assert.equal(body.cpu, "500m");
  assert.equal(ASTRA_RUNR_SANDBOX_DEFAULTS.memory, RUNNER_RUNTIME_LIMITS.memoryMiB);
});

test("RunR client permits bounded execution and file operations only in /workspace", async () => {
  const calls = [];
  const client = createRunrSandboxClient({ env, tenantId, fetchImpl: async (url, init) => {
    calls.push({ url, init });
    return response({ exit_code: 0, stdout: "ok", stderr: "", timed_out: false });
  }});
  await client.exec(sandboxId, { cmd: ["npm", "run", "build"] });
  await client.writeFile(sandboxId, "/workspace/src/index.js", "Y29uc29sZS5sb2coJ29rJyk7");
  await client.listFiles(sandboxId);
  await client.readFile(sandboxId, "/workspace/src/index.js");
  await client.deleteSandbox(sandboxId);
  assert.equal(calls.length, 5);
  assert.ok(calls.every(call => call.init.headers["X-Tenant-ID"] === tenantId));
  assert.equal(JSON.parse(calls[0].init.body).timeout, 240);
});

test("RunR client rejects unsafe network, oversized limits, traversal paths and malformed commands", async () => {
  const client = createRunrSandboxClient({ env, tenantId, fetchImpl: async () => { throw new Error("must not call"); } });
  await assert.rejects(client.createSandbox({ network: ["example.com"] }), /controlled by ASTRA/);
  await assert.rejects(client.createSandbox({ sandbox_class: "runc" }), /controlled by ASTRA/);
  await assert.rejects(client.exec(sandboxId, { cmd: ["sh", "-c", "echo unsafe"], cwd: "/" }), /bounded RunR execution/);
  await assert.rejects(client.createSandbox({ files: [{ path: "/workspace/../secret", content_base64: "b2s=" }] }), /source file is invalid/);
  await assert.rejects(client.writeFile(sandboxId, "/workspace/../secret", "b2s="), /workspace file/);
  await assert.rejects(client.readFile(sandboxId, "/etc/passwd"), /workspace file path/);
});

test("RunR client rejects missing tenant scope and non-HTTPS provider configuration", () => {
  assert.throws(() => createRunrSandboxClient({ env, tenantId: "" }), /trusted RunR tenant ID/);
  assert.throws(() => createRunrSandboxClient({ env: { ...env, ASTRA_RUNR_API_URL: "http://runr.example.com" }, tenantId }), /not configured/);
  assert.equal(isRunrExecutionConfigured(env), true);
  assert.equal(isRunrExecutionConfigured({}), false);
});

test("tenant resolver reads only an active user-to-tenant mapping using service credentials", async () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  let call;
  const result = await resolveAstraRunrTenantId(env, userId, async (url, init) => {
    call = { url, init };
    return new Response(JSON.stringify([{ user_id: userId, runr_tenant_id: tenantId, status: "active" }]), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  assert.equal(result, tenantId);
  assert.match(call.url, /astra_runr_tenant_map/);
  assert.match(call.url, /user_id=eq\./);
  assert.equal(call.init.headers.Authorization, "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY);
});

test("tenant resolver fails closed when mapping is missing or inactive", async () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  await assert.rejects(resolveAstraRunrTenantId(env, userId, async () => response([])), error => error.code === "RUNR_TENANT_NOT_PROVISIONED");
  await assert.rejects(resolveAstraRunrTenantId(env, userId, async () => response([{ runr_tenant_id: tenantId, status: "provisioning" }])), error => error.code === "RUNR_TENANT_NOT_PROVISIONED");
});
