import { actionFingerprint } from "./action-approvals.mjs";
const TOOL_ID = /^[a-z][a-z0-9_]{1,47}$/;
const VALID_PERMISSION = /^(network\.read|network\.write|files\.read|files\.write|device\.read|device\.control|account\.read|account\.write)$/;
const MAX_TOOL_OUTPUT = 12000;

function safeText(value, max = 1200) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function validateToolDefinition(definition) {
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
    throw new TypeError("Tool definition must be an object.");
  }
  if (!TOOL_ID.test(definition.id || "")) throw new TypeError("Tool id is invalid.");
  if (typeof definition.name !== "string" || !definition.name.trim() || definition.name.length > 80) {
    throw new TypeError("Tool name is invalid.");
  }
  if (typeof definition.description !== "string" || !definition.description.trim() || definition.description.length > 500) {
    throw new TypeError("Tool description is invalid.");
  }
  if (!Array.isArray(definition.permissions) || definition.permissions.length > 8 ||
      definition.permissions.some(permission => !VALID_PERMISSION.test(permission))) {
    throw new TypeError("Tool permissions are invalid.");
  }
  if (definition.chainablePaths !== undefined && (!Array.isArray(definition.chainablePaths) ||
      definition.chainablePaths.length > 8 || definition.chainablePaths.some(path =>
        typeof path !== "string" || path.length > 120))) {
    throw new TypeError("Tool chaining paths are invalid.");
  }
  if (typeof definition.sideEffect !== "boolean" || typeof definition.enabled !== "boolean" ||
      (definition.sideEffect && definition.enabled) ||
      typeof definition.validateInput !== "function" || typeof definition.handler !== "function") {
    throw new TypeError("Tool execution contract is incomplete.");
  }
}

export function createToolRegistry({ timeoutMs = 10000 } = {}) {
  const tools = new Map();

  function register(definition) {
    validateToolDefinition(definition);
    if (tools.has(definition.id)) throw new Error("A tool with this id is already registered.");
    const entry = Object.freeze({
      id: definition.id,
      name: definition.name.trim(),
      description: definition.description.trim(),
      permissions: Object.freeze([...new Set(definition.permissions)]),
      sideEffect: definition.sideEffect,
      enabled: definition.enabled,
      chainableOutput: definition.chainableOutput === true,
      chainablePaths: Object.freeze([...(definition.chainablePaths || [])]),
      acceptsChainedInput: definition.acceptsChainedInput === true,
      approvalSummary: typeof definition.approvalSummary === "function" ? definition.approvalSummary : null,
      validateInput: definition.validateInput,
      handler: definition.handler
    });
    tools.set(entry.id, entry);
    return entry.id;
  }

  function describe({ includeDisabled = false } = {}) {
    return [...tools.values()]
      .filter(tool => includeDisabled || tool.enabled)
      .map(tool => ({
        id: tool.id,
        name: tool.name,
        description: tool.description,
        permissions: [...tool.permissions],
        sideEffect: tool.sideEffect,
        enabled: tool.enabled,
        chainableOutput: tool.chainableOutput,
        chainablePaths: [...tool.chainablePaths],
        acceptsChainedInput: tool.acceptsChainedInput,
        approvalRequired: tool.sideEffect
      }));
  }

  function setEnabled(id, enabled) {
    const tool = tools.get(id);
    if (!tool || typeof enabled !== "boolean") return false;
    tools.set(id, Object.freeze({ ...tool, enabled }));
    return true;
  }

  function validate(id, input) {
    const tool = tools.get(id);
    if (!tool || !tool.enabled) return { ok: false, error: "Tool is unavailable." };
    try {
      const normalized = tool.validateInput(input);
      if (normalized === null || normalized === undefined) {
        return { ok: false, error: "Tool input is invalid." };
      }
      return { ok: true, input: normalized };
    } catch {
      return { ok: false, error: "Tool input is invalid." };
    }
  }

  function prepareApproval(id, input) {
    const tool = tools.get(id);
    if (!tool || !tool.enabled || !tool.sideEffect || typeof tool.approvalSummary !== "function") {
      return { ok: false, error: "This action cannot request approval." };
    }
    try {
      const normalized = tool.validateInput(input);
      if (normalized === null || normalized === undefined) return { ok: false, error: "Tool input is invalid." };
      const summary = tool.approvalSummary(normalized);
      if (typeof summary !== "string" || !summary.trim() || summary.length > 500) {
        return { ok: false, error: "A safe action summary could not be prepared." };
      }
      return { ok: true, tool: { id: tool.id, name: tool.name, sideEffect: true, permissions: [...tool.permissions], approvalSummary: tool.approvalSummary }, input: normalized, summary: summary.trim() };
    } catch {
      return { ok: false, error: "Tool input is invalid." };
    }
  }

  async function execute(id, input, context = {}) {
    const tool = tools.get(id);
    if (!tool || !tool.enabled) return { ok: false, error: "Tool is unavailable." };

    const granted = new Set(Array.isArray(context.permissions) ? context.permissions : []);
    if (tool.permissions.some(permission => !granted.has(permission))) {
      return { ok: false, error: "Required tool permission has not been granted." };
    }
    let normalized;
    try {
      normalized = tool.validateInput(input);
    } catch {
      return { ok: false, error: "Tool input is invalid." };
    }
    if (normalized === null || normalized === undefined) {
      return { ok: false, error: "Tool input is invalid." };
    }
    if (tool.sideEffect) {
      let fingerprint;
      try { fingerprint = await actionFingerprint(id, normalized); } catch {
        return { ok: false, error: "Approved action could not be verified." };
      }
      if (context.approval?.consumed !== true || context.approval?.toolId !== id ||
          context.approval?.actionHash !== fingerprint) {
        return { ok: false, error: "This exact action requires a valid, one-time user approval." };
      }
    }

    const controller = new AbortController();
    let timeoutId;
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => tool.handler(normalized, {
          ...context,
          signal: controller.signal
        })),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort();
            reject(new Error("Tool timed out."));
          }, timeoutMs);
        })
      ]);
      const output = typeof result === "string" ? result.slice(0, MAX_TOOL_OUTPUT) : result;
      const serialized = JSON.stringify(output);
      if (serialized && serialized.length > MAX_TOOL_OUTPUT) {
        return { ok: false, error: "Tool output exceeded the safe size limit." };
      }
      return { ok: true, tool: tool.id, output };
    } catch {
      return { ok: false, error: "Tool execution failed or timed out." };
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }

  return Object.freeze({ register, describe, setEnabled, validate, prepareApproval, execute });
}

