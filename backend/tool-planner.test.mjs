import test from "node:test";
import assert from "node:assert/strict";
import { createToolRegistry } from "./tool-registry.mjs";
import {
  createDeterministicToolPlan,
  createModelAssistedToolPlan,
  executeToolPlan,
  parseToolPlan,
  validateToolPlan
} from "./tool-planner.mjs";

function registryWithTools() {
  const registry = createToolRegistry();
  let calls = 0;
  registry.register({
    id: "web_search", name: "Web search", description: "Searches the web.",
    permissions: ["network.read"], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.query === "string" && input.query.length >= 4
      ? { query: input.query } : null,
    handler: async input => { calls++; return { query: input.query }; }
  });
  registry.register({
    id: "send_email", name: "Send email", description: "Sends an email.",
    permissions: ["network.write"], sideEffect: true, enabled: true,
    validateInput: input => typeof input?.to === "string" ? input : null,
    handler: async () => "sent"
  });
  return { registry, getCalls: () => calls };
}

test("parses only strict bounded JSON plans", () => {
  assert.deepEqual(parseToolPlan('{"steps":[]}'), { steps: [] });
  assert.equal(parseToolPlan('Here is the plan: {"steps":[]}'), null);
  assert.equal(parseToolPlan('{"steps":[],"permissions":["network.write"]}'), null);
  assert.equal(parseToolPlan('{"steps":[{"tool":"web_search","input":{},"approved":true}]}'), null);
  assert.equal(parseToolPlan('{"steps":[' + "null,".repeat(4) + 'null]}'), null);
  assert.equal(parseToolPlan("x".repeat(12001)), null);
});

test("rejects unknown tools, malformed inputs, oversized plans and side effects", () => {
  const { registry } = registryWithTools();
  assert.equal(validateToolPlan({ steps: [{ tool: "shell", input: {} }] }, registry).ok, false);
  assert.equal(validateToolPlan({ steps: [{ tool: "web_search", input: [] }] }, registry).ok, false);
  assert.equal(validateToolPlan({ steps: [{ tool: "send_email", input: { to: "x" } }] }, registry).ok, false);
  assert.equal(validateToolPlan({ steps: Array(4).fill({ tool: "web_search", input: { query: "test" } }) }, registry).ok, false);
});

test("executes a bounded multi-step read-only plan with server permissions", async () => {
  const { registry, getCalls } = registryWithTools();
  const plan = { steps: [
    { tool: "web_search", input: { query: "astronomy news" } },
    { tool: "web_search", input: { query: "space science" } }
  ] };
  const result = await executeToolPlan(plan, registry, { permissions: ["network.read"] });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 2);
  assert.equal(getCalls(), 2);
});

test("does not execute when permission is absent and stops after a failed step", async () => {
  const { registry, getCalls } = registryWithTools();
  const result = await executeToolPlan({
    steps: [{ tool: "web_search", input: { query: "astronomy news" } }]
  }, registry);
  assert.equal(result.ok, false);
  assert.equal(result.results[0].ok, false);
  assert.equal(getCalls(), 0);
});

test("executes each planned tool with its own permission grants", async () => {
  const { registry } = registryWithTools();
  registry.register({
    id: "calculator", name: "Calculator", description: "Evaluates arithmetic.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.expression === "string" && input.expression !== "2/0"
      ? { expression: input.expression } : null,
    handler: async () => "calculated"
  });
  const plan = { steps: [
    { tool: "calculator", input: { expression: "4+5" } },
    { tool: "web_search", input: { query: "astronomy news" } }
  ] };
  const result = await executeToolPlan(plan, registry, {
    permissionsForTool: id => id === "web_search" ? ["network.read"] : []
  });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 2);
});

