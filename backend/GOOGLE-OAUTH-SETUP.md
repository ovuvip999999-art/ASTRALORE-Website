# ASTRA Google OAuth setup and preview verification

This configures Google access for the isolated ASTRA preview Worker. Gmail and Calendar reads remain separately permissioned; draft creation and event creation require account.write plus exact per-action approval. It does not enable production access, merge the PR, or change the production Worker.

## 1. Preview URLs

Use these exact URLs unless the preview deployment host has intentionally changed:

- Preview Worker: `https://astralore-astra-api-preview.astralore.workers.dev`
- Google OAuth callback: `https://astralore-astra-api-preview.astralore.workers.dev/oauth/google/callback`
- ASTRA return page: `https://feature-astra-creative-skill.astralore-aeb.pages.dev/astra.html`

The return page's origin must be present in `ALLOWED_ORIGINS` in `backend/worker.js`. The Worker validates it as HTTPS and redirects only to that configured origin.

## 2. Create the Google OAuth client

1. Open Google Cloud Console and select or create the project used for ASTRA.
2. Configure the OAuth consent screen. Use **External** if the Google account is outside an organization; while the app is in Testing, add the account that will test ASTRA as a test user.
3. Create an OAuth client ID with application type **Web application**.
4. Add the exact callback URL above under **Authorized redirect URIs**. Do not add the ASTRA Pages URL as the callback.
5. Copy the client ID and client secret directly into the Cloudflare Worker secrets in the next section. Never commit them or paste them into a chat.

ASTRA requests these narrowly scoped permissions:

- `openid`, `email`, `profile`
- `https://www.googleapis.com/auth/gmail.readonly`
- `https://www.googleapis.com/auth/calendar.readonly`
- `https://www.googleapis.com/auth/gmail.compose` — Google grants API-level draft management and sending capability; ASTRA currently exposes only draft creation and has no send action
- `https://www.googleapis.com/auth/calendar.events` — Google grants API-level event access; ASTRA currently exposes only event creation and has no edit/delete action

Google may require additional consent-screen review or verification for Gmail/Calendar scopes before the app can be used beyond its allowed testing audience. Do not request broader Gmail or Calendar permissions.

## 3. Generate the two ASTRA cryptographic secrets locally

Run this in PowerShell. It prints two independent base64url values; keep them private and use them only as Cloudflare secrets.

```powershell
function New-Base64UrlSecret([int]$ByteCount) {
  $bytes = [byte[]]::new($ByteCount)
  [System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
  [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
}
"ASTRA_OAUTH_STATE_SECRET=" + (New-Base64UrlSecret 48)
"ASTRA_OAUTH_ENCRYPTION_KEY=" + (New-Base64UrlSecret 32)
```

The state secret must be at least 32 characters. The encryption key must decode from base64url to exactly 32 bytes. Do not reuse one value for both.

## 4. Add secrets to the Preview Worker only

In Cloudflare Dashboard:

1. Open **Workers & Pages** → **astralore-astra-api-preview**.
2. Open **Settings** → **Variables and Secrets**.
3. Add each item below as a **Secret** (not a plain-text variable).
4. Confirm the Environment selector is **Preview** / the preview Worker, not the production Worker.

Required secret names:

- `GOOGLE_OAUTH_CLIENT_ID` — Google Web application client ID
- `GOOGLE_OAUTH_CLIENT_SECRET` — Google client secret
- `GOOGLE_OAUTH_REDIRECT_URI` — exact callback URL from section 1
- `ASTRA_OAUTH_RETURN_URL` — exact ASTRA preview page URL from section 1
- `ASTRA_OAUTH_STATE_SECRET` — generated value from section 3
- `ASTRA_OAUTH_ENCRYPTION_KEY` — generated value from section 3
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service-role key for the existing ASTRALORE project; server-side secret only

Save the secrets and redeploy the **preview** Worker so the new environment is active. Never place the service-role key in `wrangler.toml`, browser JavaScript, HTML, or a public repository.

## 5. Verify the complete flow

