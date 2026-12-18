import test from "node:test";
import assert from "node:assert/strict";
import { createAstraToolRegistry, createToolRegistry, formatToolCatalog } from "./tool-registry.mjs";

test("registers and describes only enabled tools without exposing handlers", () => {
  const registry = createToolRegistry();
  registry.register({
    id: "read_notes", name: "Read notes", description: "Reads user notes.",
    permissions: ["files.read"], sideEffect: false, enabled: true,
    validateInput: input => input && typeof input.id === "string" ? { id: input.id } : null,
    handler: async input => input.id
  });
  registry.register({
    id: "disabled_tool", name: "Disabled", description: "Not available.",
    permissions: [], sideEffect: false, enabled: false,
    validateInput: () => ({}), handler: async () => "no"
  });
  const catalog = registry.describe();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].id, "read_notes");
  assert.equal("handler" in catalog[0], false);
});

test("supports trusted runtime enable and disable controls", () => {
  const registry = createToolRegistry();
  registry.register({
    id: "read_notes", name: "Read notes", description: "Reads user notes.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: () => ({}), handler: async () => "ok"
  });
  assert.equal(registry.describe().length, 1);
  assert.equal(registry.setEnabled("read_notes", false), true);
  assert.equal(registry.describe().length, 0);
  assert.equal(registry.describe({ includeDisabled: true })[0].enabled, false);
  assert.equal(registry.setEnabled("missing_tool", true), false);
  assert.equal(registry.setEnabled("read_notes", true), true);
  assert.equal(registry.describe().length, 1);
});

test("rejects duplicate ids and invalid permission declarations", () => {
  const registry = createToolRegistry();
  const definition = {
    id: "read_notes", name: "Read notes", description: "Reads notes.",
    permissions: ["files.read"], sideEffect: false, enabled: true,
    validateInput: () => ({}), handler: async () => "ok"
  };
  registry.register(definition);
  assert.throws(() => registry.register(definition), /already registered/);
  assert.throws(() => registry.register({ ...definition, id: "bad", permissions: ["root.access"] }));
});

test("enforces permission grants and explicit approval for side effects", async () => {
  const registry = createToolRegistry();
  registry.register({
    id: "send_message", name: "Send message", description: "Sends a message.",
    permissions: ["network.write"], sideEffect: true, enabled: true,
    validateInput: input => input && typeof input.text === "string" ? input : null,
    handler: async () => "sent"
  });
  assert.equal((await registry.execute("send_message", { text: "hello" }, { permissions: ["network.write"] })).ok, false);
  assert.equal((await registry.execute("send_message", { text: "hello" }, { approved: true })).ok, false);
  const result = await registry.execute("send_message", { text: "hello" }, {
    approved: true, permissions: ["network.write"]
  });
  assert.equal(result.ok, true);
});

test("validates inputs, fails closed for missing tools and caps oversized output", async () => {
  const registry = createToolRegistry();
  registry.register({
    id: "large_output", name: "Large output", description: "Returns oversized data.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: input => input?.ok === true ? {} : null,
    handler: async () => "x".repeat(12001)
  });
  assert.equal((await registry.execute("missing", {})).ok, false);
  assert.equal((await registry.execute("large_output", {})).ok, false);
  assert.equal((await registry.execute("large_output", { ok: true })).ok, false);
});

test("routes ASTRA web search through the permission-checked registry", async () => {
  let seen = "";
  const registry = createAstraToolRegistry({
    search: async (query, fetchImpl, signal) => { seen = query; assert.equal(typeof fetchImpl, "function"); assert.ok(signal instanceof AbortSignal); return { status: "available", results: [] }; }
  });
  const result = await registry.execute("web_search", { query: "latest astronomy news" }, {
    permissions: ["network.read"]
  });
  assert.equal(result.ok, true);
  assert.equal(seen, "latest astronomy news");
  assert.match(formatToolCatalog(registry.describe()), /web_search/);
});

