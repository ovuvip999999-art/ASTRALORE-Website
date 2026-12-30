import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../workspace.html", import.meta.url), "utf8");
const js = await readFile(new URL("../behavior-passport-app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../behavior-passport-app.css", import.meta.url), "utf8");

test("workspace mounts the complete six-stage product workflow", () => {
  for (const id of ["projectList","projectDialog","folderInput","githubForm","baselineOutput","candidateOutput","runnerMethod","runnerUrl","runnerHeaders","runnerBody","runBaselineRequest","runCandidateRequest","runnerStatus","runComparison","exportPassport","historyList"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  for (const panel of ["source","capture","compare","reports"]) {
    assert.match(html, new RegExp('id="panel-' + panel + '"'));
  }
});

test("workspace implements local projects, source import, comparison, export and history", () => {
  for (const token of ["localStorage", "importFolder", "importGithub", "saveBaseline", "saveCandidate", "async function runRequest", "credentials:\"omit\"", "redirect:\"manual\"", "function compare", "exportReport", "history"]) {
    assert.ok(js.includes(token), "missing implementation marker: " + token);
  }
  assert.match(html, /webkitdirectory/);
  assert.match(html, /public GitHub repo/i);
  assert.match(html, /id="githubImportButton"/);
  assert.match(js, /\$\("githubImportButton"\)/);
  assert.ok(js.includes('const repoPath="/repos/"+owner+"/"+name'));
  assert.ok(js.includes("const [,owner,name]=match"));
  assert.ok(js.includes('new URL(repoPath,"https://api.github.com")'));
  assert.match(js, /treeUrl\.searchParams\.set\("recursive","1"\)/);
  assert.ok(html.includes("/behavior-passport-app.js?v=19"));
  assert.match(html, /id="sourceSearch"/);
  assert.match(html, /id="sourceFilteredCount"/);
  assert.match(js, /files\.map\(\(f,i\)=>\(\{f,i\}\)\)/);
  assert.match(js, /x\.f\.path\.toLowerCase\(\)\.includes\(query\)/);
  assert.match(js, /lines\+" lines · preview limited to first 256 KB"/);
  assert.match(js, /ALLOWED_NAMES=.*README/);
  assert.match(js, /isSupportedPath\(f\.path\)/);
  assert.match(js, /isSupportedPath\(f\.name\)/);
  assert.match(js, /x\.type===\"blob\"&&isSupportedPath\(x\.path\)/);
  assert.doesNotMatch(js, /\$\([\x27"]#githubForm button[\x27"]\)/);
  assert.match(html, /Source-only|SOURCE-ONLY/);
});

test("uploaded source is never evaluated in the browser", () => {
  assert.doesNotMatch(js, /\beval\s*\(/);
  assert.doesNotMatch(js, /\bnew\s+Function\s*\(/);
  assert.match(js, /No code was executed or uploaded/);
  assert.match(html, /never executed in this browser/);
});

test("large source projects skip local preflight before loading all source blobs", () => {
  assert.match(js, /sourceBytes=Number\(p\.source\.totalBytes\)\|\|0/);
  assert.match(js, /source exceeds the 32 MB inspection budget/);
});

test("workspace assets are connected and responsive styles exist", () => {
  assert.match(html, /behavior-passport-app\.css/);
  assert.match(html, /behavior-passport-app\.js/);
  assert.match(css, /@media\(max-width:620px\)/);
});


test("HTTP runner restricts targets and never evaluates imported source", () => {
  assert.match(js, /localHosts=\["localhost","127\.0\.0\.1","::1","\[::1\]"\]/);
  assert.match(js, /url\.origin===location\.origin/);
  assert.match(js, /confirm\("Send a "/);
  assert.match(js, /AbortController/);
  assert.match(js, /response\.status/);
  assert.doesNotMatch(js, /\beval\s*\(/);
  assert.doesNotMatch(js, /\bnew\s+Function\s*\(/);
});

test("baseline capture records source provenance and a SHA-256 inventory fingerprint", () => {
  assert.match(html, /id="baselineProvenance"/);
  assert.match(html, /SOURCE \+ BEHAVIOUR/);
  assert.match(js, /async function sourceSnapshot\(p\)/);
  assert.match(js, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(js, /sourceSnapshot:snapshot/);
  assert.match(js, /baselineSourceSnapshot:pair\.baseline\.sourceSnapshot/);
  assert.match(js, /sourceFingerprintChanged:/);
  assert.match(js, /fingerprinted but not executed/);
  assert.ok(html.includes("behavior-passport-app.js?v=19"));
});


test("comparison shows source fingerprint status and both capture snapshots", () => {
  assert.match(js, /Source fingerprint · '\+status/);
  assert.match(js, /Baseline source snapshot/);
  assert.match(js, /Candidate source snapshot/);
  assert.match(js, /total fields/);
  assert.match(css, /bp-comparison-provenance/);
});

test("HTML evidence export includes observations, field counts, fingerprints, timestamps and limitations", () => {
  assert.match(js, /evidencePackageVersion:"2\.0\.0"/);
  assert.match(js, /async function exportReport\(\)/);
  assert.match(js, /Baseline observation/);
  assert.match(js, /Candidate observation/);
  assert.match(js, /Fingerprint comparison:/);
  assert.match(js, /SHA-256:/);
  assert.match(js, /Observed differences/);
  assert.match(js, /Scope and limitations/);
  assert.match(js, /history:\(p\.history\|\|\[\]\)\.slice\(0,100\)/);
});

test("capture actions prevent duplicate in-flight saves and bound history growth", () => {
  assert.match(js, /captureInFlight\.has\(kind\)/);
  assert.match(js, /captureInFlight\.delete\(kind\)/);
  assert.match(js, /p\.history\.length>100/);
});

test("re-running the same comparison pair does not create duplicate history records", () => {
  assert.match(js, /prior\.baselineObservationId===pair\.baseline\.id/);
  assert.match(js, /prior\.candidateObservationId===pair\.candidate\.id/);
  assert.match(js, /This exact capture pair was already compared/);
  assert.match(js, /slice\(0,100\)/);
});

test("large source imports use quota-checked IndexedDB blobs with bounded batches", () => {
  assert.match(js, /MAX_FILES=10000/);
  assert.match(js, /MAX_TOTAL=10\*1024\*1024\*1024/);
  assert.match(js, /MAX_FILE=64\*1024\*1024/);
  assert.match(js, /indexedDB\.open\(DB_NAME,1\)/);
  assert.match(js, /navigator\.storage\.estimate/);
  assert.match(js, /navigator\.storage\.persist/);
  assert.match(js, /start\+=20/);
  assert.match(js, /sha256-per-file-manifest-v2/);
  assert.match(js, /preview limited to first 256 KB/);
  assert.doesNotMatch(js, /Promise\.all\(selected\.map/);
  assert.match(html, /10,000 files \/ 10 GB/);
  assert.match(html, /64 MB per-file safety cap/);
});

test("Source Intelligence is wired as a read-only static architecture analysis panel", () => {
  assert.match(html, /data-panel="intelligence"/);
  assert.match(html, /id="panel-intelligence"/);
  assert.match(html, /id="runSourceIntelligence"/);
  assert.match(html, /Source files are never executed, installed, or uploaded/);
  assert.match(js, /async function analyzeSource\(\)/);
  assert.match(js, /MAX_ANALYSIS_BYTES=32\*1024\*1024/);
  assert.match(js, /MAX_PER_FILE=512\*1024/);
  assert.match(js, /resolveLocal/);
  assert.match(js, /sourceIntelligence/);
  assert.doesNotMatch(js, /\beval\s*\(/);
  assert.doesNotMatch(js, /\bnew\s+Function\s*\(/);
});


test("Change Intelligence classifies observed differences and exports heuristic review priorities", () => {
  assert.match(js, /function classifyBehaviorChange\(change\)/);
  assert.match(js, /Identity & security/);
  assert.match(js, /High attention/);
  assert.match(js, /changeCounts/);
  assert.match(js, /Change Intelligence/);
  assert.match(js, /field-name heuristics/);
  assert.match(css, /bp-change-intel/);
  assert.match(css, /bp-change-badge\.high/);
  assert.ok(html.includes("behavior-passport-app.js?v=19"));
  assert.ok(html.includes("behavior-passport-app.css?v=6"));
});


test("Impact Analysis traces potential downstream modules through the static local dependency graph", () => {
  assert.match(js, /function buildImpactAnalysis\(project,changes,pair\)/);
  assert.match(js, /reverse=new Map\(\)/);
  assert.match(js, /maxDepth=8/);
  assert.match(js, /impactAnalysis,unchanged/);
  assert.match(js, /Potential downstream modules/);
  assert.match(js, /source files changed/);
  assert.match(js, /impactHtml/);
  assert.match(css, /bp-impact-analysis/);
  assert.ok(html.includes("behavior-passport-app.js?v=19"));
  assert.ok(html.includes("behavior-passport-app.css?v=6"));
});


test("Evidence Reports export a versioned manifest with SHA-256 integrity metadata", () => {
  assert.match(js, /async function exportReport\(\)/);
  assert.match(js, /evidencePackageVersion:"2\.0\.0"/);
  assert.match(js, /sourceInventory:/);
  assert.match(js, /sourceIntelligence:sourceIntel/);
  assert.match(js, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(js, /integrity:\{algorithm:"SHA-256"/);
  assert.match(js, /not a digital signature/);
  assert.match(js, /-evidence\.json/);
  assert.match(js, /-evidence\.html/);
  assert.ok(html.includes("behavior-passport-app.js?v=19"));
  assert.ok(html.includes("behavior-passport-app.css?v=6"));
  assert.match(html, /Export evidence package/);
});


test("Evidence Reports verify SHA-256 checksums and import portable evidence packages", () => {
  for (const token of ["async function sha256Text(value)", "async function verifyEvidencePackage(doc)", "async function importEvidencePackage(file)", "Checksum mismatch", "evidence-manifest-only", "importedEvidence", "selfCheck=await verifyEvidencePackage(doc)"]) {
    assert.ok(js.includes(token), "missing evidence integrity/import marker: " + token);
  }
  for (const id of ["evidenceImportInput","evidenceImportStatus"]) assert.match(html, new RegExp('id="' + id + '"'));
  assert.ok(js.includes("state.projects.unshift(project)"));
  assert.ok(js.includes("observations:[baseline,candidate]"));
  assert.match(js, /sourceContentsIncluded:false/);
  assert.match(js, /Original source contents are not included/);
  assert.ok(html.includes("behavior-passport-app.js?v=19"));
});

test("Impact Analysis compares per-file SHA-256 manifests and maps downstream modules", () => {
  assert.match(js, /fileManifest:manifest/);
  assert.match(js, /function normalizeImpactPath\(path,root\)/);
  assert.match(js, /function buildImpactAnalysis\(project,changes,pair\)/);
  assert.match(js, /sourceSnapshot\?\.fileManifest/);
  assert.match(js, /status=!a\?"Added":!b\?"Removed":"Modified"/);
  assert.match(js, /Potential downstream modules/);
  assert.match(js, /Source file changes/);
  assert.match(js, /needs-recapture/);
  assert.match(js, /dependency links considered/);
  assert.ok(html.includes("behavior-passport-app.js?v=19"));
  assert.ok(html.includes("behavior-passport-app.css?v=6"));
});

test("Automated Testing Agent is wired to ASTRA auth and secure GitHub dispatch", async () => {
  const githubClient = await readFile(new URL("../behavior-passport-github.js", import.meta.url), "utf8");
  assert.match(html, /data-panel="testing"/);
  assert.match(html, /id="panel-testing"/);
  for (const id of ["bpGithubConnectionStatus","connectGitHubForTests","disconnectGitHubForTests","refreshTestRuns","runAutomatedTests","testRunStatus","testRunResults"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /astra-config\.js/);
  assert.match(html, /@supabase\/supabase-js/);
  assert.match(html, /behavior-passport-github\.js\?v=2/);
  assert.match(html, /ephemeral GitHub-hosted runner/);
  assert.match(html, /no repository secrets/);
  assert.match(html, /public GitHub Actions run for seven days/);
  assert.match(html, /behavior-passport-test-agent\.yml/);
  assert.ok(githubClient.includes("/connections/github/start?return_to=workspace"));
  assert.match(githubClient, /behavior-passport-source-imported/);
  assert.match(githubClient, /maybeAutoRun/);
  assert.match(githubClient, /setInterval/);
  assert.match(js, /behavior-passport-source-imported/);
  assert.match(githubClient, /\/agent\/behavior-passport\/tests\/dispatch/);
  assert.match(githubClient, /\/agent\/behavior-passport\/tests\/runs/);
  assert.match(githubClient, /crypto\.randomUUID\(\)/);
  assert.match(githubClient, /behavior-passport-project/);
  assert.ok(githubClient.includes("run.actor === githubLogin"));
  assert.match(githubClient, /onAuthStateChange/);
  const worker = await readFile(new URL("../backend/worker.js", import.meta.url), "utf8");
  assert.match(worker, /const returnTo = requestedReturn === "workspace"/);
  assert.match(worker, /let safeReturnTo;/);
  assert.match(worker, /safeReturnTo = typeof signed.returnTo === "string"/);
  assert.ok(worker.includes('githubOAuthReturn(env,"connected",undefined,safeReturnTo)'));
  assert.match(css, /bp-agent-grid/);
  assert.match(css, /bp-agent-runs/);
});

test("GitHub imports retain repository and branch metadata for the test agent", () => {
  assert.match(js, /repositoryFullName:owner\+["\']\/["\']\+name/);
  assert.match(js, /ref:meta\.default_branch/);
  assert.match(js, /behavior-passport-project/);
  assert.match(html, /Local-folder imports stay in this browser/);
});

test("workspace state mutations roll back when browser storage writes fail", () => {
  assert.match(js, /if\(!persist\(\)\)\{state\.projects\.shift\(\);activeId=previousActiveId/);
  assert.match(js, /if\(!persist\(\)\)\{state\.projects=priorProjects;activeId=priorActiveId/);
  assert.match(js, /if\(!persist\(\)\)\{p\.name=previousName/);
  assert.match(js, /p\.history=priorHistory/);
  assert.match(js, /p\.comparisons\.length=priorComparisonCount/);
  assert.match(js, /No source files were removed/);
  assert.ok(js.includes("p.sourceIntelligence=previousIntel;p.localPreflight=previousPreflight"));
});
