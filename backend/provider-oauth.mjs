const PROVIDERS = Object.freeze({
  microsoft: Object.freeze({
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    userinfo: "https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName",
    scopes: ["openid", "profile", "email", "offline_access", "User.Read", "Mail.Read", "Calendars.Read", "Files.Read.All"]
  }),
  notion: Object.freeze({
    authorize: "https://api.notion.com/v1/oauth/authorize",
    token: "https://api.notion.com/v1/oauth/token",
    scopes: []
  }),
  slack: Object.freeze({
    authorize: "https://slack.com/oauth/v2/authorize",
    token: "https://slack.com/api/oauth.v2.access",
    scopes: ["search:read", "users:read", "users:read.email"]
  })
});

const SAFE_PROVIDER = /^[a-z][a-z0-9_]{1,31}$/;
function required(value, label) {
  if (typeof value !== "string" || value.length < 8 || value.length > 2048) throw new Error(label + " is not configured.");
  return value;
}
function credentials(env, providerId) {
  if (!SAFE_PROVIDER.test(providerId || "") || !PROVIDERS[providerId]) throw new Error("Unsupported OAuth provider.");
  const prefix = providerId.toUpperCase();
  return {
    provider: PROVIDERS[providerId],
    clientId: required(env[prefix + "_OAUTH_CLIENT_ID"], prefix + " OAuth client ID"),
    clientSecret: required(env[prefix + "_OAUTH_CLIENT_SECRET"], prefix + " OAuth client secret"),
    redirectUri: required(env[prefix + "_OAUTH_REDIRECT_URI"], prefix + " OAuth redirect URI")
  };
}
export function isProviderOAuthConfigured(env, providerId) {
  try {
    const c = credentials(env, providerId);
    const redirect = new URL(c.redirectUri);
    return redirect.protocol === "https:" && redirect.pathname === "/oauth/" + providerId + "/callback";
  } catch { return false; }
}
export function buildProviderAuthorizationUrl({ env, providerId, state, codeChallenge }) {
  const c = credentials(env, providerId);
  const redirect = new URL(c.redirectUri);
  if (redirect.protocol !== "https:" || redirect.pathname !== "/oauth/" + providerId + "/callback") {
    throw new Error("Provider redirect URI must use the registered ASTRA callback path.");
  }
  const url = new URL(c.provider.authorize);
  const params = {
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: "code",
    state: required(state, "OAuth state")
  };
  if (providerId === "microsoft") {
    params.response_mode = "query";
    params.scope = c.provider.scopes.join(" ");
    params.code_challenge = required(codeChallenge, "PKCE challenge");
    params.code_challenge_method = "S256";
  } else if (providerId === "notion") {
    params.owner = "user";
  } else if (providerId === "slack") {
    params.user_scope = c.provider.scopes.join(",");
  }
  url.search = new URLSearchParams(params).toString();
  return url.toString();
}
async function parseResponse(response, label) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error || !data.access_token && !data.authed_user?.access_token) {
    throw new Error(label + " authorization exchange failed.");
  }
  return data;
}
export async function exchangeProviderAuthorizationCode({ env, providerId, code, verifier, fetchImpl = fetch }) {
  const c = credentials(env, providerId);
  if (typeof code !== "string" || !code.length || code.length > 4096) throw new Error("Invalid authorization code.");
  let response, data, accessToken, refreshToken = "", scope = [], accountId = "", accountLabel = "", expiresIn = 3600;
  if (providerId === "notion") {
    const basic = btoa(c.clientId + ":" + c.clientSecret);
    response = await fetchImpl(c.provider.token, {
      method: "POST", headers: { Authorization: "Basic " + basic, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: c.redirectUri })
    });
    data = await parseResponse(response, "Notion");
    accessToken = data.access_token;
    accountId = String(data.workspace_id || "");
    accountLabel = String(data.workspace_name || data.owner?.user?.name || "Notion workspace");
    scope = ["workspace.read"];
    expiresIn = 315360000;
  } else {
    const form = new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, code, redirect_uri: c.redirectUri });
    if (providerId === "microsoft") {
      form.set("grant_type", "authorization_code");
      form.set("scope", c.provider.scopes.join(" "));
      form.set("code_verifier", required(verifier, "PKCE verifier"));
    }
    response = await fetchImpl(c.provider.token, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: form
    });
    data = await parseResponse(response, providerId === "slack" ? "Slack" : "Microsoft");
    if (providerId === "slack") {
      accessToken = data.authed_user?.access_token;
      refreshToken = data.authed_user?.refresh_token || "";
      scope = String(data.authed_user?.scope || "").split(/[ ,]+/).filter(Boolean);
      accountId = String(data.authed_user?.id || data.team?.id || "");
      accountLabel = String(data.team?.name || data.authed_user?.id || "Slack workspace");
    } else {
      accessToken = data.access_token;
      refreshToken = data.refresh_token || "";
      scope = String(data.scope || "").split(" ").filter(Boolean);
      const userResponse = await fetchImpl(c.provider.userinfo, { headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" } });
      const user = await userResponse.json().catch(() => ({}));
      if (!userResponse.ok || typeof user.id !== "string") throw new Error("Microsoft account verification failed.");
      accountId = user.id;
      accountLabel = String(user.mail || user.userPrincipalName || user.displayName || "Microsoft account");
    }
    expiresIn = Number.isFinite(data.expires_in) ? Math.min(Math.max(data.expires_in, 60), 86400) : (providerId === "slack" ? 315360000 : 3600);
  }
  if (typeof accessToken !== "string" || accessToken.length < 10 || !accountId || accountId.length > 180) {
    throw new Error("Provider returned an incomplete account identity.");
  }
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: "Bearer",
    expires_in: expiresIn,
    scope: scope.join(" "),
    external_account_id: accountId.slice(0, 180),
    account_label: accountLabel.slice(0, 160)
  };
}
export async function refreshProviderAccessToken({ env, providerId, refreshToken, fetchImpl = fetch }) {
  const c = credentials(env, providerId);
  if (!["microsoft", "slack"].includes(providerId) || typeof refreshToken !== "string" || refreshToken.length < 10) {
    throw new Error("This provider does not support token refresh.");
  }
  const form = new URLSearchParams({
    client_id: c.clientId, client_secret: c.clientSecret,
    grant_type: "refresh_token", refresh_token: refreshToken
  });
  if (providerId === "microsoft") form.set("scope", c.provider.scopes.join(" "));
  const response = await fetchImpl(c.provider.token, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: form
  });
  const data = await parseResponse(response, providerId);
  const accessToken = data.access_token || data.authed_user?.access_token;
  if (typeof accessToken !== "string") throw new Error("Provider refresh returned no access token.");
  return {
    access_token: accessToken,
    refresh_token: data.refresh_token || data.authed_user?.refresh_token || refreshToken,
    expires_in: Number.isFinite(data.expires_in) ? Math.min(Math.max(data.expires_in, 60), 86400) : 3600,
    scope: String(data.scope || data.authed_user?.scope || "").replaceAll(",", " ")
  };
}
