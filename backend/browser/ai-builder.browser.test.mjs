import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(process.cwd());
const FILES = new Set(["ai-builder.html", "ai-builder.css", "ai-builder.js", "ai-builder-project.mjs"]);

async function startServer() {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const file = pathname === "/" ? "ai-builder.html" : pathname.slice(1);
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

test("AI Builder saves, reloads, validates and exports a local model project without uploading dataset bytes", async () => {
  const fixture = await startServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const externalRequests = [];
    page.on("request", request => {
      if (!request.url().startsWith(fixture.url)) externalRequests.push(request.url());
    });
    await page.goto(fixture.url);

    assert.equal(await page.title(), "ASTRA AI Builder — ASTRALORE");
    assert.equal(await page.getByRole("button", { name: /TRAIN MODEL/i }).isDisabled(), true);

    await page.locator("#projectName").fill("Astronomy Tutor");
    await page.locator("#goal").fill("Create a study assistant that explains astronomy concepts for beginners.");
    await page.locator("#baseModelId").fill("google/gemma-4-26b-it");
    await page.locator("#datasetFiles").setInputFiles({
      name: "astronomy.jsonl",
      mimeType: "application/json",
      buffer: Buffer.from('{"prompt":"Explain Venus","response":"Venus is a planet."}\n')
    });
    assert.equal(await page.locator(".dataset-row").count(), 1);
    assert.match(await page.locator(".dataset-row").innerText(), /astronomy\.jsonl/);

    await page.getByRole("button", { name: "VALIDATE CONFIG" }).click();
    await page.locator(".validation-summary.valid").waitFor();
    await page.getByRole("button", { name: "SAVE PROJECT" }).click();
    await page.locator("#builderStatus").filter({ hasText: "PROJECT SAVED LOCALLY" }).waitFor();

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("astralore.ai-builder.projects.v1")));
    assert.equal(stored.length, 1);
    assert.equal(stored[0].project.name, "Astronomy Tutor");
    assert.equal(stored[0].project.datasetFiles[0].name, "astronomy.jsonl");
    assert.equal(stored[0].project.trainingEnabled, false);

    await page.reload();
    assert.equal(await page.locator("#projectName").inputValue(), "Astronomy Tutor");
    assert.equal(await page.locator(".dataset-row").count(), 1);
    await page.getByRole("button", { name: "EXPORT JSON" }).click();
    await page.locator("#builderStatus").filter({ hasText: "PROJECT CONFIGURATION EXPORTED" }).waitFor();
    assert.deepEqual(externalRequests, []);

    await page.locator("#learningRate").fill("1");
    await page.getByRole("button", { name: "VALIDATE CONFIG" }).click();
    await page.locator(".validation-summary.invalid").waitFor();
    assert.match(await page.locator(".validation-summary").innerText(), /safe configuration bounds/i);
    await context.close();
  } finally {
    await browser.close();
    await fixture.close();
  }
});
