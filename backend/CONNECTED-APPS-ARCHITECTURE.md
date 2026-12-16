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
- Microsoft, Notion, Slack, and third-party AI API providers remain cataloged as planned only until their provider apps, secrets, redirect URIs, and OAuth flows are configured.
- Actual OAuth requires registered provider applications, client IDs/secrets, exact redirect URIs, PKCE/state transaction storage, token exchange, encrypted credential storage, refresh/revocation handling, and provider-specific consent UX.
- Do not accept provider access tokens from browser input or store plaintext credentials in Supabase.
- Do not expose write scopes or side-effecting connected-app actions until action-specific confirmation and audit records exist.
- Existing ASTRA plugin preferences remain separate from connected-account metadata.

## Next implementation gate

Implement one provider end-to-end only after its OAuth application credentials and redirect domain are configured. Use authorization code + PKCE, one-time state bound to the signed-in ASTRA user, server-side token exchange, encrypted token storage using a dedicated secret, strict scopes, and disconnect/revoke behavior. Until then, the catalog must remain visibly unavailable for connection.
