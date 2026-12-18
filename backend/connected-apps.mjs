const PROVIDERS = Object.freeze([
  Object.freeze({
    id: "google",
    name: "Google",
    description: "Google account connection for read access plus separately granted Gmail draft and Calendar event creation.",
    services: Object.freeze(["gmail", "google_calendar"]),
    permissions: Object.freeze(["account.read", "account.write", "network.read"]),
    status: "oauth2"
  }),
  Object.freeze({
    id: "github",
    name: "GitHub",
    description: "GitHub account connection for private repository reads and approval-gated issue creation and comments.",
    services: Object.freeze(["github_profile", "github_repositories", "github_issues"]),
    permissions: Object.freeze(["account.read", "network.read", "account.write", "network.write"]),
    status: "oauth2"
  })
]);

const VALID_PROVIDER = /^[a-z][a-z0-9_]{1,31}$/;
const VALID_PERMISSION = /^(network\\.(read|write)|files\\.read|account\\.(read|write))$/;
const MAX_CONNECTIONS = 30;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function listConnectedAppProviders() {
  return PROVIDERS.map(provider => ({
    ...provider,
    services: [...provider.services],
    permissions: [...provider.permissions]
  }));
}

export function normalizeConnectionRecord(input) {
  if (!isRecord(input) ||
      typeof input.providerId !== "string" ||
      !VALID_PROVIDER.test(input.providerId) ||
      typeof input.externalAccountId !== "string" ||
      input.externalAccountId.length < 1 ||
      input.externalAccountId.length > 180 ||
      typeof input.accountLabel !== "string" ||
      input.accountLabel.trim().length < 1 ||
      input.accountLabel.length > 160 ||
      !Array.isArray(input.grantedPermissions) ||
      input.grantedPermissions.length > 4 ||
      input.grantedPermissions.some(value => typeof value !== "string" || !VALID_PERMISSION.test(value))) {
    return { ok: false, error: "Invalid connected-app record." };
  }
  const provider = PROVIDERS.find(item => item.id === input.providerId);
  if (!provider) return { ok: false, error: "This connected-app provider is not registered." };
  const permissions = [...new Set(input.grantedPermissions)];
  if (permissions.some(permission => !provider.permissions.includes(permission))) {
    return { ok: false, error: "The provider does not declare the requested permission." };
  }
  return {
    ok: true,
    connection: {
      provider_id: provider.id,
      external_account_id: input.externalAccountId,
      account_label: input.accountLabel.trim(),
      granted_permissions: permissions,
      status: "connected"
    }
  };
}

export function sanitizeConnectionRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, MAX_CONNECTIONS).flatMap(row => {
    if (!isRecord(row) ||
        !PROVIDERS.some(provider => provider.id === row.provider_id) ||
        typeof row.id !== "string" ||
        typeof row.account_label !== "string" ||
        !["connected", "revoked", "error"].includes(row.status) ||
        !Array.isArray(row.granted_permissions)) return [];
    const provider = PROVIDERS.find(item => item.id === row.provider_id);
    const grants = [...new Set(row.granted_permissions.filter(permission =>
      typeof permission === "string" && VALID_PERMISSION.test(permission) &&
      provider.permissions.includes(permission)
    ))];
    return [{
      id: row.id,
      provider_id: provider.id,
      provider_name: provider.name,
      account_label: row.account_label.slice(0, 160),
      granted_permissions: grants,
      status: row.status,
      connected_at: typeof row.connected_at === "string" ? row.connected_at : null,
      revoked_at: typeof row.revoked_at === "string" ? row.revoked_at : null
    }];
  });
}

export function isKnownConnectedAppProvider(providerId) {
  return typeof providerId === "string" && PROVIDERS.some(provider => provider.id === providerId);
}
