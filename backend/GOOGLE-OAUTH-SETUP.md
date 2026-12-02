# ASTRA Google OAuth setup

## Implemented and tested
- Authorization Code flow URL builder with PKCE S256.
- Short-lived HMAC-signed state validation.
- AES-256-GCM encryption/decryption helpers for OAuth credentials.
- Google token exchange with exact approved-scope validation.
- Google OpenID user identity verification.
- Private database tables for one-time transactions and encrypted credentials.

## Required Worker secrets (never commit or expose to the browser)
- GOOGLE_OAUTH_CLIENT_ID
- GOOGLE_OAUTH_CLIENT_SECRET
- GOOGLE_OAUTH_REDIRECT_URI (exact registered callback URL)
- ASTRA_OAUTH_STATE_SECRET (32+ characters of high-entropy random data)
- ASTRA_OAUTH_ENCRYPTION_KEY (base64url encoding of 32 random bytes)
- SUPABASE_SERVICE_ROLE_KEY (server-side only)

Register the exact callback URL in Google Cloud Console and configure the OAuth consent screen. Gmail and Calendar scopes may require Google verification before general availability.

## Not yet live
This commit supplies the crypto/provider exchange layer and private vault schema. Worker routes, one-time transaction consumption, token persistence, refresh/revoke lifecycle, and connect/disconnect UI are not yet wired. Do not claim an account is connected until those pieces and Google app configuration are complete.

Initial scopes are OpenID identity, email, profile, Gmail read-only, and Calendar read-only. No send, modify, delete, or write scopes are requested.
