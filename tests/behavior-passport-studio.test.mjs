import { resolveProjectReference, resolvePageEntry, listHtmlPages } from "../website-studio-routing.mjs";
import test from "node:test";import assert from "node:assert/strict";import {readFile} from "node:fs/promises";
const html=await readFile(new URL("../behavior-passport-studio.html",import.meta.url),"utf8"),js=await readFile(new URL("../behavior-passport-studio.js",import.meta.url),"utf8"),css=await readFile(new URL("../behavior-passport-studio.css",import.meta.url),"utf8");
test("Studio mounts a separate local-first workspace without replacing legacy Behavior Passport",()=>{for(const id of ["new-blank","new-starter","folder-import","add-page","add-folder","project-name","file-tree","code-editor","preview-frame","page-select","export-project","bottom-problems","bottom-console"])assert.match(html,new RegExp('id="'+id+'"'));assert.match(html,/sandbox="allow-scripts"/);assert.match(html,/No account · No API key/);assert.match(js,/indexedDB\.open\(DB,1\)/);for(const token of ["function createProject","function addFile","function addPage","function addFolder","function renameFile","function deleteFile","function buildPreview","function zipProject","function importFiles"])assert.ok(js.includes(token));assert.doesNotMatch(js,/\beval\s*\(/);assert.doesNotMatch(js,/\bnew\s+Function\s*\(/)});
test("Project inventory supports text and binary assets with bounded storage and safe paths",()=>{assert.match(js,/MAX_FILES=2000/);assert.match(js,/MAX_FILE=64\*1024\*1024/);assert.match(js,/MAX_TOTAL=100\*1024\*1024/);assert.match(js,/function safePath/);assert.match(js,/kind:"asset"/);assert.match(js,/Duplicate project path/);assert.match(js,/node_modules/);assert.match(js,/\.env/)});
test("Preview executes project code only in an opaque sandbox and blocks network requests",()=>{assert.match(html,/sandbox="allow-scripts"/);assert.match(js,/default-src 'none'/);assert.match(js,/connect-src 'none'/);assert.match(js,/srcdoc/);assert.match(js,/BP_STUDIO_PREVIEW/);assert.doesNotMatch(html,/allow-same-origin/)});
test("ZIP export uses CRC32 and preserves binary asset bytes",()=>{assert.match(js,/function crc32/);assert.match(js,/Uint8Array\.from\(atob\(f\.base64\)/);assert.match(js,/application\/zip/)});
test("Studio has responsive editor, preview and diagnostics panels",()=>{assert.match(css,/@media\(max-width:1050px\)/);assert.match(css,/@media\(max-width:680px\)/);assert.match(html,/LIVE PREVIEW/);assert.match(html,/EXPLORER/);assert.match(html,/LOCAL DIAGNOSTICS/)});

test("Static-site route resolver handles nested pages, extensionless routes, query and hash",()=>{
  const files=[
    {path:"index.html",kind:"text",content:"home"},
    {path:"about.html",kind:"text",content:"about"},
    {path:"docs/index.html",kind:"text",content:"docs"},
    {path:"docs/guide.html",kind:"text",content:"guide"}
  ];
  assert.deepEqual(resolveProjectReference("../about.html","docs/guide.html"),{path:"about.html",search:"",hash:""});
  assert.equal(resolvePageEntry(files,"about").entry.path,"about.html");
  assert.equal(resolvePageEntry(files,"docs/").entry.path,"docs/index.html");
  assert.equal(resolvePageEntry(files,"docs/guide.html?mode=edit#intro").search,"?mode=edit");
  assert.equal(resolvePageEntry(files,"docs/guide.html#intro").hash,"#intro");
  assert.deepEqual(listHtmlPages(files),["index.html","about.html","docs/guide.html","docs/index.html"]);
});
test("Static-site resolver rejects traversal outside the project and malformed encoded paths",()=>{
  assert.equal(resolveProjectReference("../../../secret.html","pages/index.html"),null);
  assert.equal(resolveProjectReference("%E0%A4%A","index.html"),null);
  assert.equal(resolveProjectReference("https://example.com/page.html","index.html"),null);
  assert.equal(resolveProjectReference("//example.com/page.html","index.html"),null);
});
