import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, join, extname, sep } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(process.cwd());
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

async function startWorkspaceServer() {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      let target = resolve(ROOT, "." + pathname);
      if (target !== ROOT && !target.startsWith(ROOT + sep)) {
        response.writeHead(403);
        response.end("Forbidden");
        return;
      }
      const info = await stat(target);
      if (info.isDirectory()) target = join(target, "index.html");
      const body = await readFile(target);
      response.writeHead(200, {
        "Content-Type": MIME[extname(target)] || "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end("Not found");
    }
  });
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  return {
    url: "http://127.0.0.1:" + address.port,
    close: () => new Promise((resolveClose, reject) =>
      server.close(error => error ? reject(error) : resolveClose()))
  };
}

test("Behavior Passport is usable in the Workspace and compares two observed versions", async () => {
  const fixture = await startWorkspaceServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.route("https://**", route => route.abort());
    await page.goto(fixture.url + "/workspace/", { waitUntil: "domcontentloaded" });

    await page.locator('[data-view="tools"]').click();
    const card = page.locator('[data-tool="behavior-passport"]');
    await card.waitFor({ state: "visible" });
    await card.click();

    await page.locator("#bp-name").fill("formatLabel");
    await page.locator("#bp-version").fill("1.0.0");
    await page.locator("#bp-source").fill("export function formatLabel(value) { return String(value); }");
    const passing = [{
      id: "basic-input", status: "passed", inputTypes: { value: "string" },
      outputType: "string", effects: [], stateChanges: [], durationMs: 2
    }];
    await page.locator("#bp-observations").fill(JSON.stringify(passing));
    await page.locator('[data-tool-action="bp-create"]').click();
    await page.getByText(/Passport created/).waitFor();
    const before = await page.locator("#bp-after").inputValue();
    const beforePassport = JSON.parse(before);
    assert.equal(beforePassport.format, "behavior-passport/v1");
    assert.equal(JSON.stringify(beforePassport).includes("export function formatLabel"), false);

    await page.locator("#bp-version").fill("2.0.0");
    const changed = [{
      id: "basic-input", status: "failed", inputTypes: { value: "string" },
      outputType: "object", effects: [{ kind: "storage", target: "format-cache" }],
      stateChanges: [], durationMs: 3
    }];
    await page.locator("#bp-observations").fill(JSON.stringify(changed));
    await page.locator('[data-tool-action="bp-create"]').click();
    await page.waitForFunction(() => {
      try { return JSON.parse(document.querySelector("#bp-after")?.value || "null")?.subject?.version === "2.0.0"; }
      catch { return false; }
    });
    const after = await page.locator("#bp-after").inputValue();

    await page.locator("#bp-before").fill(before);
    await page.locator("#bp-after").fill(after);
    await page.locator('[data-tool-action="bp-verify"]').click();
    await page.getByText(/"valid": true/).waitFor();
    await page.locator('[data-tool-action="bp-compare"]').click();
    await page.waitForFunction(() => {
      const report = document.querySelector("#bp-result")?.textContent || "";
      return report.includes('"format": "behavior-passport-comparison/v1"') || report.startsWith("Error:");
    });
    const report = await page.locator("#bp-result").textContent();
    assert.doesNotMatch(report, /^Error:/, "version comparison should complete without a UI error");
    const comparison = JSON.parse(report);
    assert.equal(comparison.status, "breaking");
    assert.ok(comparison.findings.some(item => item.code === "scenario_regression"));
    assert.ok(comparison.findings.some(item => item.code === "side_effect_added"));
    await page.close();
  } finally {
    await browser.close();
    await fixture.close();
  }
});
