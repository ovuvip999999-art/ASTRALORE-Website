const ID = /^[a-z][a-z0-9_-]{1,47}$/;
const MAX_CONNECTORS = 40;
const MAX_ACTIONS_PER_CONNECTOR = 80;

/**
 * Produces the single safe, provider-neutral catalog consumed by ASTRA's
 * marketplace and agent planner. Runtime handlers and credentials never leave
 * the server; only descriptive metadata and the user's connection state do.
 */
export function buildAgentConnectorCatalog({ connectors, actions = [], connections = [] } = {}) {
  if (!Array.isArray(connectors) || connectors.length > MAX_CONNECTORS ||
      !Array.isArray(actions) || !Array.isArray(connections)) {
    throw new TypeError("Connector catalog input is invalid.");
  }
  const connectionByProvider = new Map();
  for (const item of connections) {
    if (!item || !ID.test(item.providerId || "")) continue;
    connectionByProvider.set(item.providerId, {
      connected: item.connected === true,
      accountLabel: typeof item.accountLabel === "string" ? item.accountLabel.slice(0, 180) : null,
      status: item.connected === true ? "connected" : "disconnected"
    });
  }
  const seen = new Set();
  return connectors.map(connector => {
    if (!connector || !ID.test(connector.id || "") || seen.has(connector.id)) {
      throw new TypeError("Connector catalog contains an invalid or duplicate provider.");
    }
    seen.add(connector.id);
    const name = typeof connector.name === "string" && connector.name.trim()
      ? connector.name.trim().slice(0, 80) : connector.id;
    const providerActions = actions.filter(action => action?.appId === connector.id).slice(0, MAX_ACTIONS_PER_CONNECTOR);
    const connection = connectionByProvider.get(connector.id) || { connected: false, accountLabel: null, status: "disconnected" };
    return Object.freeze({
      id: connector.id,
      name,
      description: typeof connector.description === "string" ? connector.description.slice(0, 300) : "",
      category: typeof connector.category === "string" ? connector.category.slice(0, 48) : "productivity",
      authType: ["oauth2", "api_key", "mcp", "none"].includes(connector.authType) ? connector.authType : "none",\n      authorizationOrigins: Array.isArray(connector.authorizationOrigins) ? connector.authorizationOrigins.slice(0, 8) : [],
      connectionSupported: connector.connectionSupported === true,
      connectionRequired: providerActions.some(action => action.connectionRequired === true),
      connection: Object.freeze(connection),
      actions: Object.freeze(providerActions.map(action => Object.freeze({
        id: action.id, name: action.name, description: action.description,
        permissions: [...(action.permissions || [])], enabled: action.enabled === true,
        sideEffect: action.sideEffect === true
      })))
    });
  });
}