test("model-assisted planner refines only deterministic read-only candidates", async () => {
  const { registry } = registryWithTools();
  registry.register({
    id: "calculator", name: "Calculator", description: "Evaluates arithmetic.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.expression === "string" && input.expression !== "2/0"
      ? { expression: input.expression } : null,
    handler: async input => input.expression
  });
  const fallback = { steps: [
    { tool: "calculator", input: { expression: "(2+3)*4" } },
    { tool: "web_search", input: { query: "latest astronomy discoveries" } }
  ] };
  let receivedPrompt = "";
  const planned = await createModelAssistedToolPlan({
    query: "Calculate (2+3)*4 and search for latest astronomy discoveries",
    candidatePlan: fallback,
    registry,
    generate: async prompt => {
      receivedPrompt = prompt;
      return JSON.stringify({ steps: [
        { tool: "web_search", input: { query: "latest astronomy discoveries" } },
        { tool: "calculator", input: { expression: "(2+3)*4" } }
      ] });
    }
  });
  assert.deepEqual(planned.steps.map(step => step.tool), ["web_search", "calculator"]);
  assert.match(receivedPrompt, /untrusted data/);
});

test("model-assisted planner falls back on malformed, expanded, incomplete or failed plans", async () => {
  const { registry } = registryWithTools();
  registry.register({
    id: "calculator", name: "Calculator", description: "Evaluates arithmetic.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.expression === "string" && input.expression !== "2/0"
      ? { expression: input.expression } : null,
    handler: async input => input.expression
  });
  const fallback = { steps: [
    { tool: "calculator", input: { expression: "2+2" } },
    { tool: "web_search", input: { query: "space news" } }
  ] };
  for (const generate of [
    async () => "not json",
    async () => JSON.stringify({ steps: [
      { tool: "calculator", input: { expression: "2+2" } },
      { tool: "send_email", input: { to: "x" } }
    ] }),
    async () => JSON.stringify({ steps: [
      { tool: "calculator", input: { expression: "2+2" } }
    ] }),
    async () => JSON.stringify({ steps: [
      { tool: "calculator", input: { expression: "2/0" } },
      { tool: "web_search", input: { query: "space news" } }
    ] }),
    async () => { throw new Error("planner unavailable"); }
  ]) {
    assert.deepEqual(await createModelAssistedToolPlan({
      query: "calculate and search",
      candidatePlan: fallback,
      registry,
      generate
    }), fallback);
  }
});

test("model-assisted planner refuses a plan that substitutes a different safe tool", async () => {
  const { registry } = registryWithTools();
  registry.register({
    id: "calculator", name: "Calculator", description: "Evaluates arithmetic.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.expression === "string"
      ? { expression: input.expression } : null,
    handler: async input => input.expression
  });
  registry.register({
    id: "text_analyze", name: "Text analysis", description: "Analyzes text.",
    permissions: [], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.text === "string"
      ? { text: input.text } : null,
    handler: async input => input.text
  });
  const fallback = { steps: [
    { tool: "calculator", input: { expression: "3*7" } },
    { tool: "web_search", input: { query: "space exploration" } }
  ] };
  const result = await createModelAssistedToolPlan({
    query: "calculate 3*7 and search space exploration",
    candidatePlan: fallback,
    registry,
    generate: async () => JSON.stringify({ steps: [
      { tool: "calculator", input: { expression: "3*7" } },
      { tool: "text_analyze", input: { text: "space exploration" } }
    ] })
  });
  assert.deepEqual(result, fallback);
});

test("model planner skips extra inference for single-tool and empty plans", async () => {
  const { registry } = registryWithTools();
  let calls = 0;
  const generate = async () => { calls++; return '{"steps":[]}'; };
  const single = { steps: [{ tool: "web_search", input: { query: "space news" } }] };
  assert.deepEqual(await createModelAssistedToolPlan({
    query: "search space news", candidatePlan: single, registry, generate
  }), single);
  assert.deepEqual(await createModelAssistedToolPlan({
    query: "hello", candidatePlan: { steps: [] }, registry, generate
  }), { steps: [] });
  assert.equal(calls, 0);
});

test("deterministic planner decomposes bounded compound read-only requests", () => {
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: true,
    query: "Calculate (12 + 8) / 4 and search for the latest astronomy discoveries"
  }), { steps: [
    { tool: "calculator", input: { expression: "(12 + 8) / 4" } },
    { tool: "web_search", input: { query: "the latest astronomy discoveries" } }
  ] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Count words in: one two three and then count the sentences"
  }), { steps: [{ tool: "text_analyze", input: { text: "one two three" } }] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: true,
    query: "Count words in: one two three and search for astronomy news"
  }), { steps: [
    { tool: "text_analyze", input: { text: "one two three" } },
    { tool: "web_search", input: { query: "astronomy news" } }
  ] });
});

