import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const routes = [
  "/index.html", "/astra.html", "/3d-lab.html", "/encyclopaedia.html",
  "/mic-test.html", "/product.html", "/quiz.html", "/roadmap.html",
  "/software-builder.html", "/teams.html", "/website-studio.html",
  "/workspace.html", "/workspace/index.html", "/cloud/index.html",
  "/behavior-passport.html", "/sample-passport.html", "/workflow.html"
];
const mime = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".wasm": "application/wasm", ".webmanifest": "application/manifest+json"
};

test("whole-site route smoke: every public HTML page and its local scripts/styles load on desktop and mobile", async () => {
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
      const relative = pathname.replace(/^\//, "");
      const target = path.resolve(root, relative);
      if (target !== root && !target.startsWith(root + path.sep)) {
        res.writeHead(403); res.end(); return;
      }
      const body = await readFile(target);
      res.writeHead(200, {
        "content-type": mime[path.extname(target).toLowerCase()] || "application/octet-stream",
        "cache-control": "no-store"
      });
      res.end(body);
    } catch {
      res.writeHead(404); res.end("Not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const failures = [];

  try {
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
    for (const route of routes) {
      const assetFailures = [];
      const onResponse = response => {
        const request = response.request();
        if (request.url().startsWith(`http://127.0.0.1:`) &&
            ["script", "stylesheet"].includes(request.resourceType()) &&
            response.status() >= 400) {
          assetFailures.push(`${response.status()} ${request.url()}`);
        }
      };
      page.on("response", onResponse);
      const response = await page.goto(`http://127.0.0.1:${address.port}${route}`, { waitUntil: "domcontentloaded" });
      assert.equal(response?.status(), 200, `${route} should return HTTP 200`);
      await page.locator("body").waitFor({ state: "visible" });
      const desktop = await page.evaluate(() => ({
        title: document.title,
        textLength: (document.body?.innerText || "").trim().length,
        bodyPresent: !!document.body
      }));
      assert.equal(desktop.bodyPresent, true, `${route} should render a body`);
      assert.ok(desktop.title.trim(), `${route} should have a document title`);
      assert.ok(desktop.textLength > 20, `${route} should render meaningful page content`);
      await page.setViewportSize({ width: 390, height: 844 });
      const mobile = await page.evaluate(() => ({
        bodyPresent: !!document.body,
        viewportWidth: document.documentElement.clientWidth
      }));
      assert.equal(mobile.bodyPresent, true, `${route} should remain mounted at mobile width`);
      assert.equal(mobile.viewportWidth, 390, `${route} should use the requested mobile viewport`);
      await page.waitForTimeout(50);
      page.off("response", onResponse);
      failures.push(...assetFailures.map(item => `${route}: ${item}`));
    }
    assert.deepEqual(failures, [], "all local JavaScript and stylesheet assets should load successfully");
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
