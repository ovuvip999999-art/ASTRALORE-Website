import test from "node:test";
import assert from "node:assert/strict";
import {
  getIntegrationProvider,
  listAvailableIntegrationCategories,
  listIntegrationCatalog
} from "./integration-catalog.mjs";

test("catalog covers major productivity, navigation, communication, development and AI providers", () => {
  const catalog = listIntegrationCatalog();
  const ids = catalog.map(provider => provider.id);
  for (const id of ["google", "google_maps", "github", "microsoft", "notion", "slack", "openai", "google_ai", "anthropic"]) {
    assert.ok(ids.includes(id), `missing provider ${id}`);
  }
  assert.deepEqual(new Set(catalog.map(provider => provider.category)), new Set(listAvailableIntegrationCategories()));
});

test("implemented Google services are distinguished from planned services", () => {
  const google = getIntegrationProvider("google");
  assert.equal(google.status, "available_when_configured");
  assert.equal(google.services.find(service => service.id === "gmail").status, "implemented_read_only");
  assert.equal(google.services.find(service => service.id === "google_calendar").status, "implemented_read_only");
  assert.equal(google.services.find(service => service.id === "google_drive").status, "implemented_read_only");
  assert.equal(google.services.find(service => service.id === "google_contacts").status, "implemented_read_only");
});

test("Maps and public GitHub capabilities do not claim account OAuth", () => {
  assert.equal(getIntegrationProvider("google_maps").auth, "public_link");
  assert.equal(getIntegrationProvider("github").auth, "public_api");
  assert.equal(getIntegrationProvider("github").status, "available_public");
});

test("Microsoft 365, Notion and Slack expose implemented read-only adapters", () => {
  for (const id of ["microsoft", "notion", "slack"]) {
    const provider = getIntegrationProvider(id);
    assert.equal(provider.status, "available_when_configured");
    assert.ok(provider.services.some(service => service.status === "implemented_read_only"));
  }
});

test("AI provider catalog clearly separates API access from consumer account data", () => {
  for (const id of ["openai", "google_ai", "anthropic"]) {
    const provider = getIntegrationProvider(id);
    assert.equal(provider.auth, "api_key");
    assert.equal(provider.status, "planned");
    assert.match(provider.summary, /separate|not access/i);
  }
});

test("catalog filtering and lookup fail closed for unknown values", () => {
  assert.deepEqual(listIntegrationCatalog({ category: "ai" }).map(item => item.id), ["openai", "google_ai", "anthropic"]);
  assert.equal(getIntegrationProvider("unknown"), null);
  assert.equal(getIntegrationProvider("../google"), null);
  assert.deepEqual(listIntegrationCatalog({ category: "not-a-category" }), []);
});

test("catalog callers cannot mutate server-owned definitions", () => {
  const first = listIntegrationCatalog();
  first[0].services[0].permissions.push("account.write");
  first[0].name = "spoofed";
  const second = getIntegrationProvider("google");
  assert.equal(second.name, "Google");
  assert.ok(!second.services[0].permissions.includes("account.write"));
});
