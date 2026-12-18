import test from "node:test";
import assert from "node:assert/strict";
import { buildAgentConnectorCatalog } from "./agent-connector-catalog.mjs";

test("builds marketplace and planner metadata from the same provider/action catalog", () => {
  const catalog = buildAgentConnectorCatalog({
    connectors: [
      { id: "google", name: "Google", description: "Gmail and Calendar", category: "productivity", authType: "oauth2", connect() {} },
      { id: "github", name: "GitHub", description: "Code hosting", category: "development" }
    ],
    actions: [
      { id: "gmail_search", appId: "google", name: "Search Gmail", description: "Read mail", permissions: ["account.read"], enabled: true, sideEffect: false, connectionRequired: true },
      { id: "github_read", appId: "github", name: "Read repo", description: "Read a repo", permissions: ["network.read"], enabled: false, sideEffect: false, connectionRequired: false }
    ],
    connections: [{ providerId: "google", connected: true, accountLabel: "user@example.test" }]
  });
  assert.equal(catalog[0].connection.status, "connected");
  assert.equal(catalog[0].connection.accountLabel, "user@example.test");
  assert.equal(catalog[0].actions[0].id, "gmail_search");
  assert.equal(catalog[1].connection.status, "disconnected");
  assert.equal(catalog[1].actions[0].enabled, false);
  assert.equal(catalog[1].connectionSupported, false);
});

test("never exposes connector functions, credentials, or arbitrary connection fields", () => {
  const catalog = buildAgentConnectorCatalog({
    connectors: [{ id: "google", name: "Google", connect() {} }],
    connections: [{ providerId: "google", connected: true, accountLabel: "account", accessToken: "secret" }]
  });
  assert.deepEqual(Object.keys(catalog[0].connection).sort(), ["accountLabel", "connected", "status"]);
  assert.equal(JSON.stringify(catalog).includes("secret"), false);
  assert.equal(JSON.stringify(catalog).includes("\"connect\":"), false);
});

test("rejects duplicate or malformed connector identities", () => {
  assert.throws(() => buildAgentConnectorCatalog({ connectors: [{ id: "google" }, { id: "google" }] }));
  assert.throws(() => buildAgentConnectorCatalog({ connectors: [{ id: "Bad ID" }] }));
});
