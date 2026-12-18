const ID = /^[a-z][a-z0-9_-]{1,47}$/;
const OPERATIONS = ["start", "status", "disconnect"];

export function createAgentConnectionRegistry() {
  const providers = new Map();
  function register(provider) {
    if (!provider || !ID.test(provider.id || "") ||
        typeof provider.name !== "string" || !provider.name.trim() ||
        typeof provider.description !== "string" ||
        !["oauth2", "api_key", "mcp", "none"].includes(provider.authType) ||
        !["productivity", "development", "storage", "communication", "research", "other"].includes(provider.category) ||
        !provider.handlers || typeof provider.handlers !== "object" ||
        Object.keys(provider.handlers).some(key => !OPERATIONS.includes(key) || typeof provider.handlers[key] !== "function")) {
      throw new TypeError("Agent connection provider definition is invalid.");
    }
    if (providers.has(provider.id)) throw new Error("Connection provider is already registered.");
    providers.set(provider.id, Object.freeze({
      id: provider.id, name: provider.name.trim().slice(0, 80),
      description: provider.description.trim().slice(0, 300),
      authType: provider.authType, category: provider.category,
      authorizationOrigins: Object.freeze(Array.isArray(provider.authorizationOrigins) ? provider.authorizationOrigins.filter(value => typeof value === "string" && /^https:\/\/[a-z0-9.-]+(?::443)?$/i.test(value)).slice(0, 8) : []),\n      handlers: Object.freeze({ ...provider.handlers })
    }));
    return provider.id;
  }
  function describe() {
    return [...providers.values()].map(({ handlers, ...provider }) => ({
      ...provider,
      connectionSupported: ["start", "status", "disconnect"].every(key => typeof handlers[key] === "function")
    }));
  }
  async function run(providerId, operation, context) {
    if (!ID.test(providerId || "") || !OPERATIONS.includes(operation)) return { ok: false, status: 400, error: "Invalid connection operation." };
    const provider = providers.get(providerId);
    if (!provider) return { ok: false, status: 404, error: "This connector has no registered connection adapter." };
    const handler = provider.handlers[operation];
    if (typeof handler !== "function") return { ok: false, status: 501, error: "This connector does not support that connection operation." };
    try {
      const response = await handler(context);
      if (!(response instanceof Response)) return { ok: false, status: 502, error: "Connection adapter returned an invalid response." };
      return { ok: true, response };
    } catch { return { ok: false, status: 503, error: "Connection operation failed safely." }; }
  }
  return Object.freeze({ register, describe, run });
}
