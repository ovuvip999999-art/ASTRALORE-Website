import test from "node:test";
import assert from "node:assert/strict";
import { createAstraToolRegistry } from "./tool-registry.mjs";
import { applyPluginPreferences, normalizePluginPreference } from "./plugin-management.mjs";

function makeRegistry() {
  return createAstraToolRegistry({ search: async () => ({ status: "available", results: [] }) });
}

test("catalog exposes trusted registered plugins, including disabled ones", () => {
  const registry = makeRegistry();
  registry.setEnabled("calculator", false);
  const catalog = registry.describe({ includeDisabled: true });
  assert.equal(catalog.length, 7);
  assert.equal(catalog.find(tool => tool.id === "calculator").enabled, false);
  assert.equal(catalog.find(tool => tool.id === "gmail_search").enabled, false);
  assert.equal(catalog.find(tool => tool.id === "calendar_events").enabled, false);
  assert.equal(catalog.find(tool => tool.id === "github_repo_search").enabled, false);
  assert.equal(catalog.find(tool => tool.id === "github_repo_details").enabled, false);
  assert.equal(registry.describe().some(tool => tool.id === "calculator"), false);
});

test("validates user preferences only for known tools and declared permissions", () => {
  const registry = makeRegistry();
  assert.equal(normalizePluginPreference({
    toolId: "web_search", enabled: true, grantedPermissions: ["network.read"]
  }, registry).ok, true);
  assert.equal(normalizePluginPreference({
    toolId: "web_search", enabled: true, grantedPermissions: ["account.write"]
  }, registry).ok, false);
  assert.equal(normalizePluginPreference({
    toolId: "unknown_tool", enabled: true, grantedPermissions: []
  }, registry).ok, false);
  assert.equal(normalizePluginPreference({
    toolId: "calculator", enabled: "yes", grantedPermissions: []
  }, registry).ok, false);
});

test("applies per-user enablement and permission grants without trusting unknown rows", () => {
  const registry = makeRegistry();
  const settings = applyPluginPreferences(registry, [
    { tool_id: "web_search", enabled: false, granted_permissions: ["network.read"] },
    { tool_id: "calculator", enabled: true, granted_permissions: ["account.write"] },
    { tool_id: "not_registered", enabled: true, granted_permissions: ["account.write"] }
  ]);
  assert.equal(registry.describe().some(tool => tool.id === "web_search"), false);
  assert.equal(registry.describe().some(tool => tool.id === "calculator"), true);
  assert.deepEqual(settings.grantsByTool.web_search, ["network.read"]);
  assert.deepEqual(settings.grantsByTool.calculator, []);
});

test("fresh accounts receive no external plugin permissions until they opt in", () => {
  const registry = makeRegistry();
  const settings = applyPluginPreferences(registry, []);
  assert.equal(registry.describe().some(tool => tool.id === "web_search"), false);
  assert.equal(registry.describe().some(tool => tool.id === "github_repo_search"), false);
  assert.equal(registry.describe().some(tool => tool.id === "gmail_search"), false);
  assert.equal(registry.describe().some(tool => tool.id === "calendar_events"), false);
  assert.deepEqual(settings.grantsByTool.web_search, []);
  assert.deepEqual(settings.grantsByTool.github_repo_search, []);
  assert.equal(registry.describe().some(tool => tool.id === "calculator"), true);
  assert.equal(registry.describe().some(tool => tool.id === "text_analyze"), true);
});

test("fails closed for permissioned plugins when preference storage is unavailable", () => {
  const registry = makeRegistry();
  const settings = applyPluginPreferences(registry, [], { settingsAvailable: false });
  assert.equal(registry.describe().some(tool => tool.id === "web_search"), false);
  assert.equal(registry.describe().some(tool => tool.id === "calculator"), true);
  assert.deepEqual(settings.grantsByTool.web_search, []);
});

test("empty saved grants revoke access while omitted preferences preserve defaults", () => {
  const registry = makeRegistry();
  const settings = applyPluginPreferences(registry, [
    { tool_id: "web_search", enabled: true, granted_permissions: [] }
  ]);
  assert.equal(registry.describe().some(tool => tool.id === "web_search"), true);
  assert.deepEqual(settings.grantsByTool.web_search, []);
  assert.deepEqual(settings.grantsByTool.calculator, []);
});
