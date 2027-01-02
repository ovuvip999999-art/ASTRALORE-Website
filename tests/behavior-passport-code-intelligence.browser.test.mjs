import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");

const root = process.cwd();
const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript", ".css":"text/css" };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
    if (pathname === "/__compiler/typescript.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(await readFile(resolve(root, "node_modules/typescript/lib/typescript.js")));
      return;
    }
    const file = resolve(root, "." + pathname);
    if (file !== root && !file.startsWith(root + sep)) throw new Error("Invalid path");
    response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
    response.end(await readFile(file));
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
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.addInitScript(() => { window.ASTRA_TYPESCRIPT_COMPILER_URL = "/__compiler/typescript.js"; });
  await page.goto(`http://127.0.0.1:${address.port}/behavior-passport-studio.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.documentElement.dataset.studioReady === "true", { timeout: 10000 });
  page.on("dialog", dialog => dialog.accept("Code Intelligence regression"));
  await page.locator("#new-starter").click();
  await page.locator("#code-editor").waitFor();
  await page.locator(".code-build-summary").waitFor({ timeout: 5000 });
  await page.locator("#file-tree button[data-path]").filter({ hasText: "app.js" }).click();
  const editor = page.locator("#code-editor");
  const lastGoodPreview = await page.locator("#preview-frame").getAttribute("srcdoc");
  await editor.fill('const message = "broken\nconsole.log(message);');
  await page.getByText(/line break before its closing quote/i).waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.querySelector("#preview-status")?.textContent.includes("Preview blocked"));
  assert.equal(await page.locator("#preview-frame").getAttribute("srcdoc"), lastGoodPreview, "A syntax error must not blank the last working preview.");
  await page.locator('[data-code-repair-preview]').first().click();
  await page.locator('[data-code-repair-apply]').click();
  await page.waitForFunction(() => document.querySelector("#code-editor").value === 'const message = "broken"\nconsole.log(message);');
  await page.waitForFunction(() => document.querySelector("#preview-status")?.textContent.includes("Preview running"), { timeout: 10000 });
  assert.equal(await editor.inputValue(), 'const message = "broken"\nconsole.log(message);');
  await page.locator("#file-tree button[data-path]").filter({ hasText: "styles.css" }).click();
  await editor.fill(".card { color: red;");
  await page.waitForFunction(() => /UNCLOSED_DELIMITER/.test(document.querySelector("#bottom-problems")?.textContent || ""));
  await page.locator("#file-tree button[data-path]").filter({ hasText: "app.js" }).click();
  await editor.fill("const atomicValue = 'unfinished");
  await page.waitForFunction(() => !!document.querySelector("[data-code-repair-atomic-preview]"), { timeout: 10000 });
  await page.waitForFunction(() => /TypeScript Compiler/.test(document.querySelector("#bottom-problems")?.textContent || ""), { timeout: 15000 });
  await page.locator("[data-code-repair-atomic-preview]").click();
  await page.locator(".code-repair-file").nth(1).waitFor({ timeout: 5000 });
  await page.locator("[data-code-repair-atomic-apply]").click();
  await page.waitForFunction(() => !document.querySelector(".code-repair-preview"), { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector("#bottom-problems")?.textContent.includes("Code Health · No issues found"), { timeout: 15000 });
  assert.equal(await editor.inputValue(), "const atomicValue = 'unfinished'");
  await page.locator("#file-tree button[data-path]").filter({ hasText: "styles.css" }).click();
  assert.equal(await editor.inputValue(), ".card { color: red;}");
  await page.locator("#file-tree button[data-path]").filter({ hasText: "app.js" }).click();


  const lastGoodPreviewBeforeCompilerError = await page.locator("#preview-frame").getAttribute("srcdoc");
  await editor.fill("const compilerMustCatchThis = ;");
  await page.waitForFunction(() => /TypeScript Compiler|Compiler unavailable/.test(document.querySelector("#bottom-problems")?.textContent || ""), { timeout: 15000 });
  const compilerPanel = await page.locator("#bottom-problems").innerText();
  if (!/TypeScript Compiler/.test(compilerPanel)) throw new Error("Compiler failed to load in browser: " + compilerPanel);
  await page.waitForFunction(() => /TS\d+/.test(document.querySelector("#bottom-problems")?.textContent || ""), { timeout: 10000 });
  await page.getByText(/Root-cause analysis/).waitFor({ timeout: 5000 });
  await page.locator(".code-root-cause").first().waitFor({ timeout: 5000 });
  assert.match(await page.locator(".code-root-cause").first().innerText(), /syntax/i);
  await page.waitForFunction(() => document.querySelector("#preview-status")?.textContent.includes("Preview blocked"), { timeout: 10000 });
  assert.equal(await page.locator("#preview-frame").getAttribute("srcdoc"), lastGoodPreviewBeforeCompilerError, "Compiler errors must preserve the last working preview.");

  await editor.fill("const compilerMustCatchThis = 42;");
  await page.waitForFunction(() => document.querySelector("#preview-status")?.textContent.includes("Preview running"), { timeout: 10000 });
  await page.waitForFunction(() => /TypeScript Compiler/.test(document.querySelector("#bottom-problems")?.textContent || ""), { timeout: 10000 });
  const previewFrame = page.frames().find(frame => frame !== page.mainFrame());
  await previewFrame.evaluate(() => parent.postMessage({
    source: "BP_STUDIO_PREVIEW",
    kind: "error",
    detail: "TypeError: runtime regression\n    at render (http://localhost:5173/app.js:3:2)"
  }, "*"));
  await page.waitForFunction(() => /RUNTIME_ERROR/.test(document.querySelector("#bottom-problems")?.textContent || ""), { timeout: 5000 });
  await page.locator('[data-code-open="app.js"][data-code-line="3"]').waitFor({ timeout: 5000 });
  assert.deepEqual(pageErrors, []);
  console.log("PASS: compiler catches syntax errors, root-cause analysis appears, and preview stays blocked until corrected");
} finally {
  await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
