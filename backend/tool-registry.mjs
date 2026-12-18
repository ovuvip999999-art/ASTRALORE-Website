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
  if (typeof definition.sideEffect !== "boolean" || typeof definition.enabled !== "boolean" ||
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
      inputDescription: safeText(definition.inputDescription, 1000),
      permissions: Object.freeze([...new Set(definition.permissions)]),
      sideEffect: definition.sideEffect,
      enabled: definition.enabled,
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
        inputDescription: tool.inputDescription,
        permissions: [...tool.permissions],
        sideEffect: tool.sideEffect,
        enabled: tool.enabled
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

  async function execute(id, input, context = {}) {
    const tool = tools.get(id);
    if (!tool || !tool.enabled) return { ok: false, error: "Tool is unavailable." };
    if (tool.sideEffect && context.approved !== true) {
      return { ok: false, error: "This tool requires explicit user approval." };
    }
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

  return Object.freeze({ register, describe, setEnabled, validate, execute });
}

import { analyzeText, calculateExpression } from "./local-tools.mjs";

export function createAstraToolRegistry({ search, google = null, github = null, developer = null, research = null }) {
  if (typeof search !== "function") throw new TypeError("A web-search handler is required.");
  // Public research providers can respond more slowly than local tools; allow a bounded 20-second window.
  const registry = createToolRegistry({ timeoutMs: 20000 });
  registry.register({
    id: "web_search",
    name: "Web search",
    description: "Read-only web research for explicit searches and time-sensitive questions. Returns untrusted source extracts with URLs.",
      inputDescription: '{ "query": "string (required, 4-800 characters)" }',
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
      inputDescription: '{ "expression": "bounded arithmetic expression (required)" }',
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
      inputDescription: '{ "text": "string (required, max 5000 characters)" }',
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
    id: "gmail_create_draft", name: "Create Gmail draft",
    description: "Creates an email draft only; it never sends the message. Requires account.write and explicit confirmation in the agent runtime.",
    permissions: ["account.write"], sideEffect: true, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const to = safeText(input.to, 254).trim(), subject = safeText(input.subject, 180).trim(), body = safeText(input.body, 8000);
      return to && subject && body.trim() ? { to, subject, body } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof google?.gmailCreateDraft !== "function") return { status: "not_connected", message: "Connect Google and grant account.write to create Gmail drafts." };
      return google.gmailCreateDraft(input, context.signal);
    }
  });
  registry.register({
    id: "calendar_create_event", name: "Create Google Calendar event",
    description: "Creates an event without inviting guests. Requires account.write and explicit confirmation in the agent runtime.",
    permissions: ["account.write"], sideEffect: true, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          typeof input.summary !== "string" || typeof input.startDateTime !== "string" || typeof input.endDateTime !== "string") return null;
      const summary = safeText(input.summary, 180).trim(), startDateTime = safeText(input.startDateTime, 64).trim();
      const endDateTime = safeText(input.endDateTime, 64).trim(), description = safeText(input.description, 2000);
      const location = safeText(input.location, 200);
      return summary && startDateTime && endDateTime ? { summary, startDateTime, endDateTime, description, location } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof google?.calendarCreateEvent !== "function") return { status: "not_connected", message: "Connect Google and grant account.write to create Calendar events." };
      return google.calendarCreateEvent(input, context.signal);
    }
  });
  registry.register({
    id: "github_repo_search",
    name: "GitHub repository search",
    description: "Searches public GitHub repository names and descriptions and returns a small metadata-only shortlist. Read-only; no account connection or code execution.",
      inputDescription: '{ "query": "string (required)", "maxResults": "integer 1-6 (optional)" }',
    permissions: ["network.read"],
    sideEffect: false,
    enabled: false,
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
      inputDescription: '{ "owner": "GitHub owner (required)", "repo": "repository name (required)" }',
    permissions: ["network.read"],
    sideEffect: false,
    enabled: false,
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
  registry.register({
    id: "npm_package_search", name: "npm package search",
    description: "Searches public npm package metadata including name, version, description and keywords. Read-only; no package installation or code execution.",
      inputDescription: '{ "query": "string (required)", "maxResults": "integer 1-5 (optional)" }',
    permissions: ["network.read"], sideEffect: false, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 160).trim();
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 5) : 5;
      return query.length >= 2 ? { query, maxResults } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof developer?.searchNpmPackages !== "function") return { status: "unavailable", message: "npm package search is not configured." };
      return developer.searchNpmPackages(input, context.signal);
    }
  });
  registry.register({
    id: "gitlab_project_search", name: "GitLab public project search",
    description: "Searches public GitLab project metadata. Read-only; no private projects, repository cloning, or code execution.",
      inputDescription: '{ "query": "string (required)", "maxResults": "integer 1-5 (optional)" }',
    permissions: ["network.read"], sideEffect: false, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 160).trim();
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 5) : 5;
      return query.length >= 2 ? { query, maxResults } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof developer?.searchGitlabProjects !== "function") return { status: "unavailable", message: "GitLab public project search is not configured." };
      return developer.searchGitlabProjects(input, context.signal);
    }
  });

  const researchTools = [
    ["arxiv_paper_search", "arXiv paper search", "Searches academic papers and abstracts from the public arXiv API." , "searchArxivPapers"],
    ["huggingface_model_search", "Hugging Face model search", "Searches public Hugging Face model cards and metadata; does not download or run models.", "searchHuggingFaceModels"],
    ["huggingface_dataset_search", "Hugging Face dataset search", "Searches public Hugging Face dataset cards and metadata; does not download datasets.", "searchHuggingFaceDatasets"],
    ["huggingface_model_card_analyze", "Hugging Face model-card analysis", "Analyzes public model-card metadata for architecture, inputs, outputs, inference requirements, license, access and evidence for 3D structure prediction; does not download or execute models.", "analyzeHuggingFaceModelCard"]
  ];
  for (const [id, name, description, handlerName] of researchTools) {
    registry.register({
      id, name, description, inputDescription: id === "huggingface_model_card_analyze" ? '{ "modelId": "owner/model (required)" }' : '{ "query": "string (required)", "maxResults": "integer 1-5 (optional)" }', permissions: ["network.read"], sideEffect: false, enabled: false,
      validateInput(input) {
        if (!input || typeof input !== "object" || Array.isArray(input)) return null;
        if (id === "huggingface_model_card_analyze") {
          const modelId = safeText(input.modelId, 180).trim();
          const parts = modelId.split("/");
          return parts.length === 2 && parts.every(part => /^[A-Za-z0-9_.-]+$/.test(part)) && !modelId.includes("..") ? { modelId } : null;
        }
        const query = safeText(input.query, 160).trim();
        const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 5) : 5;
        return query.length >= 2 ? { query, maxResults } : null;
      },
      async handler(input, context) {
        if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
        if (typeof research?.[handlerName] !== "function") return { status: "unavailable", message: name + " is not configured." };
        return research[handlerName](input, context.signal);
      }
    });
  }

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
