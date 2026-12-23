import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const source = readFileSync(new URL("../../astra-page.js", import.meta.url), "utf8");
const runtimePath = resolve(process.cwd(), "astra-project-preview-runtime.js");

test("project creation requests bypass Storage Bank filename retrieval", () => {
  assert.match(source, /const isCreationRequest = isStandaloneLocalArtifactRequest\(text\)/);
  assert.match(source, /if \(!activeAttachment && !isCreationRequest\)\s*\{\s*const fileReference = await resolveStorageBankFileReference\(text\)/);
});

test("chat preview delegates to the shared runtime and reports isolated frame errors", () => {
  assert.match(source, /window\.ASTRAProjectPreviewRuntime/);
  assert.match(source, /event\.source !== preview\.contentWindow/);
  assert.match(source, /Runtime error:/);
  assert.match(source, /preview\.setAttribute\("sandbox", "allow-scripts allow-forms"\)/);
});

async function startPreview(browser, files) {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  page.on("console", message => console.log("[preview-console]", message.type(), message.text()));
  page.on("pageerror", error => console.log("[preview-pageerror]", error.message));
  await page.goto("about:blank");
  await page.addScriptTag({ path: runtimePath });
  await page.evaluate(() => {
    window.__astraPreviewMessages = [];
    addEventListener("message", event => {
      if (event.data?.source === "ASTRA_PROJECT_PREVIEW") window.__astraPreviewMessages.push(event.data);
    });
  });
  const srcdoc = await page.evaluate(projectFiles => window.ASTRAProjectPreviewRuntime.buildDocument(projectFiles), files);
  console.log("[preview-srcdoc]", srcdoc.slice(0, 5000));
  await page.evaluate(html => {
    const frame = document.createElement("iframe");
    frame.title = "ASTRA test project";
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.srcdoc = html;
    document.body.appendChild(frame);
  }, srcdoc);
  return { page, frame: page.frameLocator("iframe[title='ASTRA test project']") };
}

test("nested CSS and JavaScript assets resolve; deferred scripts run after controls exist", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, frame } = await startPreview(browser, [
      { path: "apps/admin/index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="../styles/admin.css"><script defer src="./scripts/admin.js"></script></head><body><main><h1>Admin</h1><button id="run">Run action</button><output id="result">idle</output></main></body></html>' },
      { path: "apps/styles/admin.css", content: "body { background: rgb(240, 240, 240); } #result { color: rgb(0, 100, 0); }" },
      { path: "apps/admin/scripts/admin.js", content: 'document.querySelector("#run").addEventListener("click", () => { document.querySelector("#result").textContent = "action completed"; });' }
    ]);
    await frame.getByRole("button", { name: "Run action" }).click();
    await frame.getByText("action completed").waitFor();
    assert.equal(await frame.locator("body").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(240, 240, 240)");
    await page.close();
  } finally {
    await browser.close();
  }
});

test("CRUD projects add, edit and delete records through working controls", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, frame } = await startPreview(browser, [
      { path: "index.html", content: '<!doctype html><html><body><h1>Records</h1><input id="name" value="Asha"><button id="add">Add</button><ul id="rows"></ul><button id="edit">Edit first</button><button id="delete">Delete first</button><output id="count"></output><script src="app.js" defer></script></body></html>' },
      { path: "app.js", content: 'const records = ["Ravi"]; const list = document.querySelector("#rows"); const count = document.querySelector("#count"); function render(){ list.replaceChildren(...records.map(name => { const li=document.createElement("li"); li.textContent=name; return li; })); count.textContent=String(records.length); } document.querySelector("#add").addEventListener("click",()=>{records.push(document.querySelector("#name").value);render();}); document.querySelector("#edit").addEventListener("click",()=>{if(records.length){records[0]="Edited";render();}}); document.querySelector("#delete").addEventListener("click",()=>{records.shift();render();}); render();' }
    ]);
    await frame.getByRole("button", { name: "Add" }).click();
    await frame.getByText("Asha").waitFor();
    await frame.getByRole("button", { name: "Edit first" }).click();
    await frame.getByText("Edited").waitFor();
    await frame.getByRole("button", { name: "Delete first" }).click();
    await frame.getByText("Edited").waitFor({ state: "detached" });
    await frame.getByText("Asha").waitFor();
    assert.equal(await frame.locator("#count").textContent(), "1");
    await page.close();
  } finally {
    await browser.close();
  }
});

