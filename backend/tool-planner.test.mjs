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

test("automatically selects public GitHub research for open-source discovery without requiring GitHub wording", () => {
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Find open-source tools for evaluating machine-learning models"
  }), { steps: [
    { tool: "github_repo_search", input: { query: "evaluating machine-learning models", maxResults: 5 } }
  ] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Recommend open-source libraries for parsing PDFs in JavaScript"
  }), { steps: [
    { tool: "github_repo_search", input: { query: "parsing PDFs in JavaScript", maxResults: 5 } }
  ] });
});

test("does not select private account tools for general productivity or library questions", () => {
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Recommend a JavaScript date formatting library"
  }), { steps: [] });
  assert.deepEqual(createDeterministicToolPlan({
    searchRequested: false,
    query: "Help me write an email to my teacher"
  }), { steps: [] });
});

test("automatically routes explicit npm and public GitLab discovery to the matching plugin", () => {
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Find npm packages for PDF parsing in JavaScript" }), {
    steps: [{ tool: "npm_package_search", input: { query: "PDF parsing in JavaScript", maxResults: 5 } }]
  });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Search public GitLab projects for astronomy education" }), {
    steps: [{ tool: "gitlab_project_search", input: { query: "astronomy education", maxResults: 5 } }]
  });
});


test("automatically routes arXiv papers and Hugging Face model or dataset discovery", () => {
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Find arXiv papers about protein structure prediction" }), {
    steps: [{ tool: "arxiv_paper_search", input: { query: "protein structure prediction", maxResults: 5 } }]
  });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Find Hugging Face models for image classification" }), {
    steps: [{ tool: "huggingface_model_search", input: { query: "image classification", maxResults: 5 } }]
  });
  assert.deepEqual(createDeterministicToolPlan({ searchRequested: false, query: "Search Hugging Face datasets for medical imaging" }), {
    steps: [{ tool: "huggingface_dataset_search", input: { query: "medical imaging", maxResults: 5 } }]
  });
});


test("supports bounded scalar hand-off from an earlier public tool result", async () => {
  const registry = createToolRegistry();
  let received = "";
  registry.register({
    id: "arxiv_paper_search", name: "arXiv", description: "Paper search",
    permissions: ["network.read"], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.query === "string" && input.query.length > 1 ? { query: input.query } : null,
    handler: async () => ({ papers: [{ title: "A verified paper title" }] })
  });
  registry.register({
    id: "huggingface_model_search", name: "Hugging Face", description: "Model search",
    permissions: ["network.read"], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.query === "string" && input.query.length > 1 ? { query: input.query } : null,
    handler: async input => { received = input.query; return { models: [] }; }
  });
  const plan = { steps: [
    { tool: "arxiv_paper_search", input: { query: "protein folding" } },
    { tool: "huggingface_model_search", input: { query: { $result: { step: 0, path: ["papers", 0, "title"] } } } }
  ] };
  const result = await executeToolPlan(plan, registry, { permissions: ["network.read"] });
  assert.equal(result.ok, true);
  assert.equal(received, "A verified paper title");
  assert.equal(result.results.length, 2);
});

test("rejects forward, missing, object, oversized and unsafe result references", async () => {
  const registry = createToolRegistry();
  let secondCalls = 0;
  registry.register({
    id: "web_search", name: "Search", description: "Search",
    permissions: ["network.read"], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.query === "string" && input.query.length > 1 ? input : null,
    handler: async () => ({ results: [{ title: "ok" }], nested: { object: { value: "x" } }, large: "x".repeat(501) })
  });
  registry.register({
    id: "next_search", name: "Next", description: "Next",
    permissions: ["network.read"], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.query === "string" && input.query.length > 1 ? input : null,
    handler: async () => { secondCalls++; return {}; }
  });
  const invalid = [
    { step: 1, path: ["results", 0, "title"] },
    { step: 0, path: ["missing"] },
    { step: 0, path: ["nested", "object"] },
    { step: 0, path: ["large"] },
    { step: 0, path: ["__proto__"] }
  ];
  for (const reference of invalid) {
    const result = await executeToolPlan({ steps: [
      { tool: "web_search", input: { query: "first search" } },
      { tool: "next_search", input: { query: { $result: reference } } }
    ] }, registry, { permissions: ["network.read"] });
    assert.equal(result.ok, false);
  }
  assert.equal(secondCalls, 0);
});

