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

export function createAstraToolRegistry({ search, google = null, github = null, external = null }) {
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
    id: "google_maps_search",
    name: "Google Maps search",
    description: "Creates a Google Maps search or directions link for a place the user explicitly names. Does not access account data or require a Maps API key.",
    permissions: [],
    sideEffect: false,
    enabled: true,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 240).trim();
      const mode = input.mode === "directions" ? "directions" : "search";
      return query.length >= 2 ? { query, mode } : null;
    },
    async handler(input) {
      const url = new URL(input.mode === "directions"
        ? "https://www.google.com/maps/dir/"
        : "https://www.google.com/maps/search/");
      url.search = new URLSearchParams(input.mode === "directions"
        ? { api: "1", destination: input.query }
        : { api: "1", query: input.query }).toString();
      return {
        provider: "Google Maps",
        action: input.mode,
        query: input.query,
        url: url.toString(),
        accountConnectionRequired: false
      };
    }
  });


  registry.register({
    id: "google_drive_search", name: "Google Drive file search",
    description: "Searches the signed-in user's Google Drive file names and returns at most 8 metadata records and links. It does not download or edit files.",
    permissions: ["files.read"], sideEffect: false, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 120).trim();
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
      return query.length >= 2 ? { query, maxResults } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof google?.driveSearch !== "function") return { status: "not_connected", message: "Connect Google and grant the Google Drive read-only permission first." };
      return google.driveSearch(input, context.signal);
    }
  });
  registry.register({
    id: "google_contacts_search", name: "Google Contacts search",
    description: "Searches the signed-in user's Google Contacts and returns at most 8 matching names, email addresses, and organizations. Read-only; only runs when explicitly requested.",
    permissions: ["account.read"], sideEffect: false, enabled: false,
    validateInput(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      const query = safeText(input.query, 120).trim();
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
      return query.length >= 2 ? { query, maxResults } : null;
    },
    async handler(input, context) {
      if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
      if (typeof google?.contactsSearch !== "function") return { status: "not_connected", message: "Connect Google and grant the Google Contacts read-only permission first." };
      return google.contactsSearch(input, context.signal);
    }
  });


  const externalToolDefinitions = [
    { id: "outlook_mail_search", name: "Outlook mail search", permission: "account.read", description: "Searches the signed-in user's Outlook mail and returns a small safe message preview.", handler: (input, signal) => external?.outlookMailSearch?.(input, signal) },
    { id: "microsoft_calendar_events", name: "Microsoft Calendar events", permission: "account.read", description: "Lists a bounded date range of events from the signed-in Microsoft Calendar.", handler: (input, signal) => external?.microsoftCalendarEvents?.(input, signal) },
    { id: "onedrive_search", name: "OneDrive file search", permission: "files.read", description: "Searches the signed-in user's OneDrive and returns file metadata and links only.", handler: (input, signal) => external?.oneDriveSearch?.(input, signal) },
    { id: "notion_search", name: "Notion workspace search", permission: "files.read", description: "Searches pages in the signed-in Notion workspace; it does not edit pages.", handler: (input, signal) => external?.notionSearch?.(input, signal) },
    { id: "slack_search", name: "Slack message search", permission: "account.read", description: "Searches messages in the signed-in Slack workspace using the user-approved search scope.", handler: (input, signal) => external?.slackSearch?.(input, signal) }
  ];
  for (const definition of externalToolDefinitions) {
    registry.register({
      id: definition.id, name: definition.name, description: definition.description,
      permissions: [definition.permission], sideEffect: false, enabled: false,
      validateInput(input) {
        if (!input || typeof input !== "object" || Array.isArray(input)) return null;
        const query = safeText(input.query, 120).trim();
        const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
        return query.length >= 2 ? { query, maxResults } : null;
      },
      async handler(input, context) {
        if (context.signal?.aborted) throw new Error("Tool execution was cancelled.");
        const result = await definition.handler(input, context.signal);
        if (!result) return { status: "not_connected", message: "Connect the provider and grant its read-only permission in ASTRA Connected Apps." };
        return result;
      }
    });
  }

  registry.register({
    id: "github_repo_search",
    name: "GitHub repository search",
    description: "Searches public GitHub repository names and descriptions and returns a small metadata-only shortlist. Read-only; no account connection or code execution.",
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
