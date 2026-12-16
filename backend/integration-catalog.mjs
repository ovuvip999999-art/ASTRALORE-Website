const PROVIDERS = Object.freeze([
  {
    id: "google",
    name: "Google",
    category: "productivity",
    auth: "oauth2",
    status: "available_when_configured",
    summary: "Google account services using user-approved OAuth scopes.",
    services: [
      { id: "gmail", name: "Gmail", status: "implemented_read_only", capabilities: ["search_messages"], permissions: ["account.read"] },
      { id: "google_calendar", name: "Google Calendar", status: "implemented_read_only", capabilities: ["list_events"], permissions: ["account.read"] },
      { id: "google_drive", name: "Google Drive", status: "implemented_read_only", capabilities: ["search_file_metadata"], permissions: ["files.read"] },
      { id: "google_contacts", name: "Google Contacts", status: "implemented_read_only", capabilities: ["search_contacts"], permissions: ["account.read"] }
    ]
  },
  {
    id: "google_maps",
    name: "Google Maps",
    category: "navigation",
    auth: "public_link",
    status: "available",
    summary: "Builds Maps search and directions links; no account access or API key.",
    services: [
      { id: "maps_search", name: "Place search", status: "implemented", capabilities: ["search_places"], permissions: [] },
      { id: "maps_directions", name: "Directions", status: "implemented", capabilities: ["open_directions"], permissions: [] }
    ]
  },
  {
    id: "github",
    name: "GitHub",
    category: "development",
    auth: "public_api",
    status: "available_public",
    summary: "Public repository discovery; private account access is not enabled.",
    services: [
      { id: "github_repositories", name: "Public repositories", status: "implemented_read_only", capabilities: ["search_public_repositories", "read_public_repository"], permissions: ["network.read"] }
    ]
  },
  {
    id: "microsoft",
    name: "Microsoft",
    category: "productivity",
    auth: "oauth2",
    status: "available_when_configured",
    summary: "Read-only Outlook, Calendar and OneDrive adapters. Requires Microsoft OAuth app configuration.",
    services: [
      { id: "outlook_mail", name: "Outlook", status: "implemented_read_only", capabilities: ["search_messages"], permissions: ["account.read"] },
      { id: "microsoft_calendar", name: "Outlook Calendar", status: "implemented_read_only", capabilities: ["list_events"], permissions: ["account.read"] },
      { id: "onedrive", name: "OneDrive", status: "implemented_read_only", capabilities: ["search_file_metadata"], permissions: ["files.read"] },
      { id: "teams", name: "Microsoft Teams", status: "planned", capabilities: [], permissions: ["account.read"] }
    ]
  },
  {
    id: "notion",
    name: "Notion",
    category: "productivity",
    auth: "oauth2",
    status: "available_when_configured",
    summary: "Read-only Notion workspace search after user authorization.",
    services: [{ id: "notion_workspace", name: "Notion workspace", status: "implemented_read_only", capabilities: ["search_pages"], permissions: ["files.read"] }]
  },
  {
    id: "slack",
    name: "Slack",
    category: "communication",
    auth: "oauth2",
    status: "available_when_configured",
    summary: "Read-only Slack message search after user authorization.",
    services: [{ id: "slack_workspace", name: "Slack workspace", status: "implemented_read_only", capabilities: ["search_messages"], permissions: ["account.read"] }]
  },
  {
    id: "openai",
    name: "OpenAI",
    category: "ai",
    auth: "api_key",
    status: "planned",
    summary: "Optional user-owned API connection; not access to private ChatGPT account conversations.",
    services: [{ id: "openai_models", name: "OpenAI models", status: "planned", capabilities: [], permissions: ["network.read"] }]
  },
  {
    id: "google_ai",
    name: "Google AI",
    category: "ai",
    auth: "api_key",
    status: "planned",
    summary: "Optional Gemini API integration, separate from Google account OAuth.",
    services: [{ id: "gemini_models", name: "Gemini models", status: "planned", capabilities: [], permissions: ["network.read"] }]
  },
  {
    id: "anthropic",
    name: "Anthropic",
    category: "ai",
    auth: "api_key",
    status: "planned",
    summary: "Optional Claude API integration, separate from Claude consumer account data.",
    services: [{ id: "claude_models", name: "Claude models", status: "planned", capabilities: [], permissions: ["network.read"] }]
  }
]);

const VALID_ID = /^[a-z][a-z0-9_]{1,39}$/;
const VALID_CATEGORIES = new Set(["productivity", "navigation", "development", "communication", "ai"]);

export function listIntegrationCatalog({ category } = {}) {
  const selected = typeof category === "string" ? category.toLowerCase() : null;
  return PROVIDERS
    .filter(provider => !selected || provider.category === selected)
    .map(provider => ({
      id: provider.id,
      name: provider.name,
      category: provider.category,
      auth: provider.auth,
      status: provider.status,
      summary: provider.summary,
      services: provider.services.map(service => ({
        ...service,
        capabilities: [...service.capabilities],
        permissions: [...service.permissions]
      }))
    }));
}

export function getIntegrationProvider(providerId) {
  if (typeof providerId !== "string" || !VALID_ID.test(providerId)) return null;
  const provider = PROVIDERS.find(item => item.id === providerId);
  if (!provider) return null;
  return listIntegrationCatalog().find(item => item.id === providerId) || null;
}

export function listAvailableIntegrationCategories() {
  return [...VALID_CATEGORIES];
}