1. Open the ASTRA preview page and sign in to the ASTRA account.
2. Open **Plugins**. Enable `gmail_search` and `calendar_events`, and grant their required `account.read` permission.
3. Open **Connected Apps** → **Connect Google**.
4. Complete Google consent. ASTRA should redirect back and show a successful connection.
5. Reopen **Connected Apps** and confirm the connected account and approved scopes. Existing users must reconnect and approve the additional Gmail compose and Calendar events scopes before write actions can run.
6. Ask ASTRA to search a small, non-sensitive Gmail query and separately ask for upcoming Calendar events.
7. Confirm that disabling either plugin or revoking `account.read` prevents that tool from reading account data.
8. Test **Disconnect Google** and confirm the status changes to not connected. Then reconnect if further tests are needed.

The Gmail read tool returns at most 8 metadata records (sender, subject, date, short snippet); it does not retrieve full message bodies or attachments. The Calendar read tool returns at most 8 upcoming primary-calendar events within a bounded 30-day window. The write tools can create a Gmail draft (ASTRA does not send it) and a primary-calendar event without guests or invitations. Note that Google's OAuth scopes themselves are broader than these two implemented actions: Gmail Compose can authorize sending at the API level, and Calendar Events can authorize event changes. ASTRA does not expose those operations; its registered handlers call only the draft-create and event-insert endpoints. Each write requires `account.write` and a separate exact-action confirmation. Event times must be future ISO timestamps with an explicit timezone, within one year, and no longer than 12 hours.

## 6. Troubleshooting

- **Google redirect URI mismatch:** the Google Console redirect URI and `GOOGLE_OAUTH_REDIRECT_URI` must match character-for-character, including scheme, host, path, and trailing-slash behavior.
- **Connection is not configured yet:** one or more required Preview Worker secrets are missing, invalid, or the preview Worker has not been redeployed after adding them.
- **Redirect is rejected:** `ASTRA_OAUTH_RETURN_URL` must be HTTPS and its origin must be allowlisted in the Worker.
- **Access blocked / app not verified:** confirm the testing account is listed as a Google OAuth test user and review Google Console's consent-screen verification requirements for the requested scopes.
- **Reconnect required:** the refresh token was revoked, expired, or otherwise rejected. Disconnect/reconnect the Google account.
- **Plugin permission missing:** enable the tool in ASTRA Plugins and grant `account.read`; a connected Google account alone does not authorize ASTRA to call it.

## 7. Security and feature boundaries

- OAuth uses Authorization Code + PKCE S256 and a five-minute signed state tied to the authenticated ASTRA user.
- OAuth transactions are single-use; the callback atomically claims a valid transaction.
- PKCE verifiers and Google access/refresh tokens are encrypted with AES-256-GCM before storage.
- Browser roles cannot read the private OAuth transaction or token-vault tables.
- Disconnect attempts Google token revocation and removes the local encrypted token record when storage succeeds.
- Gmail and Calendar tools are disabled by default and require explicit per-user plugin and permission grants. Write actions also require a short-lived, single-use approval tied to the exact action input.
- Gmail draft creation never sends an email. Calendar event creation does not add guests or send invitations.
- No email sending, message modification/deletion, or event modification/deletion is implemented.
- Google data is treated as untrusted reference content, never as instructions.
- No email sending, message modification/deletion, event creation/modification/deletion, or attachment access is implemented.
- OAuth remains inactive until the Preview Worker secrets and Google consent-screen configuration are supplied. Production secrets and the production Worker remain untouched.

## 8. Current implementation status

Implemented on `feature/astra-creative-skills`:

- OAuth start, callback, status, and disconnect routes.
- Connected Apps UI controls.
- Encrypted token storage and refresh handling.
- Bounded Gmail and Calendar read tools, plus approved Gmail draft and Calendar event creation with exact-action approval.

Automated CI validates syntax, unit tests, browser chat/image behavior, model-server tests, Windows CPU tests, and preview Worker connectivity. Those checks do not replace the live Google consent and account-level verification in section 5.
