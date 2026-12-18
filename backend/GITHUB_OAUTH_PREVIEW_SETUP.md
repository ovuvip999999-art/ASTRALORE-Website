# GitHub Connected App — Preview Setup

ASTRA's GitHub connector is implemented in the preview Worker. It uses GitHub OAuth App authorization and stores tokens only in the encrypted server-side OAuth vault.

## Required GitHub OAuth App settings

Create a GitHub OAuth App in GitHub Developer Settings:

- Application name: ASTRA Preview
- Homepage URL: the ASTRA preview Pages origin
- Authorization callback URL: `https://astralore-astra-api-preview.astralore.workers.dev/oauth/github/callback`

Do not paste the client secret into chat or commit it to the repository.

## Preview Worker secrets / variables

Set these on the **preview Worker only**:

- `GITHUB_OAUTH_CLIENT_ID` — OAuth App client ID (secret variable is fine).
- `GITHUB_OAUTH_CLIENT_SECRET` — OAuth App client secret (secret).
- `GITHUB_OAUTH_REDIRECT_URI` — `https://astralore-astra-api-preview.astralore.workers.dev/oauth/github/callback`.

The existing shared OAuth bindings are also required: `ASTRA_OAUTH_STATE_SECRET`, `ASTRA_OAUTH_ENCRYPTION_KEY`, `ASTRA_OAUTH_RETURN_URL`, `SUPABASE_URL`, and the preview `SUPABASE_SERVICE_ROLE_KEY`.

## Database migration

Apply `backend/migrations/20261220_astra_github_oauth.sql` to the **astralore-dev** Supabase project only. It extends the provider allow-list in the private OAuth transaction/token tables and permits non-expiring GitHub OAuth tokens to be stored with a null expiry. Do not apply this to production as part of this preview PR.

## Requested GitHub access

The OAuth App requests `repo`, `read:user`, and `user:email`. The `repo` scope is broad: it grants the token access to private repositories the GitHub account can access. ASTRA's current agent catalog exposes only repository listing/details, bounded text-file reads, issue search, issue creation, and issue comments. Issue creation and comments require the exact plan to be reviewed and approved in ASTRA chat. ASTRA does not expose arbitrary commits, pushes, merges, workflow runs, or destructive repository operations in this stage.

For narrower repository selection and permission granularity, a GitHub App with installation-scoped permissions should replace the OAuth App in a later hardening stage.
