# ASTRA Universal Integration Catalog

## Goal

One server-owned catalog describes providers, services, authentication methods, capabilities, and rollout status. ASTRA's connector runtime and UI should consume this catalog instead of maintaining separate provider lists.

## Status vocabulary

- `available`: the capability is implemented without an account connection (for example, a public Maps link).
- `available_public`: only explicitly public data is implemented.
- `available_when_configured`: implementation exists, but deployment OAuth credentials and user consent are still required.
- `planned`: catalog entry only; no live integration is claimed.

The catalog is descriptive, not an authorization grant. Every action must still pass the tool registry, signed-in user check, provider token lookup, granted-scope validation, and action-specific confirmation rules.

## Current catalog

| Provider | Authentication | Current capabilities | Status |
|---|---|---|---|
| Google | OAuth 2.0 | Gmail search, Calendar, Drive metadata and Contacts search | Available when configured |
| Google Maps | Public links | Maps search and directions links | Available |
| GitHub | Public API | Public repository search/details | Public only |
| Microsoft 365 | OAuth 2.0 | Outlook mail search, Calendar events, OneDrive file search | Available when configured |
| Notion | OAuth 2.0 | Read-only workspace page search | Available when configured |
| Slack | OAuth 2.0 | Read-only user-authorized message search | Available when configured |
| OpenAI | User-owned API key | Model API, not private ChatGPT conversations | Planned |
| Google AI | User-owned API key | Gemini API, separate from Google account OAuth | Planned |
| Anthropic | User-owned API key | Claude API, not consumer-account data | Planned |

## Provider setup required

Microsoft, Notion and Slack now have server-side OAuth start/callback/status/disconnect routes, encrypted token storage, and bounded read-only API adapters. They become connectable only after their OAuth applications and Worker secrets are configured. Register these exact callback paths on the provider side: `/oauth/microsoft/callback`, `/oauth/notion/callback`, and `/oauth/slack/callback`. Apply `backend/migrations/20261217_astra_multi_provider_oauth.sql` to the development database before first connection. Their tools are disabled by default until each user enables the tool and grants its declared permission. Teams and third-party AI APIs remain planned.

## Security boundaries

- Catalog metadata never contains credentials, access tokens, refresh tokens, or user data.
- A catalog entry does not mean a provider is connected or configured.
- Browser input cannot add providers, capabilities, or permissions.
- Read and write scopes remain separate. No write capability is declared in this catalog.
- API keys must be entered through a secure provider-specific flow and stored server-side encrypted; never accept them in ordinary chat messages or frontend source.
- Consumer account access is not implied by API access. For example, OpenAI API access does not grant access to private ChatGPT conversations.
- Adding a provider requires its official API, documented OAuth/API-key flow, minimum scopes, privacy review, failure handling, and tests.

## Tests

```powershell
node --test backend/integration-catalog.test.mjs backend/connected-apps.test.mjs backend/tool-registry.test.mjs backend/tool-planner.test.mjs
```

The catalog tests are local unit tests and do not require live provider credentials.
