import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mime = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript", ".css":"text/css", ".json":"application/json", ".svg":"image/svg+xml" };

test("workspace browser journey: project, local import, analysis, captures, comparison and evidence integrity", async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), "bp-browser-fixture-"));
  const candidateFixture = await mkdtemp(path.join(tmpdir(), "bp-browser-candidate-"));
  const limitFixtures = await mkdtemp(path.join(tmpdir(), "bp-limit-fixtures-"));
  const tooManyFolder = path.join(limitFixtures, "too-many");
  const oversizedFolder = path.join(limitFixtures, "oversized");
  const quotaFolder = path.join(limitFixtures, "quota");
  await mkdir(tooManyFolder, { recursive:true });
  await mkdir(oversizedFolder, { recursive:true });
  await mkdir(quotaFolder, { recursive:true });
  await Promise.all(Array.from({ length:10001 }, (_, i) => writeFile(path.join(tooManyFolder, `file-${i}.js`), "")));
  await writeFile(path.join(oversizedFolder, "oversized.js"), Buffer.alloc(64 * 1024 * 1024 + 1));
  await writeFile(path.join(quotaFolder, "small.js"), "small");
  await mkdir(path.join(fixture, "src"), { recursive: true });
  await mkdir(path.join(candidateFixture, "src"), { recursive: true });
  await writeFile(path.join(fixture, "index.html"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<!doctype html><html><head><script src="./app.js"></script></head><body>Fixture</body></html>', "utf8")]));
  await writeFile(path.join(fixture, "app.js"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('import "./src/lib.js"; export const ready = true;', "utf8")]));
  await writeFile(path.join(fixture, "src", "lib.js"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('export const value = 42;', "utf8")]));
  await writeFile(path.join(fixture, "package.json"), JSON.stringify({ name:"browser-fixture", scripts:{ test:"node --test" }, dependencies:{}}));
  await writeFile(path.join(candidateFixture, "index.html"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<!doctype html><html><head><script src="./app.js"></script></head><body>Fixture</body></html>', "utf8")]));
  await writeFile(path.join(candidateFixture, "app.js"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('import "./src/lib.js"; export const ready = false;', "utf8")]));
  await writeFile(path.join(candidateFixture, "src", "lib.js"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('export const value = 42;', "utf8")]));
  await writeFile(path.join(candidateFixture, "package.json"), JSON.stringify({ name:"browser-fixture", scripts:{ test:"node --test" }, dependencies:{}}));
  await writeFile(path.join(fixture, ".env"), "SHOULD_NOT_IMPORT=true");
  await writeFile(path.join(fixture, ".hidden.js"), "export const hidden = true;");
  await mkdir(path.join(fixture, "assets"), { recursive:true });
  await writeFile(path.join(fixture, "assets", "logo.png"), Buffer.from([0,1,2,3]));

  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
      if (pathname === "/__test/health.json") { res.writeHead(200, { "content-type":"application/json" }); res.end(JSON.stringify({ status:"ok", service:"browser-fixture" })); return; }
      const relative = pathname === "/" ? "workspace.html" : pathname.replace(/^\//, "");
      const target = path.resolve(root, relative);
      if (target !== root && !target.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
      const body = await readFile(target);
      res.writeHead(200, { "content-type": mime[path.extname(target)] || "application/octet-stream", "cache-control":"no-store" });
      res.end(body);
    } catch {
      res.writeHead(404); res.end("Not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const browser = await chromium.launch({ headless:true });
  const context = await browser.newContext({ acceptDownloads:true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());

  try {
    await page.goto(`http://127.0.0.1:${address.port}/workspace.html`, { waitUntil:"domcontentloaded" });
    await page.locator("#emptyCreate").click();
    await page.locator("#projectName").fill("Browser audit fixture");
    await page.locator("#projectDescription").fill("Automated end-to-end test");
    await page.locator("#createProject").click();
    await page.locator("#projectView").waitFor({ state:"visible" });
    const restoredProjectHeading = await page.locator("#activeProjectName").textContent();
    assert.match(restoredProjectHeading, /Browser audit fixture/);

    await page.locator("#folderInput").setInputFiles(fixture);
    await page.waitForFunction(() => document.querySelector("#sourceSummary")?.textContent.includes("4 files"));
    await page.waitForFunction(() => (document.querySelector("#localPreflightStatus")?.textContent || "").includes("files scanned"));
    assert.match(await page.locator("#localPreflightResults").textContent(), /static preflight, not a real test\/build run/i);
    assert.doesNotMatch(await page.locator("#sourceFiles").textContent(), /\.env|\.hidden\.js|logo\.png/, "unsupported and hidden files must not enter the source inventory");
    const byteAccounting = await page.evaluate(async () => { const source = await window.BehaviorPassportGetExecutionFiles(); const stored = source.files.reduce((sum, file) => sum + file.byteSize, 0); const decoded = source.files.reduce((sum, file) => sum + new TextEncoder().encode(file.content).byteLength, 0); const bomFile = source.files.find(file => file.path.endsWith("app.js")); return { totalBytes: source.totalBytes, storedBytes: stored, decodedTextBytes: decoded, bomByteSize: bomFile.byteSize, appDecodedBytes: new TextEncoder().encode(bomFile.content).byteLength }; });
    assert.equal(byteAccounting.totalBytes, byteAccounting.storedBytes, "import metadata must equal the sum of original stored blob bytes");
    assert.equal(byteAccounting.bomByteSize - byteAccounting.appDecodedBytes, 3, "UTF-8 BOM bytes must remain included in raw byte accounting even though text decoding removes the BOM");
    assert.equal(byteAccounting.totalBytes - byteAccounting.decodedTextBytes, 9, "three UTF-8 BOMs reproduce the exact 9-byte discrepancy seen in the earlier report without any source data loss");
    const storedAppBytes = await page.evaluate(async () => { const state = JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")); const project = state.projects.find(item => item.id === state.activeProjectId); const entry = project.source.files.find(file => file.path.endsWith("app.js")); const db = await new Promise((resolve, reject) => { const request = indexedDB.open("behavior-passport-source-v2", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); try { const blob = await new Promise((resolve, reject) => { const request = db.transaction("files", "readonly").objectStore("files").get(entry.storageKey); request.onsuccess = () => resolve(request.result?.blob); request.onerror = () => reject(request.error); }); return Array.from(new Uint8Array(await blob.arrayBuffer())); } finally { db.close(); } });
    assert.deepEqual(Buffer.from(storedAppBytes), await readFile(path.join(fixture, "app.js")), "stored source bytes must be byte-for-byte identical to the original selected file");
    const blobIntegrity = await page.evaluate(async () => {
      const state = JSON.parse(localStorage.getItem("behavior-passport-workspace-v1"));
      const project = state.projects.find(item => item.id === state.activeProjectId);
      const entry = project.source.files.find(file => file.path.endsWith("app.js"));
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open("behavior-passport-source-v2", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const store = db.transaction("files", "readonly").objectStore("files");
      const original = await new Promise((resolve, reject) => { const request = store.get(entry.storageKey); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const write = value => new Promise((resolve, reject) => { const tx = db.transaction("files", "readwrite"); tx.objectStore("files").put(value); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
      const remove = key => new Promise((resolve, reject) => { const tx = db.transaction("files", "readwrite"); tx.objectStore("files").delete(key); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
      await write({ key:entry.storageKey, blob:new Blob(["corrupt-size"]) });
      let sizeMismatch = "";
      try { await window.BehaviorPassportGetExecutionFiles(); } catch (error) { sizeMismatch = error.message; }
      await write(original);
      await remove(entry.storageKey);
      let missingBlob = "";
      try { await window.BehaviorPassportGetExecutionFiles(); } catch (error) { missingBlob = error.message; }
      await write(original);
      db.close();
      return { sizeMismatch, missingBlob };
    });
    assert.match(blobIntegrity.sizeMismatch, /Source size mismatch/);
    assert.match(blobIntegrity.missingBlob, /local source file is missing/);
    await page.reload({ waitUntil:"domcontentloaded" });
    await page.locator("#projectView").waitFor({ state:"visible" });
    const restoredSource = await page.evaluate(() => window.BehaviorPassportGetExecutionFiles());
    assert.equal(restoredSource.totalBytes, byteAccounting.totalBytes, "original IndexedDB source files must remain available after a browser reload");
    await page.waitForFunction(() => /files scanned/.test(document.querySelector("#localPreflightStatus")?.textContent || ""));
    assert.match(await page.locator("#localPreflightStatus").textContent(), /files scanned/);
    const preflightByteCount = await page.evaluate(() => { const state = JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")); const project = state.projects.find(item => item.id === state.activeProjectId); return project.localPreflight.inspectedBytes; });
    assert.equal(preflightByteCount, byteAccounting.totalBytes, "local preflight must report original source bytes");
    await page.locator('[data-panel="source"]').click();
    await page.locator("#sourceSearch").fill("app.js");
    assert.match(await page.locator("#sourceFilteredCount").textContent(), /1 of 4 files/);
    await page.locator("#sourceFiles [data-source-file]").click();
    await page.waitForFunction(() => (document.querySelector("#sourcePreviewCode")?.textContent || "").includes('import "./src/lib.js"'));
    await page.locator('[data-panel="testing"]').click();
    assert.equal(await page.locator('[data-local-preflight-export="json"]').count(), 1);
    assert.equal(await page.locator('[data-local-preflight-export="json"]').isVisible(), true);
    const preflightJsonPromise = page.waitForEvent("download");
    await page.locator('[data-local-preflight-export="json"]').click();
    const preflightJson = await preflightJsonPromise;
    assert.match(preflightJson.suggestedFilename(), /local-preflight\.json$/);
    const preflightMarkdownPromise = page.waitForEvent("download");
    await page.locator('[data-local-preflight-export="md"]').click();
    const preflightMarkdown = await preflightMarkdownPromise;
    assert.match(preflightMarkdown.suggestedFilename(), /local-preflight\.md$/);

    await page.locator('[data-panel="intelligence"]').click();
    await page.locator("#runSourceIntelligence").click();
    await page.waitForFunction(() => (document.querySelector("#sourceIntelligenceStatus")?.textContent || "").includes("Analysis saved"));
    assert.match(await page.locator("#sourceIntelligenceResults").textContent(), /browser-based web application|JavaScript\/TypeScript modules/i);
    const analysisByteCount = await page.evaluate(() => { const state = JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")); const project = state.projects.find(item => item.id === state.activeProjectId); return project.sourceIntelligence.bytesRead; });
    assert.equal(analysisByteCount, byteAccounting.totalBytes, "source analysis must count original inspected bytes, not re-encoded decoded text");

    await page.locator('[data-panel="capture"]').click();
    await page.locator("#baselineVersion").fill("1.0.0");
    await page.locator("#baselineScenario").fill("health-check");
    await page.locator("#runnerUrl").fill(`http://127.0.0.1:${address.port}/__test/health.json`);
    await page.locator("#runBaselineRequest").click();
    await page.waitForFunction(() => (document.querySelector("#runnerStatus")?.textContent || "").includes("BASELINE captured"));
    assert.match(await page.locator("#baselineOutput").inputValue(), /browser-fixture/);
    await page.locator("#runnerUrl").fill("https://example.com/");
    await page.locator("#runBaselineRequest").click();
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("For safety"));
    await page.locator("#runnerUrl").fill(`http://127.0.0.1:${address.port}/__test/health.json`);
    await page.locator("#runnerHeaders").fill('{"Host":"attacker.example"}');
    await page.locator("#runBaselineRequest").click();
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("browser-controlled"));
    await page.locator("#runnerHeaders").fill("");
    await page.waitForFunction(() => (document.querySelector("#historyList")?.textContent || "").includes("Baseline capture"));

    // Import a candidate copy with a different top-level folder name. The baseline's
    // immutable file blobs and manifest must survive replacement of the active source.
    const baselineRetention = await page.evaluate(async () => {
      const state = JSON.parse(localStorage.getItem("behavior-passport-workspace-v1"));
      const project = state.projects.find(item => item.id === state.activeProjectId);
      const baseline = project.observations.find(item => item.kind === "baseline");
      const refs = baseline.sourceSnapshot.sourceFiles;
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open("behavior-passport-source-v2", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      try { const store = db.transaction("files", "readonly").objectStore("files"); const present = await Promise.all(refs.map(ref => new Promise((resolve, reject) => { const request = store.get(ref.storageKey); request.onsuccess = () => resolve(!!request.result?.blob && request.result.blob.size === ref.size); request.onerror = () => reject(request.error); }))); return { count:refs.length, allPresent:present.every(Boolean) }; } finally { db.close(); }
    });
    assert.equal(baselineRetention.count, 4, "baseline must retain references to all four source files");
    assert.equal(baselineRetention.allPresent, true, "re-importing a candidate must not delete baseline source blobs");
    await page.locator("#folderInput").setInputFiles(candidateFixture);
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("Imported 4 files"));

    await page.locator("#candidateVersion").fill("1.1.0");
    await page.locator("#candidateScenario").fill("health-check");
    await page.locator("#candidateOutput").fill("{ invalid json");
    await page.locator("#saveCandidate").click();
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("valid JSON"));
    assert.doesNotMatch(await page.locator("#historyList").textContent(), /Candidate capture/);
    await page.locator("#candidateOutput").fill(JSON.stringify({ status:"ready", version:1 }));
    await page.locator("#saveCandidate").click();
    await page.waitForFunction(() => (document.querySelector("#historyList")?.textContent || "").includes("Candidate capture"));
    await page.locator('[data-panel="reports"]').click();
    await page.locator("#historyList [data-history]").first().click();
    assert.equal(await page.locator("#candidateVersion").inputValue(), "1.1.0");

    await page.locator('[data-panel="compare"]').click();
    await page.locator("#runComparison").click();
    await page.waitForFunction(() => { const result = document.querySelector("#comparisonResult")?.textContent || ""; return result.includes(" changed · ") && result.includes(" total fields"); });
    assert.match(await page.locator("#comparisonResult").textContent(), /status/);
    assert.match(await page.locator("#comparisonResult").textContent(), /Source fingerprint/);
    const impactText = await page.locator("#comparisonResult").textContent();
    assert.match(impactText, /Source file changes · 1/);
    assert.match(impactText, /app\.js/);
    assert.match(impactText, /Modified/);
    assert.match(impactText, /Dependency mapping unavailable/);
    assert.doesNotMatch(impactText, /potential downstream modules were traced through the static import graph/i);
    await page.locator("#runComparison").click();
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("exact capture pair was already compared"));
    await page.reload({ waitUntil:"domcontentloaded" });
    await page.locator("#projectView").waitFor({ state:"visible" });
    await page.locator('[data-panel="reports"]').click();
    await page.waitForFunction(() => (document.querySelector("#historyList")?.textContent || "").includes("Candidate capture"));
    assert.match(await page.locator("#historyList").textContent(), /Baseline capture/);
    assert.match(await page.locator("#historyList").textContent(), /Candidate capture/);
    await page.locator("#historyList [data-history]").first().click();
    await page.locator("#panel-compare").waitFor({ state:"visible" });
    assert.match(await page.locator("#comparisonResult").textContent(), /Source fingerprint/);
    await page.locator('[data-panel="reports"]').click();
    await page.locator("#historyList [data-history]").first().click();
    await page.locator("#panel-compare").waitFor({ state:"visible" });

    await page.locator('[data-panel="reports"]').click();
    const downloadsPromise = new Promise(resolve => {
      const downloads = [];
      const listener = download => { downloads.push(download); if (downloads.length === 2) { page.off("download", listener); resolve(downloads); } };
      page.on("download", listener);
    });
    await page.locator("#exportPassport").click();
    const [jsonDownload, htmlDownload] = await downloadsPromise;
    assert.match(jsonDownload.suggestedFilename(), /\.json$/);
    assert.match(htmlDownload.suggestedFilename(), /\.html$/);
    const htmlPath = await htmlDownload.path();
    assert.ok(htmlPath, "HTML evidence download should produce a file");
    const exportedHtml = await readFile(htmlPath, "utf8");
    assert.match(exportedHtml, /Scope and limitations/);
    assert.match(exportedHtml, /not a digital signature/i);
    const jsonPath = await jsonDownload.path();
    assert.ok(jsonPath, "JSON evidence download should produce a file");
    const exported = JSON.parse(await readFile(jsonPath, "utf8"));
    assert.equal(exported.format, "behavior-passport/v1");
    assert.equal(exported.evidencePackageVersion, "2.0.0");
    assert.equal(exported.integrity.algorithm, "SHA-256");
    assert.equal("sourceFiles" in exported.comparison.baselineSourceSnapshot, false, "portable evidence must not expose browser-local IndexedDB storage keys");
    assert.equal("sourceFiles" in exported.comparison.candidateSourceSnapshot, false, "portable evidence must not expose browser-local IndexedDB storage keys");

    await page.locator("#evidenceImportInput").setInputFiles(jsonPath);
    await page.waitForFunction(() => (document.querySelector("#evidenceImportStatus")?.textContent || "").includes("INTEGRITY VERIFIED"));
    assert.match(await page.locator("#evidenceImportStatus").textContent(), /Evidence package imported successfully/);
    const importedProjectCount = await page.evaluate(() => JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")).projects.length);
    const payloadForUnsafeManifest = { ...exported, sourceInventory:{ label:"unsafe manifest", totalBytes:1, files:[{ path:"../outside.js", size:1 }] } };
    delete payloadForUnsafeManifest.integrity;
    const unsafeDigest = createHash("sha256").update(JSON.stringify(payloadForUnsafeManifest)).digest("hex");
    const unsafePackage = { ...payloadForUnsafeManifest, integrity:{ algorithm:"SHA-256", digest:unsafeDigest } };
    await page.locator("#evidenceImportInput").setInputFiles({ name:"unsafe-manifest.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify(unsafePackage)) });
    await page.waitForFunction(() => (document.querySelector("#evidenceImportStatus")?.textContent || "").includes("INTEGRITY NOT VERIFIED"));
    assert.match(await page.locator("#evidenceImportStatus").textContent(), /invalid source-file record/i);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")).projects.length), importedProjectCount, "unsafe manifest must not create a project");

    const tampered = { ...exported, project:{ ...exported.project, name:"Tampered evidence" } };
    await page.locator("#evidenceImportInput").setInputFiles({ name:"tampered.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify(tampered)) });
    await page.waitForFunction(() => (document.querySelector("#evidenceImportStatus")?.textContent || "").includes("INTEGRITY NOT VERIFIED"));
    assert.match(await page.locator("#evidenceImportStatus").textContent(), /Checksum mismatch/);
    const projectsBeforeInvalidImport = await page.evaluate(() => JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")).projects.length);
    await page.locator("#evidenceImportInput").setInputFiles({ name:"invalid.json", mimeType:"application/json", buffer:Buffer.from("{ invalid json") });
    await page.waitForFunction(() => (document.querySelector("#evidenceImportStatus")?.textContent || "").includes("INTEGRITY NOT VERIFIED"));
    const projectsAfterInvalidImport = await page.evaluate(() => JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")).projects.length);
    assert.equal(projectsAfterInvalidImport, projectsBeforeInvalidImport, "invalid evidence must not create a project");

    const projectCountBeforeStorageFailure = await page.evaluate(() => {
      window.__bpOriginalStorageSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(){ throw new DOMException("quota exceeded", "QuotaExceededError"); };
      return JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")).projects.length;
    });
    await page.locator("#evidenceImportInput").setInputFiles(jsonPath);
    await page.waitForFunction(() => (document.querySelector("#evidenceImportStatus")?.textContent || "").includes("could not be saved"));
    await page.evaluate(() => { Storage.prototype.setItem = window.__bpOriginalStorageSetItem; delete window.__bpOriginalStorageSetItem; });
    const projectsAfterStorageFailure = await page.evaluate(() => JSON.parse(localStorage.getItem("behavior-passport-workspace-v1")).projects.length);
    assert.equal(projectsAfterStorageFailure, projectCountBeforeStorageFailure, "evidence import must roll back when browser storage is full");

    await page.locator("#newProjectShortcut").click();
    await page.locator("#projectName").fill("GitHub import fixture");
    await page.locator("#createProject").click();
    await page.locator('[data-panel="source"]').click();
    const githubSource = 'export const imported = true;';
    await page.route("https://api.github.com/repos/demo-owner/demo-repo", route => route.fulfill({ status:200, contentType:"application/json", body:JSON.stringify({ default_branch:"main" }) }));
    await page.route(url => url.href.startsWith("https://api.github.com/repos/demo-owner/demo-repo/git/trees/main"), route => route.fulfill({ status:200, contentType:"application/json", body:JSON.stringify({ tree:[{ type:"blob", path:"src/index.js", size:Buffer.byteLength(githubSource) }] }) }));
    await page.route("https://raw.githubusercontent.com/demo-owner/demo-repo/main/src/index.js", route => route.fulfill({ status:200, body:githubSource }));
    await page.locator("#sourceSearch").fill("");
    await page.locator("#githubRepo").fill("not-a-repository-url");
    await page.locator("#githubImportButton").click();
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("owner/name"));
    await page.locator("#githubRepo").fill("demo-owner/demo-repo");
    await page.locator("#githubImportButton").click();
    await page.waitForFunction(() => (document.querySelector("#sourceSummary")?.textContent || "").includes("GitHub · demo-owner/demo-repo · main"));
    assert.match(await page.locator("#sourceFilteredCount").textContent(), /1 of 1 files/);
    await page.locator("#clearSource").click();
    assert.match(await page.locator("#sourceSummary").textContent(), /No source has been connected yet/);
    await page.route("https://api.github.com/repos/demo-owner/truncated-repo", route => route.fulfill({ status:200, contentType:"application/json", body:JSON.stringify({ default_branch:"main" }) }));
    await page.route(url => url.href.startsWith("https://api.github.com/repos/demo-owner/truncated-repo/git/trees/main"), route => route.fulfill({ status:200, contentType:"application/json", body:JSON.stringify({ truncated:true, tree:[{ type:"blob", path:"partial.js", size:12 }] }) }));
    await page.locator("#githubRepo").fill("demo-owner/truncated-repo");
    await page.locator("#githubImportButton").click();
    await page.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("tree as truncated"));
    assert.match(await page.locator("#sourceSummary").textContent(), /No source has been connected yet/, "truncated GitHub trees must not partially replace the source inventory");
    await page.once("dialog", dialog => dialog.accept("Renamed GitHub fixture"));
    await page.locator("#renameProject").click();

    await page.reload({ waitUntil:"domcontentloaded" });
    await page.locator("#projectView").waitFor({ state:"visible" });
    const restoredImportedHeading = await page.locator("#activeProjectName").textContent();
    assert.match(restoredImportedHeading, /Renamed GitHub fixture/);
    await page.once("dialog", dialog => dialog.accept());
    await page.locator("#deleteProject").click();
    const fallbackProjectHeading = await page.locator("#activeProjectName").textContent();
    assert.match(fallbackProjectHeading, /Browser audit fixture/);
    await page.goto(`http://127.0.0.1:${address.port}/behavior-passport.html`, { waitUntil:"domcontentloaded" });
    await page.locator('.sample-tab[data-tab="response"]').click();
    assert.match(await page.locator("#observationTitle").textContent(), /Response payload shape/);
    await page.locator("#nextObservation").click();
    assert.match(await page.locator("#observationTitle").textContent(), /Error handling/);
    await page.setViewportSize({ width:390, height:844 });
    await page.locator(".hero h1").waitFor({ state:"visible" });
    assert.equal(await page.locator(".hero h1").isVisible(), true);
    const rollbackContext = await browser.newContext();
    const rollbackPage = await rollbackContext.newPage();
    await rollbackPage.route("**/*", route => route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : route.abort());
    await rollbackPage.goto(`http://127.0.0.1:${address.port}/workspace.html`, { waitUntil:"domcontentloaded" });
    await rollbackPage.locator("#emptyCreate").click();
    await rollbackPage.locator("#projectName").fill("Storage rollback fixture");
    await rollbackPage.locator("#createProject").click();
    await rollbackPage.locator("#projectView").waitFor({ state:"visible" });
    await rollbackPage.locator('[data-panel="capture"]').click();
    await rollbackPage.locator("#baselineVersion").fill("1.0.0");
    await rollbackPage.locator("#baselineScenario").fill("storage-check");
    await rollbackPage.locator("#baselineOutput").fill(JSON.stringify({ status:"ok" }));
    await rollbackPage.locator("#saveBaseline").click();
    await rollbackPage.waitForFunction(() => (document.querySelector("#historyList")?.textContent || "").includes("Baseline capture"));
    await rollbackPage.locator("#candidateVersion").fill("1.1.0");
    await rollbackPage.locator("#candidateScenario").fill("storage-check");
    await rollbackPage.locator("#candidateOutput").fill(JSON.stringify({ status:"ready" }));
    await rollbackPage.locator("#saveCandidate").click();
    await rollbackPage.waitForFunction(() => (document.querySelector("#historyList")?.textContent || "").includes("Candidate capture"));
    await rollbackPage.locator('[data-panel="compare"]').click();
    await rollbackPage.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("quota exceeded", "QuotaExceededError"); }; });
    await rollbackPage.locator("#runComparison").click();
    assert.match(await rollbackPage.locator("#comparisonResult").textContent(), /Save a baseline and candidate observation/);
    await rollbackPage.locator("#folderInput").setInputFiles(fixture);
    await rollbackPage.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("metadata could not be saved"));
    const importRollback = await rollbackPage.evaluate(async () => {
      const state = JSON.parse(localStorage.getItem("behavior-passport-workspace-v1"));
      const project = state.projects.find(item => item.id === state.activeProjectId);
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open("behavior-passport-source-v2", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const keys = await new Promise((resolve, reject) => { const request = db.transaction("files", "readonly").objectStore("files").getAllKeys(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      db.close();
      return { source:project.source || null, blobCount:keys.length };
    });
    assert.equal(importRollback.source, null, "failed import must not persist a partial source inventory");
    assert.equal(importRollback.blobCount, 0, "failed import must clean up all newly written IndexedDB blobs");
    rollbackPage.once("dialog", dialog => dialog.accept("Changed name"));
    await rollbackPage.locator("#renameProject").click();
    assert.match(await rollbackPage.locator("#activeProjectName").textContent(), /Storage rollback fixture/);
    rollbackPage.once("dialog", dialog => dialog.accept());
    await rollbackPage.locator("#deleteProject").click();
    await rollbackPage.locator("#projectView").waitFor({ state:"visible" });
    assert.match(await rollbackPage.locator("#activeProjectName").textContent(), /Storage rollback fixture/);
    await rollbackContext.close();

    const limitsContext = await browser.newContext();
    const limitsPage = await limitsContext.newPage();
    await limitsPage.route("**/*", route => route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : route.abort());
    await limitsPage.goto(`http://127.0.0.1:${address.port}/workspace.html`, { waitUntil:"domcontentloaded" });
    await limitsPage.locator("#emptyCreate").click();
    await limitsPage.locator("#projectName").fill("Import limits fixture");
    await limitsPage.locator("#createProject").click();
    await limitsPage.locator("#projectView").waitFor({ state:"visible" });

    await limitsPage.locator("#folderInput").setInputFiles(tooManyFolder);
    await limitsPage.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("more than 10,000 supported files"), { timeout:15000 });
    assert.match(await limitsPage.locator("#sourceSummary").textContent(), /No source has been connected yet/);

    await limitsPage.locator("#folderInput").setInputFiles(oversizedFolder);
    await limitsPage.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("64 MB per-file safety limit"));
    assert.match(await limitsPage.locator("#sourceSummary").textContent(), /No source has been connected yet/);

    await limitsPage.evaluate(() => {
      const storage = navigator.storage;
      const originalEstimate = storage.estimate.bind(storage);
      Object.defineProperty(storage, "estimate", { configurable:true, value:async () => ({ quota:1024, usage:1024 }) });
      window.__bpRestoreStorageEstimate = () => Object.defineProperty(storage, "estimate", { configurable:true, value:originalEstimate });
    });
    await limitsPage.locator("#folderInput").setInputFiles(quotaFolder);
    await limitsPage.waitForFunction(() => (document.querySelector("#toast")?.textContent || "").includes("Not enough browser storage"));
    await limitsPage.evaluate(() => window.__bpRestoreStorageEstimate());
    assert.match(await limitsPage.locator("#sourceSummary").textContent(), /No source has been connected yet/);
    await limitsContext.close();

    assert.deepEqual(pageErrors, [], "browser page should not emit uncaught JavaScript errors");
  } finally {
    await context.close();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    await rm(fixture, { recursive:true, force:true });
    await rm(candidateFixture, { recursive:true, force:true });
    await rm(limitFixtures, { recursive:true, force:true });
  }
});