test("deterministic planner selects calculator and web search when requested", () => {
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: true, query: "latest astronomy news"
  }), { steps: [{ tool: "web_search", input: { query: "latest astronomy news" } }] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false, query: "count words in: one two three"
  }), { steps: [{ tool: "text_analyze", input: { text: "one two three" } }] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false, query: "calculate (2 + 3) * 4"
  }), { steps: [{ tool: "calculator", input: { expression: "(2 + 3) * 4" } }] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: true, query: "latest astronomy news"
  }), { steps: [{ tool: "web_search", input: { query: "latest astronomy news" } }] });
});

test("deterministic planner selects Gmail only for explicit read requests", () => {
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Find emails about my NEET exam schedule" }),
    { steps: [{ tool: "gmail_search", input: { query: "my NEET exam schedule", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Show my latest emails" }),
    { steps: [{ tool: "gmail_search", input: { query: "newer_than:7d", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Write an email to my teacher" }), { steps: [] });
});
test("deterministic planner selects Calendar only for explicit event requests", () => {
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "What's on my calendar tomorrow?" }),
    { steps: [{ tool: "calendar_events", input: { maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Show upcoming meetings" }),
    { steps: [{ tool: "calendar_events", input: { maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Explain how a calendar works" }), { steps: [] });
});

test("deterministic planner routes explicit public GitHub repository searches", () => {
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Search GitHub for repositories about astronomy education"
  }), { steps: [
    { tool: "github_repo_search", input: { query: "astronomy education", maxResults: 5 } }
  ] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Find public GitHub repositories for browser-based 3D molecule viewers"
  }), { steps: [
    { tool: "github_repo_search", input: { query: "browser-based 3D molecule viewers", maxResults: 5 } }
  ] });
});

test("deterministic planner routes explicit GitHub repository inspection", () => {
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Inspect GitHub repository open-science/astro-tools"
  }), { steps: [
    { tool: "github_repo_details", input: { owner: "open-science", repo: "astro-tools" } }
  ] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Tell me about https://github.com/open-science/astro-tools"
  }), { steps: [
    { tool: "github_repo_details", input: { owner: "open-science", repo: "astro-tools" } }
  ] });
});


test("deterministic planner routes explicit Google Maps searches and directions", () => {
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Find AIIMS Rishikesh on Google Maps"
  }), { steps: [
    { tool: "google_maps_search", input: { query: "AIIMS Rishikesh", mode: "search" } }
  ] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Give me directions to India Gate"
  }), { steps: [
    { tool: "google_maps_search", input: { query: "India Gate", mode: "directions" } }
  ] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Explain how Google Maps works"
  }), { steps: [] });
});
test("deterministic planner routes explicit Google Drive and Contacts reads", () => {
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Find files in Google Drive named biology notes" }),
    { steps: [{ tool: "google_drive_search", input: { query: "biology notes", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Search my Google contacts for teacher" }),
    { steps: [{ tool: "google_contacts_search", input: { query: "teacher", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "How does Google Drive work?" }), { steps: [] });
});
test("deterministic planner routes explicit Microsoft, Notion and Slack reads only", () => {
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Search Outlook for biology notes" }),
    { steps: [{ tool: "outlook_mail_search", input: { query: "biology notes", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Find files in OneDrive named chemistry" }),
    { steps: [{ tool: "onedrive_search", input: { query: "chemistry", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Search Notion for revision notes" }),
    { steps: [{ tool: "notion_search", input: { query: "revision notes", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Search Slack for project updates" }),
    { steps: [{ tool: "slack_search", input: { query: "project updates", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Show my Microsoft calendar events" }),
    { steps: [{ tool: "microsoft_calendar_events", input: { query: "upcoming events", maxResults: 5 } }] });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Explain how Slack works" }), { steps: [] });
});
