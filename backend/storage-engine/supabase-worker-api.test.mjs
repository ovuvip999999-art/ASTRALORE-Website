import test from "node:test";
import assert from "node:assert/strict";
import { handleSupabaseStorageRequest } from "./supabase-worker-api.mjs";

const user = { id: "11111111-1111-4111-8111-111111111111" };
const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_test_key"
};
function mockFetch({ plan = "free", used = 1234, files = [] } = {}) {
  return async (input) => {
    const url = String(input);
    if (url.includes("/rest/v1/astra_user_plans?")) {
      return new Response(JSON.stringify([{ plan }]), { status: 200 });
    }
    if (url.endsWith("/rpc/astra_storage_get_usage")) {
      return new Response(JSON.stringify({ totalAccountedBytes: used }), { status: 200 });
    }
    if (url.endsWith("/rpc/astra_storage_get_capacity")) {
      return new Response(JSON.stringify({ reservedBytes: used, maxReservedBytes: 800000000 }), { status: 200 });
    }
    if (url.endsWith("/rpc/astra_storage_list_files")) {
      return new Response(JSON.stringify(files), { status: 200 });
    }
    throw new Error("Unexpected mocked request: " + url);
  };
}
async function invoke(path, { method = "GET", body, plan, used, files } = {}) {
  const request = new Request("https://api.example.test" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  return handleSupabaseStorageRequest({
    request, env, user, origin: "https://astralore-website.pages.dev",
    authorization: "Bearer test-user-jwt",
    fetchImpl: mockFetch({ plan, used, files })
  });
}

test("Supabase storage usage reports account allowance and global availability", async () => {
  const response = await invoke("/storage/usage", { used: 2048 });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.plan, "free");
  assert.equal(payload.quota.limitBytes, 1_000_000_000);
  assert.equal(payload.quota.usedBytes, 2048);
  assert.equal(payload.quota.remainingBytes, 999_997_952);
  assert.equal(payload.global.uploadAvailable, true);
});

test("Supabase storage usage uses Premium account allowance", async () => {
  const response = await invoke("/storage/usage", { plan: "premium", used: 123 });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.plan, "premium");
  assert.equal(payload.quota.limitBytes, 10_000_000_000);
});

test("Supabase storage file listing is owner-scoped by the authenticated RPC", async () => {
  const files = [{ uploadId: "22222222-2222-4222-8222-222222222222", fileName: "notes.txt", sizeBytes: 42, status: "complete" }];
  const response = await invoke("/storage/files", { files });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.files.length, 1);
  assert.equal(payload.files[0].fileName, "notes.txt");
});

test("Free per-file limit is enforced before storage writes", async () => {
  const response = await invoke("/storage/uploads/22222222-2222-4222-8222-222222222222", {
    method: "POST",
    body: { fileName: "too-large.bin", sizeBytes: 70_000_001, mimeType: "application/octet-stream" }
  });
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /70 MB/);
});

test("invalid user is rejected before any Supabase call", async () => {
  const request = new Request("https://api.example.test/storage/usage");
  const response = await handleSupabaseStorageRequest({
    request, env, user: null, origin: "https://astralore-website.pages.dev",
    authorization: "Bearer test-user-jwt",
    fetchImpl: async () => { throw new Error("Must not be called"); }
  });
  assert.equal(response.status, 401);
});


test("Premium per-file limit is 500 MB and larger files are rejected", async () => {
  const response = await invoke("/storage/uploads/22222222-2222-4222-8222-222222222222", {
    method: "POST",
    plan: "premium",
    body: { fileName: "too-large.bin", sizeBytes: 500_000_001, mimeType: "application/octet-stream" }
  });
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /500 MB/);
});

test("unauthenticated requests cannot read storage usage", async () => {
  const request = new Request("https://api.example.test/storage/usage");
  const response = await handleSupabaseStorageRequest({
    request, env, user: null, origin: "https://astralore-website.pages.dev",
    authorization: null,
    fetchImpl: async () => { throw new Error("Must not be called"); }
  });
  assert.equal(response.status, 401);
});
