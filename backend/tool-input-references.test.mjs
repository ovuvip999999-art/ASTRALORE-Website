import test from "node:test";
import assert from "node:assert/strict";
import { createToolRegistry } from "./tool-registry.mjs";
import {
  createDeterministicToolPlan,
  executeToolPlan,
  validateToolPlan
} from "./tool-planner.mjs";

function chainedRegistry({ privateSource = false, accepts = true, missingOutput = false } = {}) {
  const registry = createToolRegistry();
  let inspected = null;
  registry.register({
    id: "public_search",
    name: "Public search",
    description: "Returns a public metadata record.",
    permissions: [],
    sideEffect: false,
    enabled: true,
    chainableOutput: !privateSource,
    chainablePaths: ["repositories.0.owner", "repositories.0.repo"],
    validateInput: input => typeof input?.query === "string" ? { query: input.query } : null,
    handler: async () => missingOutput
      ? { status: "unavailable", repositories: [] }
      : { status: "available", repositories: [{ owner: "open-science", repo: "astro-tools" }] }
  });
  registry.register({
    id: "public_details",
    name: "Public details",
    description: "Inspects one public metadata record.",
    permissions: [],
    sideEffect: false,
    enabled: true,
    acceptsChainedInput: accepts,
    validateInput: input => typeof input?.owner === "string" && typeof input?.repo === "string"
      ? { owner: input.owner, repo: input.repo }
      : null,
    handler: async input => {
      inspected = input;
      return { status: "available", repository: input };
    }
  });
  return { registry, getInspected: () => inspected };
}

const chainedPlan = {
  steps: [
    { tool: "public_search", input: { query: "astronomy tools" } },
    {
      tool: "public_details",
      input: {
        owner: { $from: { step: 0, path: "repositories.0.owner" } },
        repo: { $from: { step: 0, path: "repositories.0.repo" } }
      }
    }
  ]
};

test("passes only bounded scalar fields from an earlier public result into the next tool", async () => {
  const { registry, getInspected } = chainedRegistry();
  const validation = validateToolPlan(chainedPlan, registry);
  assert.equal(validation.ok, true);
  const result = await executeToolPlan(chainedPlan, registry);
  assert.equal(result.ok, true);
  assert.deepEqual(getInspected(), { owner: "open-science", repo: "astro-tools" });
  assert.equal(result.results.length, 2);
});

test("rejects references from private or non-chainable source tools", () => {
  const { registry } = chainedRegistry({ privateSource: true });
  assert.equal(validateToolPlan(chainedPlan, registry).ok, false);
});

test("rejects destinations that do not explicitly accept chained input", () => {
  const { registry } = chainedRegistry({ accepts: false });
  assert.equal(validateToolPlan(chainedPlan, registry).ok, false);
});

test("rejects forward references, unsafe object paths and malformed reference objects", () => {
  const { registry } = chainedRegistry();
  const forward = {
    steps: [
      { tool: "public_details", input: { owner: { $from: { step: 1, path: "repositories.0.owner" } }, repo: "x" } },
      { tool: "public_search", input: { query: "astronomy tools" } }
    ]
  };
  const prototypePath = {
    steps: [
      { tool: "public_search", input: { query: "astronomy tools" } },
      { tool: "public_details", input: { owner: { $from: { step: 0, path: "repositories.0.__proto__" } }, repo: "x" } }
    ]
  };
  const malformed = {
    steps: [
      { tool: "public_search", input: { query: "astronomy tools" } },
      { tool: "public_details", input: { owner: { $from: { step: 0, path: "repositories.0.owner", extra: true } }, repo: "x" } }
    ]
  };
  assert.equal(validateToolPlan(forward, registry).ok, false);
  assert.equal(validateToolPlan(prototypePath, registry).ok, false);
  assert.equal(validateToolPlan(malformed, registry).ok, false);
});

test("stops before the next step when a referenced result field is missing", async () => {
  const { registry, getInspected } = chainedRegistry({ missingOutput: true });
  const result = await executeToolPlan(chainedPlan, registry);
  assert.equal(result.ok, false);
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].ok, true);
  assert.equal(result.results[1].ok, false);
  assert.equal(getInspected(), null);
});

test("deterministic GitHub intent creates a chain only when top-result inspection is explicit", () => {
  const plan = createDeterministicToolPlan({
    searchRequested: false,
    query: "Search GitHub repositories about astronomy education and inspect the top result"
  });
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.steps[0].tool, "github_repo_search");
  assert.equal(plan.steps[1].tool, "github_repo_details");
  assert.deepEqual(plan.steps[1].input.owner, { $from: { step: 0, path: "repositories.0.owner" } });
  assert.deepEqual(plan.steps[1].input.repo, { $from: { step: 0, path: "repositories.0.repo" } });
  assert.equal(createDeterministicToolPlan({
    searchRequested: false,
    query: "Search GitHub repositories about astronomy education"
  }).steps.length, 1);
});

test("rejects fields outside the source tool's explicit path allowlist", () => {
  const { registry } = chainedRegistry();
  const unapprovedPath = {
    steps: [
      { tool: "public_search", input: { query: "astronomy tools" } },
      {
        tool: "public_details",
        input: {
          owner: { $from: { step: 0, path: "repositories.0.description" } },
          repo: { $from: { step: 0, path: "repositories.0.repo" } }
        }
      }
    ]
  };
  assert.equal(validateToolPlan(unapprovedPath, registry).ok, false);
});
