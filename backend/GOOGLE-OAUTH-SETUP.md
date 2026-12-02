# ASTRA Google OAuth setup

## Implemented in the feature branch
- Authorization Code flow with PKCE S256.
- Five-minute HMAC-signed state bound to the authenticated ASTRA user.
- One-time transaction claim through an atomic conditional database update.
- AES-256-GCM encryption for PKCE verifiers and Google access/refresh tokens.
- Google identity verification and exact allowlist of read-only OpenID, Gmail, and Calendar scopes.
- Authenticated Worker endpoints to start, inspect, and disconnect a Google connection.
- Connected Apps UI with connect, disconnect, and status controls.
- Private Supabase vault tables; browser roles have no access.

## Cloudflare Worker secrets (never commit or paste into chat)
Set these on the preview Worker first:
- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REDIRECT_URI` — exact callback URL, e.g. `https://astralore-astra-api-preview.astralore.workers.dev/oauth/google/callback`
- `ASTRA_OAUTH_RETURN_URL` — approved ASTRA preview page URL, e.g. `https://feature-astra-creative-skill.astralore-aeb.pages.dev/astra.html`
- `ASTRA_OAUTH_STATE_SECRET` — at least 32 characters of high-entropy random data
- `ASTRA_OAUTH_ENCRYPTION_KEY` — base64url encoding of exactly 32 random bytes
- `SUPABASE_SERVICE_ROLE_KEY` — server-side only; never expose to browser code

Register the exact callback URL in Google Cloud Console and configure the OAuth consent screen. Gmail and Calendar scopes may require Google verification before general availability.

## Scope and lifecycle
ASTRA requests only OpenID identity, email, profile, Gmail read-only, and Calendar read-only scopes. It does not request send, modify, delete, or write scopes. Disconnect attempts remote Google token revocation and removes the local encrypted token record when the Worker storage operation succeeds.

## Not yet available
- ASTRA does not yet call Gmail or Calendar APIs with these tokens; this milestone establishes secure account connection and storage only.
- Automatic token refresh and actual Gmail/Calendar read tools are future work.
- Google OAuth remains inactive until secrets and consent-screen configuration are supplied. Production Worker and production secrets are intentionally untouched.
