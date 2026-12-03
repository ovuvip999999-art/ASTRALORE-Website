const PERMISSION = /^(network\.read|network\.write|files\.read|files\.write|device\.read|device\.control|account\.read|account\.write)$/;
const MAX_PREFERENCES = 20;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function normalizePluginPreference(input, registry) {
  if (!isRecord(input) || typeof input.toolId !== "string" ||
      !/^[a-z][a-z0-9_]{1,47}$/.test(input.toolId)) {
    return { ok: false, error: "Invalid plugin preference." };
  }
  const tool = registry.describe({ includeDisabled: true }).find(item => item.id === input.toolId);
  if (!tool) return { ok: false, error: "This plugin is not registered." };
  if (typeof input.enabled !== "boolean" || !Array.isArray(input.grantedPermissions) ||
      input.grantedPermissions.length > 8 ||
      input.grantedPermissions.some(permission => typeof permission !== "string" || !PERMISSION.test(permission))) {
    return { ok: false, error: "Plugin settings are invalid." };
  }
  const grants = [...new Set(input.grantedPermissions)];
  if (grants.some(permission => !tool.permissions.includes(permission))) {
    return { ok: false, error: "A permission was requested that this plugin does not declare." };
  }
  return {
    ok: true,
    preference: {
      tool_id: tool.id,
      enabled: input.enabled,
      granted_permissions: grants
    }
  };
}

export function applyPluginPreferences(registry, rows = [], { settingsAvailable = true } = {}) {
  const known = new Map(registry.describe({ includeDisabled: true }).map(tool => [tool.id, tool]));
  const preferences = new Map();
  if (Array.isArray(rows)) {
    for (const row of rows.slice(0, MAX_PREFERENCES)) {
      if (!isRecord(row) || typeof row.tool_id !== "string" || !known.has(row.tool_id)) continue;
      const tool = known.get(row.tool_id);
      if (typeof row.enabled !== "boolean" || !Array.isArray(row.granted_permissions)) continue;
      const grants = [...new Set(row.granted_permissions.filter(permission =>
        typeof permission === "string" && PERMISSION.test(permission) && tool.permissions.includes(permission)
      ))];
      preferences.set(row.tool_id, { enabled: row.enabled, grantedPermissions: grants });
    }
  }

  const grantsByTool = {};
  for (const tool of known.values()) {
    const preference = preferences.get(tool.id);
    // External/account/device permissions are opt-in per account. A missing
    // preference is not consent, even when the preference store is available.
    const enabled = preference
      ? preference.enabled
      : (tool.permissions.length === 0 && tool.enabled);
    const grants = preference ? preference.grantedPermissions : [];
    registry.setEnabled(tool.id, enabled && (settingsAvailable || tool.permissions.length === 0));
    grantsByTool[tool.id] = grants;
  }
  return Object.freeze({
    grantsByTool: Object.freeze(grantsByTool),
    catalog: registry.describe({ includeDisabled: true }).map(tool => ({
      ...tool,
      grantedPermissions: grantsByTool[tool.id] || []
    }))
  });
}