test("calculator and dashboard navigation plus chart drawing work in different project layouts", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const calculator = await startPreview(browser, [
      { path: "index.html", content: '<!doctype html><html><body><input id="a" type="number" value="8"><input id="b" type="number" value="5"><button id="sum">Calculate</button><output id="answer"></output><script src="scripts/calc.js" defer></script></body></html>' },
      { path: "scripts/calc.js", content: 'document.querySelector("#sum").addEventListener("click",()=>{document.querySelector("#answer").textContent=String(Number(document.querySelector("#a").value)+Number(document.querySelector("#b").value));});' }
    ]);
    await calculator.frame.getByRole("button", { name: "Calculate" }).click();
    await calculator.frame.getByText("13", { exact: true }).waitFor();
    await calculator.page.close();

    const dashboard = await startPreview(browser, [
      { path: "index.html", content: '<!doctype html><html><body><button id="overview">Overview</button><button id="reports">Reports</button><p id="panel">Overview panel</p><canvas id="chart" width="200" height="100"></canvas><script src="dashboard.js" defer></script></body></html>' },
      { path: "dashboard.js", content: 'document.querySelector("#overview").addEventListener("click",()=>document.querySelector("#panel").textContent="Overview panel"); document.querySelector("#reports").addEventListener("click",()=>document.querySelector("#panel").textContent="Reports panel"); const c=document.querySelector("#chart").getContext("2d"); [12,24,18].forEach((value,index)=>{c.fillRect(index*30,100-value,18,value);});' }
    ]);
    await dashboard.frame.getByRole("button", { name: "Reports" }).click();
    await dashboard.frame.getByText("Reports panel").waitFor();
    const pixels = await dashboard.frame.locator("#chart").evaluate(canvas => [...canvas.getContext("2d").getImageData(0,0,200,100).data].some(value => value !== 0));
    assert.equal(pixels, true, "chart canvas must contain rendered pixels");
    await dashboard.page.close();
  } finally {
    await browser.close();
  }
});

test("local ES module imports are bundled and execute inside the isolated preview", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, frame } = await startPreview(browser, [
      { path: "index.html", content: '<!doctype html><html><body><button id="load">Load module</button><output id="result"></output><script type="module" src="src/main.js"></script></body></html>' },
      { path: "src/main.js", content: 'import { message } from "./lib/message.js"; document.querySelector("#load").addEventListener("click", () => { document.querySelector("#result").textContent = message; });' },
      { path: "src/lib/message.js", content: 'export const message = "module import executed";' }
    ]);
    await frame.getByRole("button", { name: "Load module" }).click();
    await frame.getByText("module import executed").waitFor();
    await page.close();
  } finally {
    await browser.close();
  }
});

test("forms submit in-frame and runtime exceptions are reported to the parent", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, frame } = await startPreview(browser, [
      { path: "index.html", content: '<!doctype html><html><body><form id="form"><label for="entry">Entry</label><input id="entry" value="saved"><button type="submit">Save</button></form><output id="result"></output><script src="app.js"></script></body></html>' },
      { path: "app.js", content: 'document.querySelector("#form").addEventListener("submit",event=>{event.preventDefault();document.querySelector("#result").textContent="Saved "+document.querySelector("#entry").value;});' }
    ]);
    await frame.getByRole("button", { name: "Save" }).click();
    await frame.getByText("Saved saved").waitFor();
    await page.close();

    const broken = await startPreview(browser, [
      { path: "index.html", content: '<!doctype html><html><body><h1>Broken app</h1><script src="broken.js"></script></body></html>' },
      { path: "broken.js", content: 'throw new Error("preview failure marker");' }
    ]);
    await broken.page.waitForFunction(() => window.__astraPreviewMessages.some(item => item.kind === "error" && item.detail.includes("preview failure marker")));
    await broken.page.close();
  } finally {
    await browser.close();
  }
});
