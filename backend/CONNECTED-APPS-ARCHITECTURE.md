# ASTRA Connected-App Integration Foundation

## Delivered foundation

- `connected-apps.mjs` defines the allowlist for persisted user-account connection metadata.
- `integration-catalog.mjs` is the broader server-owned provider/service catalog exposed through the authenticated `GET /integrations` endpoint. It distinguishes implemented, configured, public-only, and planned capabilities.
- Provider permissions are allowlisted and read-only. User input cannot add providers or elevate scopes.
- Connection metadata is normalized and listing output is explicitly projected; token-like or unexpected database fields are never returned.
- `astra_user_connections` stores per-user connection metadata with Row Level Security and ownership policies.
- The table intentionally contains no access-token, refresh-token, client-secret, or credential columns.

## Current status and boundaries

- Google OAuth authorization-code + PKCE, signed one-time state, encrypted token storage, refresh, disconnect, and read-only Gmail, Calendar, Drive metadata, and Contacts search handlers exist in the Worker code. They still require valid preview OAuth configuration and user consent.
- GitHub public repository research is implemented without claiming private-account access.
- Google Maps search and directions links are implemented without account access or a paid Maps API key.
- Google Drive file-name search and Google Contacts search are implemented read-only; their separate scopes must be granted during Google OAuth consent. Existing Google users must reconnect to approve the added scopes.
- Microsoft 365, Notion, and Slack now have provider-specific authorization-code flows, signed provider-bound state, one-time transactions, encrypted token storage, status/disconnect routes, and read-only API adapters. Their provider OAuth apps, secrets and exact callback URLs must still be configured in the preview Worker before users can connect.
- Microsoft 365 exposes Outlook mail search, Calendar event listing, and OneDrive metadata search. Notion exposes workspace page search. Slack exposes user-authorized message search. These tools remain disabled until the user enables them and grants their declared read permission.
- Provider applications must be registered with their exact callback URLs: `/oauth/microsoft/callback`, `/oauth/notion/callback`, and `/oauth/slack/callback`. Required Worker secrets are `<PROVIDER>_OAUTH_CLIENT_ID`, `<PROVIDER>_OAUTH_CLIENT_SECRET`, `<PROVIDER>_OAUTH_REDIRECT_URI`, plus the existing ASTRA OAuth state/encryption and Supabase service-role configuration.
- Microsoft delegated scopes are read-only (`User.Read`, `Mail.Read`, `Calendars.Read`, `Files.Read`, offline access). Notion uses workspace OAuth. Slack uses user scopes for search and profile lookup. No write actions are registered.
- Do not accept provider access tokens from browser input or store plaintext credentials in Supabase.
- Do not expose write scopes or side-effecting connected-app actions until action-specific confirmation and audit records exist.
- Existing ASTRA plugin preferences remain separate from connected-account metadata.

## Remaining configuration gate

Live connections require the owner to create the provider applications and add their client IDs, secrets, and exact callback URLs to the preview Worker. The code deliberately shows `SETUP REQUIRED` and does not pretend a provider is connected until those values exist. Apply migration `20261217_astra_multi_provider_oauth.sql` to the development Supabase project before attempting a live connection. Never apply it to production as part of this PR.