test("aborts tools that exceed the execution time limit", async () => {
  const registry = createToolRegistry({ timeoutMs: 5 });
  registry.register({
    id: "slow_tool", name: "Slow tool", description: "Never resolves before timeout.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: () => ({}),
    handler: async (_input, context) => new Promise(resolve => {
      context.signal.addEventListener("abort", () => resolve("aborted"), { once: true });
    })
  });
  const result = await registry.execute("slow_tool", {});
  assert.equal(result.ok, false);
  assert.match(result.error, /timed out/);
});


test("preflights registered calculator inputs without executing tools", () => {
  const registry = createAstraToolRegistry({
    search: async () => ({ status: "available", results: [] })
  });
  assert.equal(registry.validate("calculator", { expression: "2+2" }).ok, true);
  assert.equal(registry.validate("calculator", { expression: "2/0" }).ok, false);
  assert.equal(registry.validate("text_analyze", { text: "some words" }).ok, true);
  assert.equal(registry.validate("text_analyze", { text: "x".repeat(5001) }).ok, false);
});

test("registers and executes local calculator and text analysis tools", async () => {
  const registry = createAstraToolRegistry({
    search: async () => ({ status: "available", results: [] })
  });
  const tools = registry.describe().map(tool => tool.id);
  assert.deepEqual(tools, ["web_search", "calculator", "text_analyze"]);
  const calculation = await registry.execute("calculator", { expression: "(2 + 3) * 4" });
  assert.equal(calculation.ok, true);
  assert.equal(calculation.output.result, 20);
  const analysis = await registry.execute("text_analyze", { text: "one two three" });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.output.words, 3);
});

test("Google read tools are registered disabled by default and require account.read", async () => {
  const registry = createAstraToolRegistry({
    search: async () => ({ status: "available", results: [] }),
    google: { gmailSearch: async input => ({ query: input.query }), calendarEvents: async () => ({ events: [] }) }
  });
  const catalog = registry.describe({ includeDisabled: true });
  assert.equal(catalog.find(tool => tool.id === "gmail_search").enabled, false);
  assert.equal(catalog.find(tool => tool.id === "calendar_events").enabled, false);
  assert.deepEqual(catalog.find(tool => tool.id === "gmail_search").permissions, ["account.read"]);
  registry.setEnabled("gmail_search", true);
  assert.equal((await registry.execute("gmail_search", { query: "exam" })).ok, false);
  const result = await registry.execute("gmail_search", { query: "exam" }, { permissions: ["account.read"] });
  assert.equal(result.ok, true); assert.equal(result.output.query, "exam");
});

test("public GitHub tools are disabled by default, require network.read, and expose metadata only", async () => {
  const registry = createAstraToolRegistry({
    search: async () => ({ status: "available", results: [] }),
    github: {
      searchRepositories: async input => ({ status: "available", repositories: [{ fullName: input.query }] }),
      repositoryDetails: async input => ({ status: "available", repository: { fullName: input.owner + "/" + input.repo } })
    }
  });
  const catalog = registry.describe({ includeDisabled: true });
  for (const id of ["github_repo_search", "github_repo_details"]) {
    const tool = catalog.find(item => item.id === id);
    assert.equal(tool.enabled, false);
    assert.deepEqual(tool.permissions, ["network.read"]);
    assert.equal(tool.sideEffect, false);
  }
  assert.equal((await registry.execute("github_repo_search", { query: "astronomy" }, { permissions: ["network.read"] })).ok, false);
  registry.setEnabled("github_repo_search", true);
  const denied = await registry.execute("github_repo_search", { query: "astronomy" });
  assert.equal(denied.ok, false);
  const result = await registry.execute("github_repo_search", { query: "astronomy" }, { permissions: ["network.read"] });
  assert.equal(result.ok, true);
  assert.equal(result.output.repositories[0].fullName, "astronomy");
  registry.setEnabled("github_repo_details", true);
  const details = await registry.execute("github_repo_details", { owner: "open-science", repo: "astro-tools" }, { permissions: ["network.read"] });
  assert.equal(details.ok, true);
  assert.equal(details.output.repository.fullName, "open-science/astro-tools");
  assert.equal(registry.validate("github_repo_details", { owner: "../evil", repo: "repo" }).ok, false);
});