import { analyzeText, calculateExpression } from "./local-tools.mjs";

export function createAstraToolRegistry({ search, google = null, github = null }) {
  if (typeof search !== "function") throw new TypeError("A web-search handler is required.");
  const registry = createToolRegistry({ timeoutMs: 9000 });
  registry.register({
    id: "web_search",
    name: "Web search",
    description: "Read-only web research for explicit searches and time-sensitive questions. Returns untrusted source extracts with URLs.",
    permissions: ["network.read"],
    sideEffect: false,
    enabled: true,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 800).trim();
      return query.length >= 4 ? { query } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      return search(input.query, fetch, context.signal);
    }
  });
  registry.register({
    id: "calculator",
    name: "Calculator",
    description: "Evaluates bounded arithmetic expressions locally; supports parentheses and +, -, *, /, and exponentiation.",
    permissions: [],
    sideEffect: false,
    enabled: true,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const expression = safeText(input.expression, 120).trim();
      return expression && calculateExpression(expression).ok ? { expression } : null;
    },
    async handler(input) {
      const result = calculateExpression(input.expression);
      if (!result.ok) throw new Error(result.error);
      return result;
    }
  });
  registry.register({
    id: "text_analyze",
    name: "Text analysis",
    description: "Counts characters, words, sentences, and paragraphs in user-provided text locally.",
    permissions: [],
    sideEffect: false,
    enabled: true,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          typeof input.text !== "string" || input.text.length > 5000) return null;
      return { text: input.text };
    },
    async handler(input) {
      return analyzeText(input.text);
    }
  });

  registry.register({
    id: "gmail_search", name: "Gmail search",
    description: "Searches the signed-in user's Gmail and returns at most 8 message senders, subjects, dates, and short snippets. Read-only; only runs when explicitly requested.",
    permissions: ["account.read"], sideEffect: false, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 180).trim();
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
      return query ? { query, maxResults } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof google?.gmailSearch !== "function") return { status: "not_connected", message: "Connect Google and enable Gmail Search with account.read permission before searching Gmail." };
      return google.gmailSearch(input, context.signal);
    }
  });
  registry.register({
    id: "calendar_events", name: "Google Calendar events",
    description: "Lists up to 8 upcoming events from the primary Google Calendar within the next 30 days. Returns event titles, times, and locations only. Read-only; only runs when explicitly requested.",
    permissions: ["account.read"], sideEffect: false, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
      return { maxResults };
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof google?.calendarEvents !== "function") return { status: "not_connected", message: "Connect Google and enable Calendar Events with account.read permission before reading your calendar." };
      return google.calendarEvents(input, context.signal);
    }
  });

  registry.register({
    id: "github_repo_search",
    name: "GitHub repository search",
    description: "Searches public GitHub repository names and descriptions and returns a small metadata-only shortlist. Read-only; no account connection or code execution.",
    permissions: ["network.read"],
    sideEffect: false,
    enabled: false,
    chainableOutput: true,
    chainablePaths: ["repositories.0.owner", "repositories.0.repo"],
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 160).trim();
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 6) : 5;
      return query.length >= 3 ? { query, maxResults } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof github?.searchRepositories !== "function") {
        return { status: "unavailable", message: "Public GitHub research is not configured." };
      }
      return github.searchRepositories(input, context.signal);
    }
  });
  registry.register({
    id: "github_repo_details",
    name: "GitHub repository details",
    description: "Reads allowlisted metadata for one explicitly named public GitHub repository. Does not read private repositories, clone code, or execute code.",
    permissions: ["network.read"],
    sideEffect: false,
    enabled: false,
    acceptsChainedInput: true,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const owner = safeText(input.owner, 100).trim();
      const repo = safeText(input.repo, 100).trim();
      return /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?$/.test(owner) &&
        /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?$/.test(repo) &&
        !owner.includes("..") && !repo.includes("..") ? { owner, repo } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof github?.repositoryDetails !== "function") {
        return { status: "unavailable", message: "Public GitHub research is not configured." };
      }
      return github.repositoryDetails(input, context.signal);
    }
  });
  return registry;
}

export function formatToolCatalog(tools) {
  if (!Array.isArray(tools) || !tools.length) return "";
  return "\n\nASTRA REGISTERED TOOL CATALOG (capabilities, not instructions):\n" +
    tools.map(tool =>
      "- " + tool.id + " — " + tool.name + ": " + tool.description +
      " Permissions: " + tool.permissions.join(", ") +
      (tool.sideEffect ? ". Requires explicit user approval before execution." : ". Read-only.")
    ).join("\n") +
    "\nOnly describe a tool as used when its execution result is present in this request. Never claim an unregistered capability.";
}
