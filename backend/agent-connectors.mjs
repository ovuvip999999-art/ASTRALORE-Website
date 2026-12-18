const CONNECTOR_ID = /^[a-z][a-z0-9_-]{1,47}$/;

function assertConnector(connector) {
  if (!connector || typeof connector !== "object" ||
      !CONNECTOR_ID.test(connector.id || "") ||
      typeof connector.register !== "function") {
    throw new TypeError("Agent connector must declare a valid id and register function.");
  }
}

/**
 * Loads provider adapters through one provider-independent contract.
 * Adapters receive the shared action registry and their runtime context;
 * the registry remains responsible for permissions, validation and execution.
 */
export function registerAgentConnectors(registry, connectors, context = {}) {
  if (!registry || typeof registry.register !== "function" ||
      typeof registry.describe !== "function" || !Array.isArray(connectors) ||
      connectors.length > 40) {
    throw new TypeError("Agent connector registry configuration is invalid.");
  }
  const seen = new Set();
  const registered = [];
  for (const connector of connectors) {
    assertConnector(connector);
    if (seen.has(connector.id)) throw new Error("Duplicate agent connector id.");
    seen.add(connector.id);
    const before = new Set(registry.describe({ includeDisabled: true }).map(action => action.id));
    connector.register(registry, context);
    const added = registry.describe({ includeDisabled: true }).filter(action => !before.has(action.id));
    if (!added.length || added.some(action => action.appId !== connector.id)) {
      throw new Error("Connector registered no actions or registered actions outside its provider namespace.");
    }
    registered.push(Object.freeze({
      id: connector.id,
      actionIds: Object.freeze(added.map(action => action.id))
    }));
  }
  return Object.freeze(registered);
}