test("public npm and GitLab tools are disabled by default and require network.read", async () => {
  const registry = createAstraToolRegistry({
    search: async () => ({ status: "available", results: [] }),
    developer: {
      searchNpmPackages: async input => ({ status: "available", packages: [{ name: input.query }] }),
      searchGitlabProjects: async input => ({ status: "available", projects: [{ name: input.query }] })
    }
  });
  const catalog = registry.describe({ includeDisabled: true });
  for (const id of ["npm_package_search", "gitlab_project_search"]) {
    const tool = catalog.find(item => item.id === id);
    assert.equal(tool.enabled, false);
    assert.deepEqual(tool.permissions, ["network.read"]);
    assert.equal(tool.sideEffect, false);
    assert.equal((await registry.execute(id, { query: "sample" }, { permissions: ["network.read"] })).ok, false);
    registry.setEnabled(id, true);
    const denied = await registry.execute(id, { query: "sample" });
    assert.equal(denied.ok, false);
    const allowed = await registry.execute(id, { query: "sample" }, { permissions: ["network.read"] });
    assert.equal(allowed.ok, true);
  }
});


test("arXiv and Hugging Face research tools are disabled by default and require network.read", async () => {
  const registry = createAstraToolRegistry({
    search: async () => ({ status: "available", results: [] }),
    research: {
      searchArxivPapers: async input => ({ status: "available", papers: [{ title: input.query }] }),
      searchHuggingFaceModels: async input => ({ status: "available", models: [{ id: input.query }] }),
      searchHuggingFaceDatasets: async input => ({ status: "available", datasets: [{ id: input.query }] })
    }
  });
  const ids = ["arxiv_paper_search", "huggingface_model_search", "huggingface_dataset_search"];
  for (const id of ids) {
    const tool = registry.describe({ includeDisabled: true }).find(item => item.id === id);
    assert.equal(tool.enabled, false);
    assert.deepEqual(tool.permissions, ["network.read"]);
    assert.equal(tool.sideEffect, false);
    assert.equal((await registry.execute(id, { query: "science" }, { permissions: ["network.read"] })).ok, false);
    registry.setEnabled(id, true);
    assert.equal((await registry.execute(id, { query: "science" })).ok, false);
    assert.equal((await registry.execute(id, { query: "science" }, { permissions: ["network.read"] })).ok, true);
  }
});


test("Hugging Face model-card analysis is disabled by default and requires a valid ID plus network.read", async () => {
  const registry = createAstraToolRegistry({
    search: async () => ({ status: "available", results: [] }),
    research: {
      analyzeHuggingFaceModelCard: async input => ({ status: "available", modelId: input.modelId })
    }
  });
  const tool = registry.describe({ includeDisabled: true }).find(item => item.id === "huggingface_model_card_analyze");
  assert.ok(tool);
  assert.equal(tool.enabled, false);
  assert.deepEqual(tool.permissions, ["network.read"]);
  assert.equal(tool.sideEffect, false);
  assert.equal(registry.validate("huggingface_model_card_analyze", { modelId: "biohub/ESMFold2" }).ok, true);
  assert.equal(registry.validate("huggingface_model_card_analyze", { modelId: "https://evil.example/model" }).ok, false);
  registry.setEnabled("huggingface_model_card_analyze", true);
  assert.equal((await registry.execute("huggingface_model_card_analyze", { modelId: "biohub/ESMFold2" })).ok, false);
  const result = await registry.execute("huggingface_model_card_analyze", { modelId: "biohub/ESMFold2" }, { permissions: ["network.read"] });
  assert.equal(result.ok, true);
  assert.equal(result.output.modelId, "biohub/ESMFold2");
});