test("private Gmail and Calendar results cannot be passed to another tool", async () => {
  const registry = createToolRegistry();
  registry.register({
    id: "gmail_search", name: "Gmail", description: "Private mail",
    permissions: ["account.read"], sideEffect: false, enabled: true,
    validateInput: input => input && typeof input.query === "string" ? input : null,
    handler: async () => ({ messages: [{ subject: "Private subject" }] })
  });
  registry.register({
    id: "next_search", name: "Next", description: "Next",
    permissions: ["network.read"], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.query === "string" ? input : null,
    handler: async () => ({})
  });
  const result = await executeToolPlan({ steps: [
    { tool: "gmail_search", input: { query: "from:teacher" } },
    { tool: "next_search", input: { query: { $result: { step: 0, path: ["messages", 0, "subject"] } } } }
  ] }, registry, { permissionsForTool: id => id === "gmail_search" ? ["account.read"] : ["network.read"] });
  assert.equal(result.ok, false);
  assert.equal(result.results.length, 2);
});

test("planner can select multiple distinct research providers for one request", () => {
  const plan = createDeterministicToolPlan({
    searchRequested: false,
    query: "Find arXiv papers about protein folding and Hugging Face models for protein folding"
  });
  assert.deepEqual(plan.steps.map(step => step.tool), ["arxiv_paper_search", "huggingface_model_search"]);
});

test("model-assisted planner permits only earlier-step scalar result references", async () => {
  const { registry } = registryWithTools();
  registry.register({
    id: "npm_package_search", name: "npm", description: "Package search",
    permissions: ["network.read"], sideEffect: false, enabled: true,
    validateInput: input => typeof input?.query === "string" && input.query.length > 1 ? input : null,
    handler: async () => ({ packages: [] })
  });
  const fallback = { steps: [
    { tool: "web_search", input: { query: "research topic" } },
    { tool: "npm_package_search", input: { query: "follow-up topic" } }
  ] };
  const planned = await createModelAssistedToolPlan({
    query: "Research this and refine the second search from the first result",
    candidatePlan: fallback,
    registry,
    generate: async prompt => {
      assert.match(prompt, /earlier public tool result/);
      return JSON.stringify({ steps: [
        { tool: "web_search", input: { query: "research topic" } },
        { tool: "npm_package_search", input: { query: { $result: { step: 0, path: ["results", 0, "title"] } } } }
      ] });
    }
  });
  assert.equal(typeof planned.steps[1].input.query, "object");
});


test("deterministically chains arXiv paper titles into Hugging Face follow-up searches", () => {
  const plan = createDeterministicToolPlan({
    searchRequested: false,
    query: "Find arXiv papers about protein folding and then find Hugging Face models based on the first paper"
  });
  assert.deepEqual(plan.steps, [
    { tool: "arxiv_paper_search", input: { query: "protein folding", maxResults: 5 } },
    { tool: "huggingface_model_search", input: {
      query: { $result: { step: 0, path: ["papers", 0, "title"] } },
      maxResults: 5
    } }
  ]);
});

test("does not chain research providers unless the user asks for a follow-up based on the first paper", () => {
  const plan = createDeterministicToolPlan({
    searchRequested: false,
    query: "Find arXiv papers about protein folding and Hugging Face models for protein folding"
  });
  assert.equal(typeof plan.steps[1].input.query, "string");
});


test("deterministically selects model-card analysis for an explicitly named Hugging Face model", () => {
  const plan = createDeterministicToolPlan({
    searchRequested: false,
    query: "Analyze the Hugging Face model card for biohub/ESMFold2"
  });
  assert.deepEqual(plan.steps, [
    { tool: "huggingface_model_card_analyze", input: { modelId: "biohub/ESMFold2" } }
  ]);
});


test("emits start and completion callbacks around each actual tool execution", async () => {
  const { registry } = registryWithTools();
  const events = [];
  const result = await executeToolPlan({
    steps: [{ tool: "web_search", input: { query: "astronomy news" } }]
  }, registry, {
    permissions: ["network.read"],
    onStep: async event => { events.push(event); }
  });
  assert.equal(result.ok, true);
  assert.deepEqual(events.map(event => ({
    tool: event.tool,
    status: event.status,
    stepIndex: event.stepIndex,
    totalSteps: event.totalSteps
  })), [
    { tool: "web_search", status: "started", stepIndex: 0, totalSteps: 1 },
    { tool: "web_search", status: "succeeded", stepIndex: 0, totalSteps: 1 }
  ]);
});
