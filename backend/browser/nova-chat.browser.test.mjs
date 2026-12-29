import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(process.cwd());
const TOKEN = "nova-browser-test-token";
const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function fixtureHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/astra-page.css"></head>
<body data-authenticated="true">
<form id="astraForm"><textarea id="astraInput" aria-label="Message Nova"></textarea><button type="submit">Send</button></form>
<div id="astraChat" aria-live="polite"><section id="astraWelcome"></section><div id="astraSuggestions"></div></div>
<div id="astraStatus" role="status"></div><input id="astraArchiveSearch"><div id="astraArchiveList"></div>
<script>
window.ASTRA_API_URL = "https://worker.example";
const memory = { messages: [] };
window.ASTRAMemory = {
 ensureConversation() {},
 getCurrentMessages() { return memory.messages.slice(); },
 getCurrentConversationId() { return "nova-browser-conversation"; },
 saveCurrentMessages(messages) { memory.messages = JSON.parse(JSON.stringify(messages)); return true; },
 getMemories() { return []; },
 searchConversations() { return []; },
 getConversations() { return []; }
};
window.ASTRASupabase = { auth: {
 async getSession() { return { data: { session: { access_token: "__TOKEN__" } }, error: null }; },
 async getUser() { return { data: { user: { id: "__USER_ID__" } }, error: null }; }
} };
</script>
<script src="/astra-project-preview-runtime.js"></script><script src="/astra-page.js"></script></body></html>`.replace("__TOKEN__", TOKEN).replace("__USER_ID__", USER_ID);
}

async function startFixtureServer() {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(fixtureHtml());
      return;
    }
    if (["/astra-page.js", "/astra-page.css", "/astra-project-preview-runtime.js", "/astra-queue-client.mjs"].includes(pathname)) {
      const content = await readFile(resolve(ROOT, pathname.slice(1)));
      const contentType = pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
      response.writeHead(200, { "Content-Type": contentType });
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

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept"
  };
}

test("Nova Browser AI answers ordinary chat locally without calling hosted inference", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const hostedCalls = [];
  const localCalls = [];
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.ASTRAWebLLM = {
        isEnabled: () => true,
        async chat(options) {
          window.__novaBrowserChatCalls = (window.__novaBrowserChatCalls || []);
          window.__novaBrowserChatCalls.push({
            question: options.question,
            history: options.history
          });
          options.onToken?.("Photosynthesis is how plants use light energy");
          return {
            reply: "Photosynthesis is how plants use light energy to make sugars. They take in carbon dioxide and water. Oxygen is released as a by-product.",
            provider: "webllm-browser",
            model: "test-local-model"
          };
        }
      };
    });
    await page.route("https://worker.example/**", async route => {
      hostedCalls.push(route.request().url());
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Hosted API must not be called for local Browser AI chat." })
      });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill("Explain photosynthesis in three sentences.");
    await page.locator("#astraForm button[type='submit']").click();
    await page.getByText(/Photosynthesis is how plants use light energy/).waitFor({ timeout: 10000 });

    const calls = await page.evaluate(() => window.__novaBrowserChatCalls || []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].question, "Explain photosynthesis in three sentences.");
    assert.ok(hostedCalls.every(url => {
      const path = new URL(url).pathname;
      return path === "/agent/nova/provider-capacity" || path === "/agent/nova/credits";
    }), "Browser AI must not call hosted inference or repository execution endpoints");
    assert.equal(hostedCalls.some(url => {
      const path = new URL(url).pathname;
      return path === "/agent/nova/chat" || path === "/agent/nova/run";
    }), false);
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("Nova conversational chat uses the authenticated unified Nova endpoint", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const calls = [];
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders() });
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(),
          contentType: "application/json",
          body: JSON.stringify({ ok: true, status: "ready" })
        });
        return;
      }
      calls.push({
        path: new URL(request.url()).pathname,
        authorization: request.headers()["authorization"],
        body: request.postDataJSON()
      });
      await route.fulfill({
        status: 200,
        headers: corsHeaders(),
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          status: "answered",
          reply: "Nova says hello from the unified chat pipeline.",
          activity: [],
          trace: []
        })
      });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill("Hello Nova");
    await page.locator("#astraForm button[type='submit']").click();
    await page.getByText("Nova says hello from the unified chat pipeline.").waitFor({ timeout: 10000 });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, "/agent/nova/chat");
    assert.equal(calls[0].authorization, "Bearer " + TOKEN);
    assert.equal(calls[0].body.message, "Hello Nova");
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("Nova coding tasks stream real activity and a verified final result", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const calls = [];
  let releaseNovaRun;
  const novaRunGate = new Promise(resolve => { releaseNovaRun = resolve; });
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders() });
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(),
          contentType: "application/json",
          body: JSON.stringify({ ok: true, status: "ready" })
        });
        return;
      }
      const path = new URL(request.url()).pathname;
      const body = request.method() === "POST" ? request.postDataJSON() : {};
      calls.push({ path, authorization: request.headers()["authorization"], body });
      if (path === "/agent/nova/workspaces") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(),
          contentType: "application/json",
          body: JSON.stringify({ ok: true, workspace: { workspaceId: WORKSPACE_ID } })
        });
        return;
      }
      if (path === "/agent/nova/run") {
        await novaRunGate;
        const stream = [
          'event: started\ndata: {"taskId":"nova-browser-job"}\n\n',
          'event: activity\ndata: {"stage":"inspect"}\n\n',
          'event: activity\ndata: {"stage":"edit","files":["src/app.js"]}\n\n',
          'event: activity\ndata: {"stage":"verify","checks":[{"check":"Unit tests","ok":true}]}\n\n',
          'event: result\ndata: {"ok":true,"reply":"Nova completed the repository task and verified the changes."}\n\n'
        ].join("");
        await route.fulfill({
          status: 200,
          headers: { ...corsHeaders(), "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
          body: stream
        });
        return;
      }
      await route.fulfill({
        status: 404,
        headers: corsHeaders(),
        contentType: "application/json",
        body: JSON.stringify({ error: "Unexpected Nova browser-test route: " + path })
      });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill("Fix the bug in this repository");
    await page.locator("#astraForm button[type='submit']").click();
    const liveTimeline = page.locator(".astra-live-work-panel");
    await liveTimeline.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await liveTimeline.evaluate(node => node.parentElement?.id), "astraChat");
    assert.equal(await liveTimeline.evaluate(node => getComputedStyle(node).animationName), "nova-work-panel-enter");
    releaseNovaRun();
    await page.getByText("Nova completed the repository task and verified the changes.").waitFor({ timeout: 10000 });

    assert.deepEqual(calls.map(call => call.path), ["/agent/nova/workspaces", "/agent/nova/run"]);
    assert.ok(calls.every(call => call.authorization === "Bearer " + TOKEN));
    assert.equal(calls[1].body.task, "Fix the bug in this repository");
    assert.equal(calls[1].body.workspaceId, WORKSPACE_ID);
    await page.getByText("Updating src/app.js").waitFor();
    await page.getByText("Unit tests passed").waitFor();
    const savedTimeline = page.locator(".astra-task-timeline");
    await savedTimeline.waitFor({ state: "visible" });
    assert.match(await savedTimeline.innerText(), /Updating src\/app\.js/);
    assert.match(await savedTimeline.innerText(), /Unit tests passed/);
  } finally {
    await browser.close();
    await fixture.close();
  }
});


test("Nova creates a standalone HTML file without invoking the repository runner", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const calls = [];
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders() });
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(),
          contentType: "application/json",
          body: JSON.stringify({ ok: true, status: "ready" })
        });
        return;
      }
      const path = new URL(request.url()).pathname;
      calls.push(path);
      if (path === "/agent/create-project") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(),
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            mode: "static-source-only",
            artifact: {
              name: "Simple HTML File",
              files: [{ path: "index.html", content: "<!doctype html><html><body><h1>Hello</h1></body></html>" }],
              summary: { totalBytes: 58 },
              entry: "index.html",
              warnings: []
            }
          })
        });
        return;
      }
      await route.fulfill({
        status: 404,
        headers: corsHeaders(),
        contentType: "application/json",
        body: JSON.stringify({ error: "Unexpected route: " + path })
      });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill("Create a simple HTML file");
    await page.locator("#astraForm button[type='submit']").click();
    await page.getByText(/I've created/).waitFor({ timeout: 10000 });
    assert.deepEqual(calls, ["/agent/create-project"]);
    assert.equal(await page.locator(".astra-task-timeline").count(), 1);
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("Nova-selected standalone source files use the artifact pipeline instead of chat or repository execution", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const calls = [];
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders() });
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(),
          contentType: "application/json",
          body: JSON.stringify({ ok: true, status: "ready" })
        });
        return;
      }
      const path = new URL(request.url()).pathname;
      calls.push(path);
      if (path === "/agent/create-artifact") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(),
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            mode: "local-artifact-source-only",
            artifact: {
              name: "Greeting Script",
              files: [{ path: "hello.py", content: 'print("Hello from Nova")' }],
              summary: { totalCharacters: 24 },
              warnings: []
            },
            safety: "No generated code was executed."
          })
        });
        return;
      }
      await route.fulfill({
        status: 404,
        headers: corsHeaders(),
        contentType: "application/json",
        body: JSON.stringify({ error: "Unexpected route: " + path })
      });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill("Create a small Python file that prints a greeting");
    await page.locator("#astraForm button[type='submit']").click();
    await page.getByText(/I've created/).waitFor({ timeout: 10000 });
    assert.deepEqual(calls, ["/agent/create-artifact"]);
    assert.equal(await page.locator(".astra-task-timeline").count(), 1);
    assert.match(await page.locator(".astra-task-timeline").innerText(), /Files ready for download/);
  } finally {
    await browser.close();
    await fixture.close();
  }
});


test("Nova Browser AI inference is isolated in a dedicated worker", async () => {
  const main = await readFile(resolve(ROOT, "astra-webllm.js"), "utf8");
  const worker = await readFile(resolve(ROOT, "astra-webllm-worker.js"), "utf8");
  assert.match(main, /new Worker\(new URL\("\.\/astra-webllm-worker\.js", import\.meta\.url\)/);
  assert.match(main, /CreateWebWorkerMLCEngine\(worker, model/);
  assert.doesNotMatch(main, /CreateMLCEngine\(model/);
  assert.match(worker, /WebWorkerMLCEngineHandler/);
  assert.match(worker, /handler\.onmessage\(message\)/);
});
