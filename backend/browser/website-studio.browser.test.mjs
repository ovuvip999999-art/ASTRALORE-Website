import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(process.cwd());
const FILES = new Set([
  "website-studio.html",
  "website-studio.css",
  "website-studio.js",
  "astra-config.js",
  "backend/website-zip.mjs",
  "backend/website-zip-import.mjs"
]);

async function startServer() {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const file = pathname === "/" ? "website-studio.html" : pathname.slice(1);
    if (!FILES.has(file)) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    const content = await readFile(resolve(ROOT, file));
    const type = file.endsWith(".html") ? "text/html; charset=utf-8"
      : file.endsWith(".css") ? "text/css; charset=utf-8"
        : "text/javascript; charset=utf-8";
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    response.end(content);
  });
  await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    url: "http://127.0.0.1:" + address.port,
    close: () => new Promise((resolveClose, reject) =>
      server.close(error => error ? reject(error) : resolveClose()))
  };
}

test("Website Studio autosaves, restores, switches projects, previews in a sandbox, and round-trips ZIP", async () => {
  const fixture = await startServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const externalRequests = [];
    page.on("request", request => {
      const url = request.url();
      const expectedExternalAsset =
        url.startsWith("https://cdn.jsdelivr.net/") ||
        url.startsWith("https://fonts.googleapis.com/") ||
        url.startsWith("https://fonts.gstatic.com/");
      if (!url.startsWith(fixture.url) && !expectedExternalAsset) externalRequests.push(url);
    });
    await page.route("https://cdn.jsdelivr.net/**", route => route.fulfill({
      status: 200, contentType: "application/javascript", body: "window.supabase = undefined;"
    }));

    await page.goto(fixture.url);
    await page.locator("#status").filter({ hasText: "Workspace restored on this device" }).waitFor();

    const projectHtml = "<!doctype html><html><head><title>Studio QA</title><link rel='stylesheet' href='styles.css'></head><body><h1>Preview works</h1><script src='app.js'></script></body></html>";
    await page.locator("#editor").fill(projectHtml);
    await page.locator("#project-name").fill("Studio QA");
    await page.locator("#status").filter({ hasText: "Saved on this device" }).waitFor();

    await page.locator("#preview").click();
    await page.frameLocator("#preview-frame").locator("h1").filter({ hasText: "Preview works" }).waitFor();
    assert.equal(await page.locator("#preview-frame").getAttribute("sandbox"), "allow-scripts");

    await page.locator("#check-project").click();
    assert.match(await page.locator("#project-checks").innerText(), /PASS: project structure/);

    await page.reload();
    await page.locator("#status").filter({ hasText: "Workspace restored on this device" }).waitFor();
    assert.equal(await page.locator("#project-name").inputValue(), "Studio QA");
    assert.equal(await page.locator("#editor").inputValue(), projectHtml);

    await page.locator("#new-project").click();
    await page.locator("#status").filter({ hasText: "New project created; previous projects are preserved" }).waitFor();
    const options = await page.locator("#project-picker option").allTextContents();
    assert.ok(options.some(value => value.includes("Studio QA")));

    await page.locator("#project-picker").selectOption({ label: "Studio QA" });
    await page.locator("#status").filter({ hasText: "Opened local project" }).waitFor();
    assert.equal(await page.locator("#editor").inputValue(), projectHtml);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#download").click()
    ]);
    assert.match(download.suggestedFilename(), /Studio-QA\.zip$/i);
    const zipPath = await download.path();
    assert.ok(zipPath);

    await page.locator("#import-zip-input").setInputFiles(zipPath);
    await page.locator("#status").filter({ hasText: "Imported 3 files as a new local project" }).waitFor();
    assert.equal(await page.locator("#editor").inputValue(), projectHtml);
    assert.deepEqual(externalRequests, []);
    await context.close();
  } finally {
    await browser.close();
    await fixture.close();
  }
});
