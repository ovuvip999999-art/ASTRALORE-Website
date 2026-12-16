import test from "node:test";
import assert from "node:assert/strict";
import { buildProviderAuthorizationUrl, exchangeProviderAuthorizationCode, isProviderOAuthConfigured, refreshProviderAccessToken } from "./provider-oauth.mjs";

const env = {
  MICROSOFT_OAUTH_CLIENT_ID: "microsoft-client-id",
  MICROSOFT_OAUTH_CLIENT_SECRET: "microsoft-client-secret",
  MICROSOFT_OAUTH_REDIRECT_URI: "https://api.example.test/oauth/microsoft/callback",
  NOTION_OAUTH_CLIENT_ID: "notion-client-id",
  NOTION_OAUTH_CLIENT_SECRET: "notion-client-secret",
  NOTION_OAUTH_REDIRECT_URI: "https://api.example.test/oauth/notion/callback",
  SLACK_OAUTH_CLIENT_ID: "slack-client-id",
  SLACK_OAUTH_CLIENT_SECRET: "slack-client-secret",
  SLACK_OAUTH_REDIRECT_URI: "https://api.example.test/oauth/slack/callback"
};

test("provider readiness fails closed without valid provider callback configuration", () => {
  assert.equal(isProviderOAuthConfigured(env, "microsoft"), true);
  assert.equal(isProviderOAuthConfigured(env, "notion"), true);
  assert.equal(isProviderOAuthConfigured(env, "slack"), true);
  assert.equal(isProviderOAuthConfigured({}, "microsoft"), false);
  assert.equal(isProviderOAuthConfigured({ ...env, SLACK_OAUTH_REDIRECT_URI: "https://evil.example/callback" }, "slack"), false);
  assert.equal(isProviderOAuthConfigured(env, "unknown"), false);
});

test("Microsoft authorization uses least-privilege read-only scopes and PKCE", () => {
  const url = new URL(buildProviderAuthorizationUrl({ env, providerId: "microsoft", state: "signed-state", codeChallenge: "challenge-value" }));
  assert.equal(url.origin, "https://login.microsoftonline.com");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.ok(url.searchParams.get("scope").includes("Mail.Read"));
  assert.ok(url.searchParams.get("scope").includes("Calendars.Read"));
  assert.ok(!url.searchParams.get("scope").includes("Mail.ReadWrite"));
});

test("Notion and Slack authorization URLs are provider-specific", () => {
  const notion = new URL(buildProviderAuthorizationUrl({ env, providerId: "notion", state: "signed-state" }));
  assert.equal(notion.origin, "https://api.notion.com");
  assert.equal(notion.searchParams.get("owner"), "user");
  const slack = new URL(buildProviderAuthorizationUrl({ env, providerId: "slack", state: "signed-state" }));
  assert.equal(slack.origin, "https://slack.com");
  assert.ok(slack.searchParams.get("user_scope").includes("search:read"));
});

test("Microsoft exchange verifies the account identity and retains refresh token", async () => {
  const calls = [];
  const result = await exchangeProviderAuthorizationCode({ env, providerId: "microsoft", code: "auth-code", verifier: "pkce-verifier", fetchImpl: async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/token")) return new Response(JSON.stringify({ access_token: "access-token-12345", refresh_token: "refresh-token-12345", expires_in: 3600, scope: "User.Read Mail.Read Calendars.Read Files.Read.All" }), { status: 200 });
    return new Response(JSON.stringify({ id: "account-1", mail: "user@example.test" }), { status: 200 });
  }});
  assert.equal(result.external_account_id, "account-1");
  assert.equal(result.account_label, "user@example.test");
  assert.equal(result.refresh_token, "refresh-token-12345");
  assert.equal(calls.length, 2);
  assert.equal(new URLSearchParams(calls[0].init.body).get("code_verifier"), "pkce-verifier");
});

test("Notion exchange uses Basic client authentication and workspace identity", async () => {
  let request;
  const result = await exchangeProviderAuthorizationCode({ env, providerId: "notion", code: "auth-code", fetchImpl: async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ access_token: "notion-access-token", workspace_id: "workspace-1", workspace_name: "Study Workspace" }), { status: 200 });
  }});
  assert.equal(request.url, "https://api.notion.com/v1/oauth/token");
  assert.match(request.init.headers.Authorization, /^Basic /);
  assert.equal(result.external_account_id, "workspace-1");
  assert.equal(result.account_label, "Study Workspace");
});

test("Slack exchange stores the user token rather than the bot token", async () => {
  const result = await exchangeProviderAuthorizationCode({ env, providerId: "slack", code: "auth-code", fetchImpl: async () =>
    new Response(JSON.stringify({ ok: true, access_token: "bot-token-123456", team: { id: "team-1", name: "Study Team" },
      authed_user: { id: "user-1", access_token: "user-token-123456", scope: "search:read,users:read" } }), { status: 200 })
  });
  assert.equal(result.access_token, "user-token-123456");
  assert.equal(result.external_account_id, "user-1");
  assert.equal(result.account_label, "Study Team");
});

test("Microsoft token refresh retains a rotated refresh token", async () => {
  const result = await refreshProviderAccessToken({ env, providerId: "microsoft", refreshToken: "refresh-token-123456", fetchImpl: async () =>
    new Response(JSON.stringify({ access_token: "new-access-token-123", refresh_token: "new-refresh-token-123", expires_in: 1800, scope: "User.Read Mail.Read" }), { status: 200 })
  });
  assert.equal(result.refresh_token, "new-refresh-token-123");
  assert.equal(result.expires_in, 1800);
});
