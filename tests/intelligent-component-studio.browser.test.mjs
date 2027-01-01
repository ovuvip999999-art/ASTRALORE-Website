import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const root = process.cwd();
const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript", ".css":"text/css" };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
    const file = resolve(root, "." + pathname);
    if (file !== root && !file.startsWith(root + sep)) throw new Error("Invalid path");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
});

await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const address = server.address();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.on("pageerror", error => { throw error; });
  await page.route("https://cdn.jsdelivr.net/**", route => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: "window.supabase = undefined;"
  }));
  await page.goto(`http://127.0.0.1:${address.port}/website-studio.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    const editor = document.querySelector("#editor");
    return editor && !editor.disabled && document.querySelector("#project-checks");
  }, { timeout: 15000 });

  await page.locator("#file-list button").filter({ hasText: "app.js" }).click();
  const editor = page.locator("#editor");
  await editor.fill('const title = "broken');
  await page.getByText(/not terminated/i).waitFor({ timeout: 5000 });
  const preview = page.locator('#project-checks a[data-repair-action="preview"]').first();
  await preview.click();
  await page.locator("#repair-preview").waitFor();
  assert.match(await page.locator("#repair-preview").innerText(), /Close the unterminated string/);
  await page.locator('#repair-preview a[data-repair-action="apply"]').click();
  await page.waitForFunction(() => document.querySelector("#editor").value === 'const title = "broken"');
  assert.equal(await editor.inputValue(), 'const title = "broken"');

  await page.locator('#project-checks a[data-repair-action="undo"]').click();
  await page.waitForFunction(() => document.querySelector("#editor").value === 'const title = "broken');
  assert.equal(await editor.inputValue(), 'const title = "broken');
  assert.equal(await page.locator("#project-checks button").count(), 0);
  console.log("PASS: Studio diagnostics, inline preview, safe apply, undo, and no-extra-button constraint");
} finally {
  await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
