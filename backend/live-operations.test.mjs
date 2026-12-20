import test from "node:test";
import assert from "node:assert/strict";
import { recordAstraLiveOperation, listAstraLiveOperations } from "./live-operations.mjs";

const userId = "123e4567-e89b-42d3-a456-426614174000";
const serviceRoleKey = "service-role-test-key-that-is-long-enough-123456";

test("records only bounded operational metadata with the service role", async () => {
  let request;
  const result = await recordAstraLiveOperation({
    supabaseUrl: "https://project.supabase.co/",
    serviceRoleKey,
    userId,
    eventType: "agent_plan_completed",
    component: "agent_runtime",
    status: "succeeded",
    durationMs: 420,
    details: {
      intent: "code_help",
      workflow: "coding",
      actions: [{ id: "github_read_file", ok: true }],
      prompt: "must never be persisted",
      accessToken: "must never be persisted"
    },
    fetchImpl: async (url, init) => {
      request = { url: String(url), init };
      return new Response(null, { status: 201 });
    }
  });
  assert.equal(result.recorded, true);
  assert.match(request.url, /astra_live_operations_events$/);
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.headers.apikey, serviceRoleKey);
  const body = JSON.parse(request.init.body);
  assert.equal(body.user_id, userId);
  assert.equal(body.event_type, "agent_plan_completed");
  assert.deepEqual(body.details.actions, [{ id: "github_read_file", ok: true }]);
  assert.equal("prompt" in body.details, false);
  assert.equal("accessToken" in body.details, false);
});

test("lists only the authenticated user's recent events and bounds the page size", async () => {
  let requestedUrl = "";
  const result = await listAstraLiveOperations({
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey,
    userId,
    limit: 1000,
    fetchImpl: async url => {
      requestedUrl = String(url);
      return new Response(JSON.stringify([{
        id: "event-1",
        event_type: "agent_plan_failed",
        component: "agent_runtime",
        status: "failed",
        duration_ms: 80,
        details: { intent: "code_help", diagnosticCode: "GITHUB_API_HTTP_404" },
        created_at: "2026-12-20T12:00:00Z"
      }]), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  const query = new URL(requestedUrl).searchParams;
  assert.equal(query.get("user_id"), "eq." + userId);
  assert.equal(query.get("limit"), "100");
  assert.equal(result.events[0].eventType, "agent_plan_failed");
  assert.equal(result.events[0].details.diagnosticCode, "GITHUB_API_HTTP_404");
});

test("rejects invalid identities, event types, and malformed durations", async () => {
  await assert.rejects(() => listAstraLiveOperations({
    supabaseUrl: "https://project.supabase.co", serviceRoleKey, userId: "not-a-user"
  }), /not configured/i);
  await assert.rejects(() => recordAstraLiveOperation({
    supabaseUrl: "https://project.supabase.co", serviceRoleKey, userId,
    eventType: "made_up_event", status: "succeeded"
  }), /event is invalid/i);
  await assert.rejects(() => recordAstraLiveOperation({
    supabaseUrl: "https://project.supabase.co", serviceRoleKey, userId,
    eventType: "agent_plan_started", status: "started", durationMs: -1
  }), /event is invalid/i);
});

test("fails closed when Supabase does not confirm event persistence", async () => {
  await assert.rejects(() => recordAstraLiveOperation({
    supabaseUrl: "https://project.supabase.co", serviceRoleKey, userId,
    eventType: "agent_plan_started", status: "started",
    fetchImpl: async () => new Response("denied", { status: 403 })
  }), /could not be persisted/i);
});
