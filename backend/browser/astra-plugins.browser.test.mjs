import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(process.cwd());
const TOKEN = "plugin-browser-auth-token";

function fixtureHtml(authenticated = true) {
  return '<!doctype html><html><head><meta charset="utf-8"></head>' +
    '<body data-authenticated="' + String(authenticated) + '">' +
    '<form id="astraForm"><textarea id="astraInput" aria-label="Message ASTRA"></textarea><button type="submit">Send</button></form>' +
    '<div id="astraChat" aria-live="polite"><section id="astraWelcome"></section><div id="astraSuggestions"></div></div>' +
    '<div id="astraStatus" role="status"></div>' +
    '<button id="astraPluginsButton" type="button">Plugins</button>' +
    '<dialog id="astraPluginsDialog"><div id="astraPluginsList"></div><p id="astraPluginsStatus"></p><button id="astraPluginsRefresh" type="button">Refresh</button>' +
    '<div id="astraApprovalsList"></div><p id="astraApprovalsStatus"></p><button id="astraApprovalsRefresh" type="button">Refresh approvals</button></dialog>' +
    '<button id="astraConnectedAppsButton" type="button">Connected Apps</button>' +
    '<dialog id="astraConnectedAppsDialog"><p id="astraConnectedAppsStatus"></p><p id="astraGoogleConnectionState"></p><p id="astraGoogleAccountLabel"></p><p id="astraGoogleScopes"></p>' +
    '<button id="astraGoogleConnect" type="button">Connect Google</button><button id="astraGoogleDisconnect" type="button" hidden>Disconnect Google</button><button id="astraConnectedAppsRefresh" type="button">Refresh</button></dialog>' +
    '<script>' +
    'window.ASTRA_API_URL = "https://worker.example/chat";' +
    'window.ASTRAMemory = { ensureConversation(){}, getCurrentMessages(){return [];}, getCurrentConversationId(){return "plugin-browser-conversation";}, saveCurrentMessages(){return true;}, getMemories(){return [];}, searchConversations(){return [];}, getConversations(){return [];} };' +
    'window.ASTRASupabase = { auth: { async getSession(){ return { data: { session: { access_token: "' + TOKEN + '" } }, error: null }; } } };' +
    '</script><script src="/astra-page.js"></script></body></html>';
}

async function startFixtureServer() {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(fixtureHtml());
      return;
    }
    if (pathname === "/astra-page.js" || pathname === "/astra-queue-client.mjs") {
      const content = await readFile(resolve(ROOT, pathname.slice(1)));
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(content);
      return;
    }
    response.writeHead(404);
    response.end("Not found");
  });
  await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    url: "http://127.0.0.1:" + address.port,
    close: () => new Promise((resolveClose, reject) =>
      server.close(error => error ? reject(error) : resolveClose()))
  };
}

test("ASTRA plugin settings save enablement and exact permission grants; Google status is read-only", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const requests = [];
  let catalog = [
    { id: "web_search", name: "Web Search", description: "Search the public web using approved providers.", enabled: false, permissions: ["network.read"], grantedPermissions: [] },
    { id: "github_repo_search", name: "GitHub Repository Search", description: "Search public GitHub repositories.", enabled: false, permissions: ["network.read"], grantedPermissions: [] }
  ];
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      const headers = { "Access-Control-Allow-Origin": "*" };
      if (request.headers()["authorization"] !== "Bearer " + TOKEN) {
        await route.fulfill({ status: 401, headers, contentType: "application/json", body: JSON.stringify({ error: "Authentication required" }) });
        return;
      }
      if (url.pathname === "/plugins" && request.method() === "GET") {
        requests.push({ method: "GET", path: url.pathname });
        await route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify({ plugins: catalog }) });
        return;
      }
      if (url.pathname === "/plugins" && request.method() === "POST") {
        const body = request.postDataJSON();
        requests.push({ method: "POST", path: url.pathname, body });
        catalog = catalog.map(plugin => plugin.id === body.toolId ? {
          ...plugin, enabled: body.enabled, grantedPermissions: body.grantedPermissions
        } : plugin);
        await route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify({ plugins: catalog }) });
        return;
      }
      if (url.pathname === "/approvals" && request.method() === "GET") {
        requests.push({ method: "GET", path: url.pathname });
        await route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify({ approvals: [] }) });
        return;
      }
      if (url.pathname === "/oauth/google/status" && request.method() === "GET") {
        requests.push({ method: "GET", path: url.pathname });
        await route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify({ connected: false }) });
        return;
      }
      await route.fulfill({ status: 404, headers, contentType: "application/json", body: JSON.stringify({ error: "Unexpected request" }) });
    });

    await page.goto(fixture.url);
    await page.locator("#astraPluginsButton").click();
    await page.locator("#astraPluginsStatus").filter({ hasText: "PLUGIN SETTINGS LOADED" }).waitFor();

    const webSearch = page.locator('[data-plugin-id="web_search"]');
    await webSearch.locator('[data-plugin-enabled="true"]').check();
    await webSearch.locator('[data-plugin-permission="network.read"]').check();
    await webSearch.locator("[data-plugin-save]").click();
    await page.locator("#astraPluginsStatus").filter({ hasText: "PLUGIN SETTINGS SAVED" }).waitFor();

    const saveRequest = requests.find(item => item.method === "POST" && item.path === "/plugins");
    assert.deepEqual(saveRequest.body, {
      toolId: "web_search",
      enabled: true,
      grantedPermissions: ["network.read"]
    });
    assert.equal(catalog.find(item => item.id === "web_search").enabled, true);

    await page.locator("#astraPluginsDialog").evaluate(dialog => dialog.close());
    await page.locator("#astraConnectedAppsButton").click();
    await page.locator("#astraGoogleConnectionState").filter({ hasText: "NOT CONNECTED" }).waitFor();
    assert.equal(await page.locator("#astraGoogleConnect").isVisible(), true);
    assert.ok(requests.some(item => item.path === "/oauth/google/status"));
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("ASTRA does not fetch plugin or Google account data while signed out", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  let apiCalls = 0;
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      apiCalls += 1;
      await route.fulfill({ status: 500, body: "Unexpected unauthenticated request" });
    });
    await page.goto(fixture.url);
    await page.evaluate(() => {
      document.body.dataset.authenticated = "false";
      window.dispatchEvent(new CustomEvent("astra-auth-changed", { detail: { user: null } }));
    });
    await page.locator("#astraPluginsButton").click();
    assert.match(await page.locator("#astraPluginsStatus").innerText(), /SIGN IN TO MANAGE YOUR PLUGINS/);
    await page.locator("#astraConnectedAppsButton").click();
    assert.match(await page.locator("#astraConnectedAppsStatus").innerText(), /SIGN IN TO MANAGE CONNECTED APPS/);
    assert.equal(apiCalls, 0);
  } finally {
    await browser.close();
    await fixture.close();
  }
});
