import test from "node:test";
import assert from "node:assert/strict";
import {
  isKnownConnectedAppProvider,
  listConnectedAppProviders,
  normalizeConnectionRecord,
  sanitizeConnectionRows
} from "./connected-apps.mjs";

test("provider catalog exposes OAuth providers with declared action permissions", () => {
  const providers = listConnectedAppProviders();
  assert.deepEqual(providers.map(item => item.id), ["google", "github"]);
  for (const provider of providers) {
    assert.ok(provider.permissions.includes("account.read"));
    assert.equal(provider.status, "oauth2");
    if (provider.id === "github") assert.ok(provider.permissions.includes("network.write"));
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

test("unknown providers and undeclared permissions fail closed", () => {
  assert.equal(isKnownConnectedAppProvider("dropbox"), false);
  assert.equal(normalizeConnectionRecord({
    providerId: "dropbox", externalAccountId: "x", accountLabel: "x", grantedPermissions: []
  }).ok, false);
  assert.equal(normalizeConnectionRecord({
    providerId: "github", externalAccountId: "x", accountLabel: "x", grantedPermissions: ["device.control"]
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
    granted_permissions: ["account.read", "account.write", "network.write"],
    status: "connected", connected_at: "2026-12-03T00:00:00Z",
    access_token: "must-never-escape", refresh_token: "must-never-escape"
  }]);
  assert.deepEqual(rows, [{
    id: "conn-1", provider_id: "github", provider_name: "GitHub",
    account_label: "Garvit", granted_permissions: ["account.read", "account.write", "network.write"],
    status: "connected", connected_at: "2026-12-03T00:00:00Z", revoked_at: null
  }]);
  assert.deepEqual(sanitizeConnectionRows("not-an-array"), []);
});

test("Google and GitHub connection metadata accept only declared permissions", () => {
  const google = normalizeConnectionRecord({
    providerId: "google", externalAccountId: "google-sub", accountLabel: "person@example.test",
    grantedPermissions: ["account.read", "account.write"]
  });
  assert.equal(google.ok, true);
  assert.deepEqual(google.connection.granted_permissions, ["account.read", "account.write"]);
  const github = normalizeConnectionRecord({
    providerId: "github", externalAccountId: "gh-1", accountLabel: "person",
    grantedPermissions: ["account.read", "account.write", "network.read", "network.write"]
  });
  assert.equal(github.ok, true);
  assert.equal(github.connection.granted_permissions.length, 4);
});
