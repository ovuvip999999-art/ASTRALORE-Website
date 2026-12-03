import test from "node:test";
import assert from "node:assert/strict";
import {
  actionFingerprint,
  canonicalActionJson,
  createApprovalDraft,
  sealApprovalDraft,
  toApprovalCard,
  verifyClaimedApproval
} from "./action-approvals.mjs";

const userId = "11111111-1111-4111-8111-111111111111";
const tool = {
  id: "send_message",
  name: "Send message",
  sideEffect: true,
  approvalSummary: input => "Send a message to " + input.to
};
const input = { to: "person@example.test", body: "Hello" };

test("canonical action fingerprint ignores object key order", async () => {
  assert.equal(
    await actionFingerprint("send_message", { to: input.to, body: input.body }),
    await actionFingerprint("send_message", { body: input.body, to: input.to })
  );
});

test("canonicalization rejects unsafe objects and oversized data", () => {
  assert.throws(() => canonicalActionJson("send_message", { ["__proto__"]: "x" }));
  assert.throws(() => canonicalActionJson("send_message", { body: "x".repeat(9000) }));
  assert.throws(() => canonicalActionJson("send_message", { body: Number.POSITIVE_INFINITY }));
});

test("approval draft binds user, tool, exact input, safe summary and short expiry", async () => {
  const result = createApprovalDraft({ userId, tool, input, now: 1000000 });
  assert.equal(result.ok, true);
  assert.equal(result.draft.status, "pending");
  assert.equal(result.draft.user_id, userId);
  assert.equal(result.draft.summary, "Send a message to person@example.test");
  assert.equal(Date.parse(result.draft.expires_at), 1300000);
  const record = await sealApprovalDraft(result.draft);
  assert.equal(record.action_hash, await actionFingerprint(tool.id, input));
  assert.equal("action_hash_pending" in record, false);
});

test("refuses non-side-effect tools, missing summaries and excessive approval lifetime", () => {
  assert.equal(createApprovalDraft({ userId, tool: { ...tool, sideEffect: false }, input }).ok, false);
  assert.equal(createApprovalDraft({ userId, tool: { ...tool, approvalSummary: null }, input }).ok, false);
  assert.equal(createApprovalDraft({ userId, tool, input, ttlMs: 900000 }).ok, false);
});

test("only a consumed, unexpired, same-user, unchanged action can be verified", async () => {
  const draft = createApprovalDraft({ userId, tool, input, now: 1000000 }).draft;
  const record = await sealApprovalDraft(draft);
  const row = { ...record, id: "approval-id", status: "consumed", consumed_at: new Date(1100000).toISOString() };
  const verified = await verifyClaimedApproval(row, { userId, tool, now: 1100000 });
  assert.equal(verified.ok, true);
  assert.deepEqual(verified.input, input);
  assert.equal(verified.approval.consumed, true);
  assert.equal((await verifyClaimedApproval(row, { userId: "22222222-2222-4222-8222-222222222222", tool, now: 1100000 })).ok, false);
  assert.equal((await verifyClaimedApproval({ ...row, action_input: { ...input, body: "changed" } }, { userId, tool, now: 1100000 })).ok, false);
  assert.equal((await verifyClaimedApproval({ ...row, expires_at: new Date(1000000).toISOString() }, { userId, tool, now: 1100000 })).ok, false);
  assert.equal((await verifyClaimedApproval({ ...row, status: "pending" }, { userId, tool, now: 1100000 })).ok, false);
});

test("approval cards expose only the safe summary and expiry", () => {
  const card = toApprovalCard({
    id: "abc", tool_id: "send_message", tool_name: "Send message",
    summary: "Send a message", expires_at: "2026-12-03T10:00:00Z",
    action_input: { secret: "never expose" }, action_hash: "a".repeat(64)
  });
  assert.deepEqual(card, {
    id: "abc", toolId: "send_message", toolName: "Send message",
    summary: "Send a message", expiresAt: "2026-12-03T10:00:00Z"
  });
});
