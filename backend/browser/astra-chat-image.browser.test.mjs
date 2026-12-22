import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { ensureNativeComparisonChart, isDocumentRelevantToQuestion } from "../response-output-enforcer.mjs";

const ROOT = resolve(process.cwd());
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const TOKEN = "browser-authenticated-user-token";
const ASSET_URL = "https://assets.example/generated.png";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=", "base64");

function fixtureHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
<body data-authenticated="true">
<form id="astraForm"><textarea id="astraInput" aria-label="Message ASTRA"></textarea><button type="submit">Send</button></form>
<div id="astraChat" aria-live="polite"><section id="astraWelcome"></section><div id="astraSuggestions"></div></div>
<div id="astraStatus" role="status"></div><input id="astraArchiveSearch"><div id="astraArchiveList"></div>
<script>
window.ASTRA_API_URL = "https://worker.example/chat";
const memory = { messages: [] };
if (new URLSearchParams(location.search).get("restore") === "1") {
 memory.messages = [{ role: "user", content: "Review this image\\n[Image attached: sample.png · ASTRA storage ID: 33333333-3333-4333-8333-333333333333]" }];
}
window.__storageRestoreCalls = [];
window.ASTRAStorage = {
 async download(uploadId, options) {
  window.__storageRestoreCalls.push({ uploadId, accessToken: options?.accessToken });
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 2;
  const context = canvas.getContext("2d");
  context.fillStyle = "#336699";
  context.fillRect(0, 0, 2, 2);
  return await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
 }
};
window.ASTRAMemory = {
 ensureConversation() {},
 getCurrentMessages() { return memory.messages.slice(); },
 getCurrentConversationId() { return "browser-conversation-1"; },
 saveCurrentMessages(messages) { memory.messages = JSON.parse(JSON.stringify(messages)); return true; },
 getMemories() { return []; },
 searchConversations() { return []; },
 getConversations() { return []; }
};
window.ASTRASupabase = { auth: { async getSession() {
 return { data: { session: { access_token: "__TOKEN__" } }, error: null };
} } };
</script>
<script src="/astra-project-preview-runtime.js"></script><script src="/astra-page.js"></script></body></html>`.replace("__TOKEN__", TOKEN);
}

async function startFixtureServer() {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(fixtureHtml());
      return;
    }
    if (pathname === "/astra-page.js" || pathname === "/astra-project-preview-runtime.js" || pathname === "/astra-queue-client.mjs") {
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

test("code-first platform game requests bypass the paused image backend preflight", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const prompt = "Create a complete, genuinely playable original 2D side-scrolling platform adventure game. IMPORTANT ARTWORK REQUIREMENT: Do NOT call the image-generation engine or any external image API. Generate all visuals programmatically using HTML Canvas, JavaScript drawing, inline SVG markup and CSS. Create original characters, enemies, environments, collectibles and animations using code. Do not use copyrighted Mario/Nintendo assets. GAMEPLAY: Smooth camera-follow side-scrolling, player movement, jumping and gravity, platform collision detection, collectible coins and scoring, obstacles and moving enemies, keyboard and mobile touch controls, lives, game-over and victory screens, restart button and multiple level sections. TECHNICAL REQUIREMENTS: Deliver index.html, styles.css and app.js. Package all files into a downloadable ZIP. Keep JavaScript external and ensure all files work offline.";
  let healthChecks = 0;
  let chatRequests = 0;
  const projectTargets = [];
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (request.method() === "GET") {
        const pathname = new URL(request.url()).pathname;
        if (pathname === "/health/creative") healthChecks += 1;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          apiVersion: "astra-private-queue-v1", imageGeneration: "private-queue", enabled: false
        }) });
        return;
      }
      const pathname = new URL(request.url()).pathname;
      if (pathname.endsWith("/agent/plan")) {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ handled: false }) });
        return;
      }
      if (pathname.endsWith("/agent/create-project")) {
        chatRequests += 1;
        projectTargets.push(request.postDataJSON()?.target);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          ok: true,
          mode: "static-source-only",
          artifact: {
            name: "Original Platform Game",
            files: [
              { path: "index.html", content: "<!doctype html><html><head><link rel=\"stylesheet\" href=\"styles.css\"></head><body><canvas id=\"game\"></canvas><script src=\"app.js\" defer></script></body></html>", mimeType: "text/html" },
              { path: "styles.css", content: "canvas { display:block; }", mimeType: "text/css" },
              { path: "app.js", content: "document.addEventListener('DOMContentLoaded', () => {});", mimeType: "text/javascript" }
            ],
            summary: { totalBytes: 180 },
            entry: "index.html",
            warnings: []
          }
        }) });
        return;
      }
      chatRequests += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        reply: "Game project request reached the normal ASTRA project/chat pipeline."
      }) });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill(prompt);
    await page.locator("#astraForm button[type='submit']").click();
    await page.getByText(/I've created \\*\\*Original Platform Game\\*\\*/).waitFor({ timeout: 10000 });
    await page.getByRole("button", { name: /Download complete project/ }).waitFor({ timeout: 5000 });
    assert.equal(healthChecks, 0, "code-first game request must not probe the paused image engine");
    assert.equal(chatRequests, 1, "game source request should use the static web project generator");
    assert.deepEqual(projectTargets, ["web"], "game projects must use the validated web target");
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("authenticated ASTRA chat submits an image request and renders the mocked private result inline", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const calls = [];
  const prompt = "Create an educational illustration of Saturn and its rings";
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" },
          contentType: "application/json", body: JSON.stringify({
            apiVersion: "astra-private-queue-v1",
            imageGeneration: "private-queue",
            enabled: true
          }) });
        return;
      }
      const authorization = request.headers()["authorization"] || "";
      const body = request.postDataJSON();
      calls.push({ authorization, body });
      if (authorization !== "Bearer " + TOKEN) {
        await route.fulfill({ status: 401, headers: { "Access-Control-Allow-Origin": "*" },
          contentType: "application/json", body: JSON.stringify({ error: "Authentication required" }) });
        return;
      }
      let payload;
      let status = 200;
      if (body.message) {
        payload = { reply: "I've accepted your image request. I'll show the result here.",
          queueJob: { job_id: JOB_ID, status: "queued" } };
        status = 202;
      } else if (body.queueAction?.operation === "status") {
        payload = { status: "succeeded", job: { id: JOB_ID, status: "succeeded" } };
      } else if (body.queueAction?.operation === "asset-url") {
        payload = { asset_url: ASSET_URL, mime_type: "image/png" };
      } else {
        payload = { error: "Unexpected browser test request" };
        status = 400;
      }
      await route.fulfill({ status, headers: { "Access-Control-Allow-Origin": "*" },
        contentType: "application/json", body: JSON.stringify(payload) });
    });
    await page.route(ASSET_URL, route => route.fulfill({
      status: 200, contentType: "image/png", body: PNG
    }));
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill(prompt);
    await page.locator("#astraForm button[type='submit']").click();
    await page.waitForFunction(() => {
      const image = document.querySelector(".astra-generated-image");
      return image && image.complete && image.naturalWidth === 1;
    }, null, { timeout: 10000 });

    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => call.authorization === "Bearer " + TOKEN));
    assert.equal(calls[0].body.message, prompt);
    assert.deepEqual(calls[1].body.queueAction, { operation: "status", jobId: JOB_ID });
    assert.deepEqual(calls[2].body.queueAction, { operation: "asset-url", jobId: JOB_ID });
    assert.equal(await page.locator(".astra-generated-image").count(), 1);
    const stored = await page.evaluate(() => window.ASTRAMemory.getCurrentMessages());
    assert.ok(stored.some(item => item.role === "assistant" &&
      item.content.includes("[[ASTRA_IMAGE_JOB:22222222-2222-4222-8222-222222222222]]")));
    assert.equal(JSON.stringify(stored).includes("assets.example"), false);
  } finally {
    await browser.close();
    await fixture.close();
  }
});


// Exercise archived attachment parsing, signed-in retrieval, and bounded preview rendering.
test("reopened local chat restores a native image attachment using the signed-in account", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(fixture.url + "?restore=1");
    try {
      await page.waitForFunction(() => {
        const image = document.querySelector(".astra-user-attachment");
        return image && image.complete && image.naturalWidth === 2;
      }, null, { timeout: 10000 });
    } catch (error) {
      const diagnostics = await page.evaluate(() => ({
        status: document.querySelector("#astraStatus")?.textContent,
        storageCalls: window.__storageRestoreCalls,
        messages: [...document.querySelectorAll(".astra-message-content")].map(node => node.innerText),
        attachmentCount: document.querySelectorAll(".astra-user-file-attachment").length
      }));
      throw new Error(error.message + " · diagnostics=" + JSON.stringify(diagnostics));
    }
    assert.equal(await page.locator(".astra-user-attachment").count(), 1);
    const calls = await page.evaluate(() => window.__storageRestoreCalls);
    assert.deepEqual(calls, [{
      uploadId: "33333333-3333-4333-8333-333333333333",
      accessToken: TOKEN
    }]);
    assert.match(await page.locator(".astra-message-content").first().innerText(), /Review this image/);
    assert.match(await page.locator(".astra-user-file-attachment").innerText(), /sample\.png/);
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("ASTRA refuses to submit when the browser has no authenticated session", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  let apiCalls = 0;
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      apiCalls += 1;
      await route.fulfill({ status: 500, body: "Unexpected API call" });
    });
    await page.goto(fixture.url);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("astra-auth-changed", { detail: { user: null } })));
    await page.locator("#astraInput").fill("Create an educational image of Saturn");
    await page.locator("#astraForm button[type='submit']").click();
    await page.locator("#astraStatus").filter({ hasText: "SIGN IN REQUIRED" }).waitFor();
    assert.equal(apiCalls, 0);
  } finally {
    await browser.close();
    await fixture.close();
  }
});


test("short casual game requests render an isolated chat preview instead of source listings", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const prompt = "Bro, make me a small playable game where I can jump over obstacles and collect coins.";
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/agent/create-project")) {
        assert.equal(request.postDataJSON()?.target, "web");
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          ok: true,
          mode: "static-source-only",
          artifact: {
            name: "Coin Jumper",
            files: [
              { path: "index.html", content: "<!doctype html><html><head><link rel='stylesheet' href='styles.css'></head><body><button id='jump'>Jump</button><p id='status'>Ready</p><script src='app.js' defer></script></body></html>", mimeType: "text/html" },
              { path: "styles.css", content: "body { font-family: sans-serif; }", mimeType: "text/css" },
              { path: "app.js", content: "document.querySelector('#jump').addEventListener('click', () => document.querySelector('#status').textContent = 'Jumped!');", mimeType: "text/javascript" }
            ],
            summary: { totalBytes: 220 },
            entry: "index.html",
            warnings: []
          }
        }) });
        return;
      }
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Unexpected route" }) });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill(prompt);
    await page.locator("#astraForm button[type='submit']").click();
    const preview = page.locator("iframe[title='ASTRA interactive project preview']");
    await preview.waitFor({ timeout: 10000 });
    await preview.contentFrame().getByRole("button", { name: "Jump" }).click();
    await preview.contentFrame().getByText("Jumped!").waitFor();
    assert.equal(await page.getByRole("button", { name: /Download complete project/ }).count(), 0);
    assert.equal(await preview.evaluate(node => node.parentElement.querySelectorAll("ul a").length), 0);
  } finally {
    await browser.close();
    await fixture.close();
  }
});


test("ASTRA renders validated native chart blocks in chat without exposing chart JSON as code", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const prompt = "Analyse these monthly sales figures and show the trend: Jan 12, Feb 18, Mar 15.";
  const chartBlocks = [
    { chartType: "line", title: "Monthly sales trend", xKey: "month", series: [{ dataKey: "sales", label: "Sales" }], data: [{ month: "Jan", sales: 12 }, { month: "Feb", sales: 18 }, { month: "Mar", sales: 15 }] },
    { chartType: "bar", title: "Category comparison", xKey: "category", series: [{ dataKey: "value", label: "Value" }], data: [{ category: "A", value: 12 }, { category: "B", value: 18 }] },
    { chartType: "scatter", title: "Variable relationship", xKey: "x", xAxisLabel: "Variable X", series: [{ dataKey: "value", label: "Variable Y" }], data: [{ x: 1, value: 2 }, { x: 2, value: 4 }] },
    { chartType: "pie", title: "Share by group", xKey: "group", series: [{ dataKey: "share", label: "Share" }], data: [{ group: "A", share: 6 }, { group: "B", share: 4 }] },
    { chartType: "histogram", title: "Distribution", xKey: "bin", series: [{ dataKey: "count", label: "Count" }], data: [{ bin: "0–10", count: 2 }, { bin: "10–20", count: 5 }] }
  ];
  const reply = [
    "Here are the most useful views of the supplied figures.",
    ...chartBlocks.flatMap(chart => ["", "```astra-chart", JSON.stringify(chart), "```"])
  ].join("\n");
  let submittedBody = null;
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          apiVersion: "astra-private-queue-v1", imageGeneration: "private-queue", enabled: false
        }) });
        return;
      }
      submittedBody = request.postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply }) });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill(prompt);
    await page.locator("#astraForm button[type='submit']").click();
    const chart = page.locator(".astra-data-chart svg").first();
    await chart.waitFor({ timeout: 10000 });
    assert.equal(await chart.getAttribute("role"), "img");
    assert.match(await chart.getAttribute("aria-label"), /Monthly sales trend/);
    assert.equal(await page.locator(".astra-code-block").count(), 0);
    assert.equal(await page.locator(".astra-data-chart").count(), 5);
    assert.equal(await page.locator(".astra-data-chart svg").count(), 5);
    const barChart = page.locator('.astra-data-chart svg[aria-label="Category comparison"]');
    assert.equal(await barChart.count(), 1, "category comparison chart should be rendered exactly once");
    const barChartText = await barChart.locator("text").allTextContents();
    assert.ok(barChartText.some(value => value.trim() === "12"), "bar chart should print the first exact value");
    assert.ok(barChartText.some(value => value.trim() === "18"), "bar chart should print the second exact value");
    assert.ok(barChartText.some(value => value.trim() === "A") && barChartText.some(value => value.trim() === "B"), "bar chart should label its categories");
    assert.ok((await barChart.locator("rect").count()) >= 2, "bar chart should render visible bars");
    assert.equal(submittedBody.message, prompt);
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("malformed ASTRA chart blocks safely fall back to readable source instead of crashing chat", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          apiVersion: "astra-private-queue-v1", imageGeneration: "private-queue", enabled: false
        }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        reply: "Chart payload follows.\n\n```astra-chart\n{not valid json}\n```"
      }) });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill("Please visualize the supplied dataset.");
    await page.locator("#astraForm button[type='submit']").click();
    await page.locator(".astra-code-block").waitFor({ timeout: 10000 });
    assert.equal(await page.locator(".astra-data-chart").count(), 0);
    assert.match(await page.locator(".astra-code-block code").innerText(), /not valid json/);
  } finally {
    await browser.close();
    await fixture.close();
  }
});


test("interactive educational simulation requests render a live preview even when phrased as an explanation", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const prompt = "Explain black holes with an interactive visual simulation.";
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/agent/create-project")) {
        assert.equal(request.postDataJSON()?.target, "web");
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          ok: true,
          mode: "static-source-only",
          artifact: {
            name: "Black Hole Explorer",
            files: [
              { path: "index.html", content: "<!doctype html><html><body><button id='toggle'>Start simulation</button><p id='state'>Paused</p><script src='app.js'></script></body></html>", mimeType: "text/html" },
              { path: "app.js", content: "document.querySelector('#toggle').addEventListener('click', () => document.querySelector('#state').textContent = 'Simulation running');", mimeType: "text/javascript" }
            ],
            summary: { totalBytes: 180 },
            entry: "index.html",
            warnings: []
          }
        }) });
        return;
      }
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Unexpected route" }) });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill(prompt);
    await page.locator("#astraForm button[type='submit']").click();
    const preview = page.locator("iframe[title='ASTRA interactive project preview']");
    await preview.waitFor({ timeout: 10000 });
    await preview.contentFrame().getByRole("button", { name: "Start simulation" }).click();
    await preview.contentFrame().getByText("Simulation running").waitFor();
    assert.equal(await page.getByRole("button", { name: /Download complete project/ }).count(), 0);
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("explicit combined output requests show both the live preview and downloadable project files", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const prompt = "Make a small quiz app, show it in chat and also let me download all files.";
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/agent/create-artifact")) {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          ok: true,
          mode: "local-artifact-source-only",
          artifact: {
            name: "Mini Quiz",
            files: [
              { path: "index.html", content: "<!doctype html><html><body><h1>Quiz</h1></body></html>", mimeType: "text/html" }
            ],
            summary: { totalCharacters: 50 },
            warnings: []
          }
        }) });
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          apiVersion: "astra-private-queue-v1", imageGeneration: "private-queue", enabled: false
        }) });
        return;
      }
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Unexpected route" }) });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill(prompt);
    await page.locator("#astraForm button[type='submit']").click();
    await page.locator("iframe[title='ASTRA interactive project preview']").waitFor({ timeout: 10000 });
    await page.getByRole("button", { name: /Download complete project/ }).waitFor({ timeout: 10000 });
    assert.equal(await page.locator("iframe[title='ASTRA interactive project preview']").evaluate(node => node.parentElement.querySelectorAll("ul a").length), 1);
  } finally {
    await browser.close();
    await fixture.close();
  }
});

test("comparison fallback emits a native chart for the exact monthly sales prompt", () => {
  const prompt = "Compare these sales figures: Jan 120, Feb 180, Mar 150";
  const enhanced = ensureNativeComparisonChart("February was the strongest month.", prompt);
  const fence=String.fromCharCode(96).repeat(3);
  const payload = enhanced.match(new RegExp(fence+"astra-chart\\s*([\\s\\S]*?)\\s*"+fence));
  assert.ok(payload, "native chart payload should be fenced");
  const chart = JSON.parse(payload[1]);
  assert.equal(chart.chartType, "bar");
  assert.equal(chart.xAxisLabel, "Month");
  assert.equal(chart.yAxisLabel, "Sales");
  assert.deepEqual(chart.data, [
    { month: "January", sales: 120 },
    { month: "February", sales: 180 },
    { month: "March", sales: 150 }
  ]);
});
test("comparison fallback respects text-only requests and avoids duplicate chart blocks", () => {
  const prompt = "Compare these sales figures: Jan 120, Feb 180, Mar 150";
  assert.equal(ensureNativeComparisonChart("Short answer", prompt + " — text only"), "Short answer");
  const fence=String.fromCharCode(96).repeat(3);
  const existing = "Already charted.\n\n"+fence+"astra-chart\n{}\n"+fence;
  assert.equal(ensureNativeComparisonChart(existing, prompt), existing);
});
test("unrelated attached code is excluded from a sales comparison prompt", () => {
  const code = "function calculateAverage(numbers) { let total = 0; for (let i = 0; i <= numbers.length; i++) total += numbers[i]; } function getUserMessage(username) { return username.toUpperCase(); }";
  assert.equal(isDocumentRelevantToQuestion("bug test.txt", code, "Compare these sales figures: Jan 120, Feb 180, Mar 150"), false);
  assert.equal(isDocumentRelevantToQuestion("bug test.txt", code, "Please review the code in bug test.txt"), true);
  assert.equal(isDocumentRelevantToQuestion("bug test.txt", code, "Explain the calculateAverage function"), true);
});


test("interactive dashboard requests render an in-chat preview instead of invoking the file generator", async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const projectTargets = [];
  let artifactCalls = 0;
  const prompt = [
    "Build an interactive Student Management Dashboard and display it directly as a LIVE, WORKING PREVIEW inside this chat.",
    "Add students with names, classes and marks; show a table; calculate average marks and student count; add search, filtering, editing and deleting; include an interactive performance chart.",
    "Render the actual interactive dashboard directly inside the ASTRA chat interface. I must be able to use the controls in the preview.",
    "Do not generate separate HTML, CSS, or JavaScript files. Do not provide only source code, screenshots, descriptions, or downloadable files."
  ].join("\n");
  try {
    const page = await browser.newPage();
    await page.route("https://worker.example/**", async route => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization"
        }});
        return;
      }
      if (pathname.endsWith("/agent/create-artifact")) {
        artifactCalls += 1;
        await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({
          ok: false, error: "The file generator must not be used for an in-chat preview."
        }) });
        return;
      }
      if (pathname.endsWith("/agent/create-project")) {
        projectTargets.push(request.postDataJSON()?.target);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          ok: true,
          mode: "static-source-only",
          artifact: {
            name: "Student Management Dashboard",
            files: [
              { path: "index.html", content: "<!doctype html><html><head><title>Student Dashboard</title><link rel=\"stylesheet\" href=\"styles.css\"></head><body><h1>Student Management Dashboard</h1><button id=\"add\">Add student</button><script src=\"app.js\" defer></script></body></html>", mimeType: "text/html" },
              { path: "styles.css", content: "body { font-family: sans-serif; padding: 20px; }", mimeType: "text/css" },
              { path: "app.js", content: "document.querySelector('#add').addEventListener('click', () => { document.body.dataset.clicked = 'yes'; });", mimeType: "text/javascript" }
            ],
            summary: { totalBytes: 300 },
            entry: "index.html",
            warnings: []
          }
        }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        reply: "Unexpected route; dashboard preview was not selected."
      }) });
    });
    await page.goto(fixture.url);
    await page.locator("#astraInput").fill(prompt);
    await page.locator("#astraForm button[type='submit']").click();
    const preview = page.locator('iframe[title="ASTRA interactive project preview"]');
    await preview.waitFor({ timeout: 10000 });
    const frame = page.frameLocator('iframe[title="ASTRA interactive project preview"]');
    await frame.getByRole("heading", { name: "Student Management Dashboard" }).waitFor();
    await frame.getByRole("button", { name: "Add student" }).click();
    assert.equal(await frame.locator("body").getAttribute("data-clicked"), "yes",
      "the rendered in-chat preview must execute its local interaction in the sandbox");
    assert.deepEqual(projectTargets, ["web"], "interactive dashboards must use the static web preview pipeline");
    assert.equal(artifactCalls, 0, "in-chat preview requests must never invoke the downloadable-file generator");
    assert.equal(await page.getByText("DOWNLOADABLE PROJECT FILES").count(), 0,
      "preview-only output must not expose a downloadable file list");
  } finally {
    await browser.close();
    await fixture.close();
  }
});
