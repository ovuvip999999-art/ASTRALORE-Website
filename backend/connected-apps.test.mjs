import test from "node:test";
import assert from "node:assert/strict";
import {
  isKnownConnectedAppProvider,
  listConnectedAppProviders,
  normalizeConnectionRecord,
  sanitizeConnectionRows
} from "./connected-apps.mjs";

test("provider catalog exposes Google write only for separately approved draft and event creation", () => {
  const providers = listConnectedAppProviders();
  assert.deepEqual(providers.map(item => item.id), ["google", "github"]);
  for (const provider of providers) {
    assert.ok(provider.permissions.includes("account.read"));
    if (provider.id === "google") assert.ok(provider.permissions.includes("account.write"));
    else assert.ok(!provider.permissions.some(permission => permission.endsWith(".write")));
    assert.equal(provider.status, "catalog_only");
  }
});

test("connection records accept a known provider and declared grants", () => {
  const result = normalizeConnectionRecord({
    providerId: "google",
    externalAccountId: "acct-123",
    accountLabel: "user@example.com",
    grantedPermissions: ["account.read", "network.read", "account.read"]
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.connection.granted_permissions, ["account.read", "network.read"]);
  assert.equal(result.connection.status, "connected");
});

test("unknown providers and undeclared or write permissions fail closed", () => {
  assert.equal(isKnownConnectedAppProvider("dropbox"), false);
  assert.equal(normalizeConnectionRecord({
    providerId: "dropbox", externalAccountId: "x", accountLabel: "x", grantedPermissions: []
  }).ok, false);
  assert.equal(normalizeConnectionRecord({
    providerId: "github", externalAccountId: "x", accountLabel: "x", grantedPermissions: ["account.write"]
  }).ok, false);
});

test("malformed and oversized connection metadata is rejected", () => {
  assert.equal(normalizeConnectionRecord({
    providerId: "github", externalAccountId: "", accountLabel: "x", grantedPermissions: []
  }).ok, false);
  assert.equal(normalizeConnectionRecord({
    providerId: "github", externalAccountId: "x", accountLabel: " ", grantedPermissions: []
  }).ok, false);
  assert.equal(normalizeConnectionRecord({
    providerId: "github", externalAccountId: "x", accountLabel: "x", grantedPermissions: ["a", "b", "c", "d"]
  }).ok, false);
});

test("connection listing strips token-like and unexpected fields", () => {
  const rows = sanitizeConnectionRows([{
    id: "conn-1", provider_id: "github", account_label: "Garvit",
    granted_permissions: ["account.read", "account.write"],
    status: "connected", connected_at: "2026-12-03T00:00:00Z",
    access_token: "must-never-escape", refresh_token: "must-never-escape"
  }]);
  assert.deepEqual(rows, [{
    id: "conn-1", provider_id: "github", provider_name: "GitHub",
    account_label: "Garvit", granted_permissions: ["account.read"],
    status: "connected", connected_at: "2026-12-03T00:00:00Z", revoked_at: null
  }]);
  assert.deepEqual(sanitizeConnectionRows("not-an-array"), []);
});

test("Google connection metadata accepts account.write while GitHub remains read-only", () => {
  const google = normalizeConnectionRecord({
    providerId: "google", externalAccountId: "google-sub", accountLabel: "person@example.test",
    grantedPermissions: ["account.read", "account.write"]
  });
  assert.equal(google.ok, true);
  assert.deepEqual(google.connection.granted_permissions, ["account.read", "account.write"]);
  assert.equal(normalizeConnectionRecord({
    providerId: "github", externalAccountId: "gh-1", accountLabel: "person",
    grantedPermissions: ["account.write"]
  }).ok, false);
});
