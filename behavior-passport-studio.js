import { resolveProjectReference, resolvePageEntry, listHtmlPages } from "./website-studio-routing.mjs";
import { createWebsiteProject } from "./website-studio-generator.mjs?v=2";
import { selectDiverseCandidates } from "./website-studio-diversity.mjs?v=2";
import { languageForPath, lineColumn, findNextMatch, replaceAllText, indentSelection, highlightCode, lineNumbers, matchingPair, autocompleteSuggestions, formatDocument } from "./website-studio-editor.mjs";
import { formatDocumentAsync } from "./website-studio-formatters.mjs";
import { isSafeVisualSelector, normalizeVisualStyles, visualSelectionSummary } from "./website-studio-visual.mjs";
import { visualMonitorScript } from "./website-studio-visual-monitor.mjs";
import { analyzeProjectDiagnostics } from "./backend/intelligent-component-diagnostics.mjs";
import { createSafeRepairProposal } from "./backend/intelligent-component-repair.mjs";
import { loadTypeScriptCompiler, analyzeWithTypeScript } from "./backend/intelligent-component-compiler.mjs";
import { analyzeRootCauses, createRootCauseRepairPlan, createAtomicRepairTransaction } from "./backend/intelligent-component-root-cause.mjs";
import { analyzeRuntimeError } from "./backend/intelligent-component-runtime.mjs";
import { analyzeBuildConfiguration } from "./backend/intelligent-component-build.mjs";
(() => {
"use strict";
const DB="behavior-passport-studio-v1",STORE="projects",MAX_FILES=2000,MAX_FILE=64*1024*1024,MAX_TOTAL=100*1024*1024;
let compilerReport={status:"idle",diagnostics:[],version:"",analyzedFiles:0,error:"",projectId:null},codeRevision=0,compilerRun=0,compilerTimer=0,pendingAtomicRepair=null,runtimeDiagnostic=null;
const $=id=>document.getElementById(id);let generatedWebsiteCandidates=[];
const candidatePreviewObserver=typeof ResizeObserver!=="undefined"?new ResizeObserver(entries=>entries.forEach(entry=>{const frame=entry.target.querySelector("iframe");const width=entry.contentRect.width;if(!frame||width<=0)return;const scale=width/1280;frame.style.transform="scale("+scale+")";entry.target.style.height=Math.min(235,1000*scale)+"px"})):null;let db,project=null,activePath=null,openTabs=[],saveTimer=0,previewTimer=0,toastTimer=0,consoleLines=[],currentPreviewPath="index.html",collapsedFolders=new Set(),collapsedLayers=new Set(),selectedVisual=null,lastVisualBackgroundValue=null,draggedLayer=null,visualEditMode=false,activeVisualBreakpoint="desktop";
const starterFiles=[
{path:"index.html",kind:"text",content:"<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n  <title>My first website</title>\n  <link rel=\"stylesheet\" href=\"styles.css\">\n</head>\n<body>\n  <main class=\"hero\">\n    <p class=\"eyebrow\">MY FIRST PROJECT</p>\n    <h1>Hello, universe.</h1>\n    <p>Edit this page and watch your changes appear in the preview.</p>\n    <button id=\"hello-button\">Try me</button>\n  </main>\n  <script src=\"app.js\"></script>\n</body>\n</html>"},
{path:"styles.css",kind:"text",content:"*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101827;color:#f3f6fb;font:18px system-ui,sans-serif}.hero{max-width:720px;padding:48px}h1{font-size:clamp(42px,8vw,76px);letter-spacing:-.05em;margin:10px 0}.eyebrow{font-size:12px;letter-spacing:.2em;color:#9dbbdb}button{border:0;border-radius:8px;padding:12px 18px;background:#dbe8f5;color:#172438;font-weight:700;cursor:pointer}"},
{path:"app.js",kind:"text",content:"document.querySelector('#hello-button')?.addEventListener('click',()=>{\n  document.querySelector('h1').textContent='You made it work!';\n  console.log('Button interaction passed');\n});"}];
function toast(m){const e=$("toast");e.textContent=m;e.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove("show"),2600)}
function setStatus(m,error=false){$("save-state").textContent=m;$("save-state").style.color=error?"#e19a9a":""}
function bytes(n){if(n<1024)return n+" B";if(n<1024**2)return(n/1024).toFixed(1)+" KB";if(n<1024**3)return(n/1024**2).toFixed(1)+" MB";return(n/1024**3).toFixed(2)+" GB"}
function openDB(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE,{keyPath:"id"})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function txDone(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Storage transaction aborted"))})}
async function allProjects(){const tx=db.transaction(STORE,"readonly"),req=tx.objectStore(STORE).getAll();return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error)})}
async function persist(){if(!project)return;const current=projectHistorySnapshot();if(!projectHistory.applying&&projectHistory.projectId===project.id&&projectHistory.last!==null&&current!==projectHistory.last){projectHistory.undo.push(projectHistory.last);if(projectHistory.undo.length>100)projectHistory.undo.shift();projectHistory.redo.length=0;projectHistory.last=current;updateHistoryButtons()}else if(projectHistory.projectId!==project.id||projectHistory.last===null){projectHistory.projectId=project.id;projectHistory.last=current}const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put({...project,updatedAt:Date.now()});await txDone(tx);setStatus("Saved on this device");$("dirty-state").textContent="All changes saved"}
let projectHistory={projectId:null,undo:[],redo:[],last:null,applying:false};
function projectHistorySnapshot(){return project?JSON.stringify({files:project.files,folders:project.folders||[],layerLocks:project.layerLocks||[]}):null}
function resetProjectHistory(){projectHistory={projectId:project?.id||null,undo:[],redo:[],last:projectHistorySnapshot(),applying:false};updateHistoryButtons()}
function checkpointProjectHistory(){if(!project)return;const current=projectHistorySnapshot();if(projectHistory.projectId!==project.id||projectHistory.last===null){projectHistory.projectId=project.id;projectHistory.last=current;return}if(current!==projectHistory.last){projectHistory.undo.push(projectHistory.last);if(projectHistory.undo.length>100)projectHistory.undo.shift();projectHistory.redo.length=0;projectHistory.last=current;updateHistoryButtons()}}
function scheduleSave(){if(!project)return;const current=projectHistorySnapshot();if(!projectHistory.applying&&projectHistory.projectId===project.id&&projectHistory.last!==null&&current!==projectHistory.last){projectHistory.undo.push(projectHistory.last);if(projectHistory.undo.length>100)projectHistory.undo.shift();projectHistory.redo.length=0;projectHistory.last=current;updateHistoryButtons()}else if(projectHistory.projectId!==project.id||projectHistory.last===null){projectHistory.projectId=project.id;projectHistory.last=current}$("dirty-state").textContent="Unsaved changes";setStatus("Saving…");clearTimeout(saveTimer);saveTimer=setTimeout(()=>persist().catch(e=>setStatus("Save failed: "+e.message,true)),350)}
function projectDate(value){try{return new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}).format(new Date(value||Date.now()))}catch{return "Recently saved"}}
async function renderProjectLibrary(){const list=$("project-library-list");if(!list)return;list.innerHTML='<div class="project-library-empty">Loading projects…</div>';try{const rows=(await allProjects()).sort((a,b)=>(b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0));if(!rows.length){list.innerHTML='<div class="project-library-empty">No saved projects yet. Create a project and it will appear here.</div>';return}list.innerHTML=rows.map(p=>'<article class="project-library-card" data-project-card="'+esc(p.id)+'"><div class="project-library-card-main"><strong>'+esc(p.name||"Untitled project")+'</strong><span>'+Number(p.files?.length||0)+' files · '+esc(projectDate(p.updatedAt||p.createdAt))+'</span><small>'+esc(bytes((p.files||[]).reduce((n,f)=>n+fileBytes(f),0)))+'</small></div><div class="project-library-actions"><button class="button primary" type="button" data-open-project="'+esc(p.id)+'">'+(project?.id===p.id?"Open current":"Open project")+'</button><button class="text-button danger" type="button" data-remove-project="'+esc(p.id)+'">Delete</button></div></article>').join("")}catch(error){list.innerHTML='<div class="project-library-empty">Could not read saved projects: '+esc(error.message)+'</div>'}}
async function openSavedProject(id){if(project?.id===id){$("project-library").close();return}try{if(project){clearTimeout(saveTimer);await persist()}const rows=await allProjects(),next=rows.find(p=>p.id===id);if(!next)throw new Error("That saved project is no longer available.");validateProject(next.files);project=next;activePath=null;openTabs=[];selectedVisual=null;currentPreviewPath=project.files.some(f=>f.path==="index.html")?"index.html":project.files.find(f=>f.kind==="text")?.path||"index.html";render();setStatus("Opened saved project · "+project.name);$("project-library").close();toast("Project opened.")}catch(error){setStatus("Could not open project: "+error.message,true);toast(error.message)}}
async function removeSavedProject(id){const rows=await allProjects(),target=rows.find(p=>p.id===id);if(!target||!confirm('Delete "'+(target.name||"Untitled project")+'" permanently from this browser?'))return;try{const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).delete(id);await txDone(tx);if(project?.id===id){project=null;activePath=null;openTabs=[];render()}await renderProjectLibrary();setStatus("Project deleted from this device")}catch(error){toast("Could not delete project: "+error.message)}}
function safePath(path){path=String(path||"").replace(/\\/g,"/").normalize("NFC");const parts=path.split("/");if(!path||path.length>240||path.startsWith("/")||/^[a-z]:/i.test(path)||/[<>:"|?*\x00-\x1f]/.test(path)||parts.some(x=>!x||x==="."||x===".."||x.startsWith(".")||x.endsWith(".")||x.endsWith(" "))||parts.some(x=>["node_modules",".git",".env"].includes(x.toLowerCase())))throw new Error("Unsafe or unsupported project path: "+path);return path}
function fileBytes(f){return f.kind==="asset"?Math.floor((f.base64||"").length*3/4):new TextEncoder().encode(f.content||"").byteLength}
function validateProject(files){if(!Array.isArray(files)||files.length>MAX_FILES)throw new Error("Project exceeds the 2,000-file limit.");const seen=new Set();let total=0;for(const f of files){f.path=safePath(f.path);const key=f.path.toLowerCase();if(seen.has(key))throw new Error("Duplicate project path: "+f.path);seen.add(key);const size=fileBytes(f);if(size>MAX_FILE)throw new Error(f.path+" exceeds 64 MB.");total+=size;if(total>MAX_TOTAL)throw new Error("Project exceeds the 100 MB local workspace limit.");if(f.kind==="text"&&typeof f.content!=="string")throw new Error("Invalid text file: "+f.path);if(f.kind==="asset"&&typeof f.base64!=="string")throw new Error("Invalid asset file: "+f.path)}return total}
function esc(v){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}

function collectCodeDiagnostics(){
 if(!project)return {diagnostics:[],errors:0};
 const textFiles=project.files.filter(file=>file.kind==="text"&&typeof file.content==="string");
 const report=analyzeProjectDiagnostics(textFiles),diagnostics=[...report.diagnostics];
 if(compilerReport.status==="ready"&&compilerReport.projectId===project.id)diagnostics.push(...compilerReport.diagnostics);
 if(runtimeDiagnostic&&runtimeDiagnostic.projectId===project.id&&runtimeDiagnostic.revision===codeRevision)diagnostics.push(runtimeDiagnostic);
 const rank={error:0,warning:1,info:2};
 diagnostics.sort((a,b)=>(rank[a.severity]??3)-(rank[b.severity]??3)||a.path.localeCompare(b.path)||a.line-b.line);
 return {diagnostics,errors:diagnostics.filter(item=>item.severity==="error").length};
}
async function refreshCompilerDiagnostics(){
 if(!project)return compilerReport;
 const run=++compilerRun,revision=codeRevision,projectId=project.id;
 const files=project.files.filter(file=>file.kind==="text"&&typeof file.content==="string").map(file=>({path:file.path,content:file.content}));
 compilerReport={status:"checking",diagnostics:[],version:"",analyzedFiles:0,error:"",projectId};
 try{
  const ts=await loadTypeScriptCompiler();
  const result=analyzeWithTypeScript(ts,files);
  if(run!==compilerRun||revision!==codeRevision||project?.id!==projectId)return compilerReport;
  compilerReport={status:"ready",diagnostics:[...result.diagnostics],version:result.version,analyzedFiles:result.analyzedFiles,error:"",projectId};
 }catch(error){
  if(run!==compilerRun||revision!==codeRevision||project?.id!==projectId)return compilerReport;
  compilerReport={status:"unavailable",diagnostics:[],version:"",analyzedFiles:0,error:error?.message||"Compiler unavailable",projectId};
 }
 renderCodeIntelligence();
 return compilerReport;
}
function scheduleCompilerDiagnostics(){
 clearTimeout(compilerTimer);
 compilerTimer=setTimeout(()=>refreshCompilerDiagnostics(),420);
}
function renderCodeIntelligence(){
 const host=$("bottom-problems");if(!host)return;
 if(!project){host.textContent="Open a project to analyze its code.";return}
 const report=collectCodeDiagnostics(),issues=report.diagnostics;
 const rootReport=analyzeRootCauses(project.files.filter(file=>file.kind==="text"),issues);
 const repairPlan=createRootCauseRepairPlan(project.files.filter(file=>file.kind==="text"),issues,rootReport);
 const atomicPlan=createAtomicRepairTransaction(project.files.filter(file=>file.kind==="text"),issues,rootReport);
 const buildReport=analyzeBuildConfiguration(project.files.filter(file=>file.kind==="text"));
 const buildMarkup='<section class="code-build-summary"><strong>Build configuration · '+esc(buildReport.framework)+' · '+esc(buildReport.status.replace(/-/g," "))+'</strong>'+(buildReport.buildCommand?'<p>Build script: <code>'+esc(buildReport.buildCommand)+'</code></p>':'')+(buildReport.diagnostics.length?buildReport.diagnostics.map(item=>'<p>'+esc(item.message)+'</p>').join(""):'<p>Static framework and build configuration checks passed.</p>')+'<small>'+esc(buildReport.limitations)+'</small></section>';
 const rootMarkup=rootReport.rootCauses.length
  ?'<section class="code-root-cause-summary"><strong>Root-cause analysis · '+rootReport.rootCauseCount+' likely causes</strong>'+rootReport.rootCauses.map(root=>'<article class="code-root-cause"><div><b>'+esc(root.kind.replace(/-/g," "))+'</b><span>'+esc(root.confidence.toUpperCase())+' confidence</span></div><p>'+esc(root.message)+'</p><small>'+esc(root.path)+':'+Number(root.line||1)+' · '+root.diagnostics.length+' related finding(s) · '+root.affectedFiles.length+' affected file(s)'+(root.upstreamFindings.length?' · '+root.upstreamFindings.length+' upstream finding(s)':'')+'</small></article>').join("")+'<small>'+repairPlan.steps.length+' deterministic repair step(s) available for review · '+repairPlan.manualReview.length+' finding group(s) need manual diagnosis</small>'+(atomicPlan.status==='staged'?'<a href="#" class="code-repair-link" data-code-repair-atomic-preview>Preview atomic repair · '+atomicPlan.filesChanged+' file(s)</a>':'')+'</section>'
  :'<section class="code-root-cause-summary"><strong>Root-cause analysis</strong><p>No error root causes found by the available checks.</p></section>';
 const activeCompilerStatus=compilerReport.projectId===project.id?compilerReport.status:"idle";
 const compilerStatus=activeCompilerStatus==="ready"
  ?'<div class="code-compiler-status">TypeScript Compiler '+esc(compilerReport.version)+' · checked '+compilerReport.analyzedFiles+' source files · source stays on this device</div>'
  :activeCompilerStatus==="unavailable"
   ?'<div class="code-compiler-status is-warning">Compiler unavailable · showing basic static checks only. '+esc(compilerReport.error)+'</div>'
   :activeCompilerStatus==="checking"
    ?'<div class="code-compiler-status">TypeScript Compiler · checking source locally…</div>'
    :'<div class="code-compiler-status">Compiler check runs before preview. Project source is never uploaded or executed by diagnostics.</div>';
 if(!issues.length){host.innerHTML=compilerStatus+rootMarkup+buildMarkup+'<div class="code-health-ok">Code Health · No issues found by the available checks.</div>';return}
 host.innerHTML=compilerStatus+rootMarkup+buildMarkup+'<div class="code-health-summary"><strong>'+report.errors+' errors</strong><span>'+issues.length+' total findings · live analysis</span></div>'+issues.map(issue=>{
  const proposal=createSafeRepairProposal(project.files.filter(file=>file.kind==="text"),issue.id);
  return '<article class="code-diagnostic"><div class="code-diagnostic-heading"><strong>'+esc(issue.message)+'</strong><span>'+esc(issue.severity.toUpperCase())+'</span></div><div class="code-diagnostic-location"><a href="#" data-code-open="'+esc(issue.path)+'" data-code-line="'+Number(issue.line||1)+'">'+esc(issue.path)+':'+Number(issue.line||1)+':'+Number(issue.column||1)+'</a> · '+esc(issue.code)+'</div>'+(proposal?'<a href="#" class="code-repair-link" data-code-repair-preview="'+esc(issue.id)+'">Preview safe correction</a>':'')+'</article>';
 }).join("");
}
function showAtomicRepairPreview(){
 const files=project?.files.filter(file=>file.kind==="text")||[],issues=collectCodeDiagnostics().diagnostics;
 const roots=analyzeRootCauses(files,issues),transaction=createAtomicRepairTransaction(files,issues,roots);
 if(transaction.status!=="staged"){toast("Atomic repair blocked: source conflicts or new static errors were detected.");return}
 pendingAtomicRepair={projectId:project.id,revision:codeRevision,transaction};
 const host=$("bottom-problems");host.querySelector(".code-repair-preview")?.remove();
 const panel=document.createElement("section");panel.className="code-repair-preview";
 const title=document.createElement("strong");title.textContent="Atomic multi-file repair · "+transaction.filesChanged+" file(s)";
 const note=document.createElement("p");note.textContent="All proposed changes are staged together. Lightweight static checks passed; the TypeScript compiler must also pass before the changes are kept.";
 panel.append(title,note);
 for(const step of transaction.steps){
  const item=document.createElement("div");item.className="code-repair-file";
  const heading=document.createElement("strong");heading.textContent=step.path+" · "+step.description;
  const columns=document.createElement("div");columns.className="code-repair-columns";
  const before=document.createElement("div"),after=document.createElement("div"),beforeLabel=document.createElement("span"),afterLabel=document.createElement("span"),beforeCode=document.createElement("pre"),afterCode=document.createElement("pre");
  beforeLabel.textContent="BEFORE";afterLabel.textContent="AFTER";beforeCode.textContent=step.originalContent;afterCode.textContent=step.correctedContent;
  before.append(beforeLabel,beforeCode);after.append(afterLabel,afterCode);columns.append(before,after);item.append(heading,columns);panel.append(item);
 }
 const actions=document.createElement("div");
 actions.innerHTML='<a href="#" data-code-repair-atomic-apply>Apply all verified changes</a> <a href="#" data-code-repair-dismiss>Dismiss</a>';
 panel.append(actions);host.append(panel);
}
async function applyAtomicRepair(){
 const pending=pendingAtomicRepair;
 if(!pending||!project||pending.projectId!==project.id||pending.revision!==codeRevision){pendingAtomicRepair=null;toast("Repair preview is stale. Run diagnostics again.");return}
 const files=project.files.filter(file=>file.kind==="text"),issues=collectCodeDiagnostics().diagnostics,roots=analyzeRootCauses(files,issues);
 const fresh=createAtomicRepairTransaction(files,issues,roots);
 if(fresh.status!=="staged"||fresh.filesChanged!==pending.transaction.filesChanged){pendingAtomicRepair=null;toast("Repair rejected: the project changed after preview.");renderCodeIntelligence();return}
 const changed=fresh.stagedFiles.filter(staged=>{const current=project.files.find(file=>file.path===staged.path);return current&&current.content!==staged.content});
 const originals=changed.map(staged=>({path:staged.path,content:project.files.find(file=>file.path===staged.path).content}));
 const previousCompilerReport=compilerReport;
 if(!changed.length){pendingAtomicRepair=null;toast("No source changes remain to apply.");return}
 for(const staged of changed){const current=project.files.find(file=>file.path===staged.path);current.content=staged.content}
 codeRevision++;compilerReport={status:"pending",diagnostics:[],version:"",analyzedFiles:0,error:"",projectId:project.id};
 const verified=await refreshCompilerDiagnostics();
 const remaining=collectCodeDiagnostics().diagnostics.filter(issue=>issue.severity==="error");
 if(verified.status!=="ready"||remaining.length){
  for(const original of originals){const current=project.files.find(file=>file.path===original.path);if(current)current.content=original.content}
  codeRevision++;pendingAtomicRepair=null;compilerReport=previousCompilerReport;
  renderCodeIntelligence();schedulePreview();toast(verified.status!=="ready"?"Repair rolled back: compiler verification was unavailable.":"Repair rolled back: compiler found remaining errors.");
  return;
 }
 for(const original of originals)pushEditorHistory(original.path,original.content);
 const active=project.files.find(file=>file.path===activePath);
 if(active){$("code-editor").value=active.content;updateEditorPosition();syncCodeSurface();renderAutocomplete()}
 pendingAtomicRepair=null;scheduleSave();renderCodeIntelligence();schedulePreview();
 toast("All "+changed.length+" file repairs passed compiler verification. Undo is available.");
}
function showCodeRepairPreview(diagnosticId){
 const files=project?.files.filter(file=>file.kind==="text")||[],proposal=createSafeRepairProposal(files,diagnosticId);
 if(!proposal)return;
 const host=$("bottom-problems");host.querySelector(".code-repair-preview")?.remove();
 const panel=document.createElement("section");panel.className="code-repair-preview";
 panel.innerHTML='<strong>Suggested correction · '+esc(proposal.path)+'</strong><p>'+esc(proposal.description)+'</p><div class="code-repair-columns"><div><span>BEFORE</span><pre></pre></div><div><span>AFTER</span><pre></pre></div></div><a href="#" data-code-repair-apply="'+esc(diagnosticId)+'">Apply correction</a> <a href="#" data-code-repair-dismiss>Dismiss</a>';
 const pres=panel.querySelectorAll("pre");pres[0].textContent=proposal.originalContent;pres[1].textContent=proposal.correctedContent;host.append(panel);
}
function applyCodeRepair(diagnosticId){
 const files=project?.files.filter(file=>file.kind==="text")||[],proposal=createSafeRepairProposal(files,diagnosticId);
 if(!proposal)return;
 const file=project.files.find(item=>item.path===proposal.path);
 if(!file||file.content!==proposal.originalContent)return;
 const previous=file.content;file.content=proposal.correctedContent;codeRevision++;compilerReport={status:"pending",diagnostics:[],version:"",analyzedFiles:0,error:"",projectId:project?.id||null};
 const remaining=collectCodeDiagnostics().diagnostics.filter(item=>item.path===file.path&&item.severity==="error");
 if(remaining.length){file.content=previous;renderCodeIntelligence();toast("Repair rejected: verification found remaining errors.");return}
 pushEditorHistory(file.path,previous);
 if(activePath===file.path){$("code-editor").value=file.content;updateEditorPosition();syncCodeSurface();renderAutocomplete()}
 scheduleSave();renderCodeIntelligence();schedulePreview();toast("Correction applied and verified. Undo is available.");
}
function render(){if(!project){resetProjectHistory();$("welcome").hidden=false;$("workspace").hidden=true;return}if(projectHistory.projectId!==project.id)resetProjectHistory();$("welcome").hidden=true;$("workspace").hidden=false;$("project-name").value=project.name;$("file-count").textContent=project.files.length+" files";$("project-size").textContent=bytes(project.files.reduce((n,f)=>n+fileBytes(f),0));renderTree();renderTabs();renderEditor();renderPageSelect();renderLayers();if(!activePath&&project.files.length)openFile(project.files.find(f=>f.path==="index.html")?.path||project.files[0].path)}
function renderTree(){const q=$("file-search").value.trim().toLowerCase(),root={folders:new Map(),files:[]};const ensureFolder=(parts)=>{let node=root,path="";for(const part of parts){path=path?path+"/"+part:part;if(!node.folders.has(part))node.folders.set(part,{name:part,path,folders:new Map(),files:[]});node=node.folders.get(part)}return node};for(const folder of project.folders||[])ensureFolder(folder.split("/"));for(const file of project.files){const parts=file.path.split("/"),name=parts.pop(),parent=ensureFolder(parts);parent.files.push({...file,name})}const rows=[];const visit=(node,depth)=>{const folders=[...node.folders.values()].sort((a,b)=>a.name.localeCompare(b.name));for(const folder of folders){const matching=[...folder.files.map(f=>f.path),...collectPaths(folder)].some(p=>p.toLowerCase().includes(q));if(q&&!folder.path.toLowerCase().includes(q)&&!matching)continue;rows.push('<button class="file-row folder-row" data-folder="'+encodeURIComponent(folder.path)+'" style="padding-left:'+(7+depth*13)+'px"><span class="file-icon">'+(collapsedFolders.has(folder.path)?"▸":"▾")+'</span><span class="file-name">'+esc(folder.name)+'</span></button>');if(!collapsedFolders.has(folder.path))visit(folder,depth+1)}for(const file of [...node.files].sort((a,b)=>a.name.localeCompare(b.name))){if(q&&!file.path.toLowerCase().includes(q))continue;rows.push('<button class="file-row '+(file.path===activePath?"active":"")+'" data-path="'+encodeURIComponent(file.path)+'" style="padding-left:'+(7+depth*13)+'px"><span class="file-icon">'+(file.kind==="asset"?"◇":"▤")+'</span><span class="file-name">'+esc(file.name)+'</span></button>')}};const collectPaths=node=>[...node.files.map(f=>f.path),...[...node.folders.values()].flatMap(collectPaths)];visit(root,0);$("file-tree").innerHTML=rows.join("")||'<div class="muted" style="padding:12px">No matching files.</div>'}

function layerSelector(node){const parts=[];while(node&&node!==node.ownerDocument.body){const tag=node.tagName.toLowerCase();let index=1;for(let sibling=node.previousElementSibling;sibling;sibling=sibling.previousElementSibling)if(sibling.tagName===node.tagName)index++;parts.unshift(tag+":nth-of-type("+index+")");node=node.parentElement}return "body"+(parts.length?" > "+parts.join(" > "):"")}
function layerDisplayName(node){const custom=node.getAttribute("data-studio-layer-name");if(custom)return custom;if(node.id)return "#"+node.id;const cls=typeof node.className==="string"?node.className.trim().split(/\s+/).filter(Boolean).slice(0,2):[];if(cls.length)return node.tagName.toLowerCase()+"."+cls.join(".");const text=(node.innerText||node.textContent||"").replace(/\s+/g," ").trim();return node.tagName.toLowerCase()+(text?" · "+text.slice(0,28):"")}
function renderLayers(){const host=$("layers-list"),file=project?.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!host)return;if(!file){host.innerHTML='<div class="layers-empty">Choose an HTML page to inspect its layers.</div>';return}const doc=new DOMParser().parseFromString(file.content,"text/html"),locks=new Set(project.layerLocks||[]),rows=[];let count=0;const visit=(parent,depth,ancestorCollapsed=false)=>{for(const node of [...parent.children]){if(count>=180)break;if(["SCRIPT","STYLE","TEMPLATE"].includes(node.tagName))continue;const selector=layerSelector(node);if(!isSafeVisualSelector(selector))continue;count++;const hidden=node.style.display==="none",locked=locks.has(selector),label=layerDisplayName(node),children=[...node.children].filter(child=>!["SCRIPT","STYLE","TEMPLATE"].includes(child.tagName)),hasChildren=children.length>0,collapsed=collapsedLayers.has(selector);rows.push('<div class="layer-row '+(selectedVisual?.selector===selector?"selected":"")+'" data-layer-row="'+esc(selector)+'" draggable="'+(!locked)+'" style="--layer-depth:'+Math.min(depth,8)+'"><button class="layer-disclosure" type="button" data-layer-toggle="'+esc(selector)+'" aria-label="'+(collapsed?"Expand":"Collapse")+' layer" '+(!hasChildren?'disabled':'')+'>'+ (hasChildren?(collapsed?"▸":"▾"):"·")+'</button><button class="layer-name" type="button" data-layer-select="'+esc(selector)+'" title="'+esc(selector)+'"><span class="layer-kind">'+esc(node.tagName.toLowerCase())+'</span><span class="layer-label">'+esc(label)+'</span></button><button class="layer-action" type="button" data-layer-action="visibility" data-layer-selector="'+esc(selector)+'" title="'+(hidden?"Show":"Hide")+' layer" aria-label="'+(hidden?"Show":"Hide")+' layer">'+(hidden?"◉":"◎")+'</button><button class="layer-action '+(locked?"is-locked":"")+'" type="button" data-layer-action="'+(locked?"unlock":"lock")+'" data-layer-selector="'+esc(selector)+'" title="'+(locked?"Unlock":"Lock")+' layer" aria-label="'+(locked?"Unlock":"Lock")+' layer">'+(locked?"▣":"◇")+'</button></div>');if(hasChildren&&!collapsed)visit(node,depth+1,ancestorCollapsed)}};visit(doc.body,0);host.innerHTML=rows.join("")||'<div class="layers-empty">No editable page elements found.</div>'}
function captureLockedLayerNodes(doc){return new Set((project.layerLocks||[]).map(selector=>{try{return doc.querySelector(selector)}catch{return null}}).filter(Boolean))}function refreshLayerLocks(nodes){project.layerLocks=[...nodes].map(layerSelector)}
function canContainLayer(node){return !!node&&["BODY","MAIN","DIV","SECTION","ARTICLE","HEADER","FOOTER","NAV","ASIDE","UL","OL","LI","FORM","FIELDSET","DETAILS","FIGURE","PICTURE","A","BUTTON"].includes(node.tagName)}
function handleLayerDrop(sourceSelector,targetSelector,placement="before"){if(!project||sourceSelector===targetSelector||!isSafeVisualSelector(sourceSelector)||!isSafeVisualSelector(targetSelector))return false;const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file)return false;const locks=new Set(project.layerLocks||[]);if(locks.has(sourceSelector)||locks.has(targetSelector)){toast("Unlock both layers before moving them.");return false}const doc=new DOMParser().parseFromString(file.content,"text/html"),lockedNodes=captureLockedLayerNodes(doc);let source,target;try{source=doc.querySelector(sourceSelector);target=doc.querySelector(targetSelector)}catch{return false}if(!source||!target||source===doc.body||target===doc.body||source===target||source.contains(target))return false;if(placement==="inside"){if(!canContainLayer(target)){toast("Drop inside a container layer (section, div, nav, list, etc.).");return false}if(target===source.parentElement)return false;target.appendChild(source)}else{if(source.parentElement!==target.parentElement)return false;const reference=placement==="after"?target.nextSibling:target;if(reference===source||source.nextSibling===reference)return false;source.parentElement.insertBefore(source,reference)}refreshLayerLocks(lockedNodes);selectedVisual=null;saveLayerDocument(doc);renderLayers();toast(placement==="inside"?"Layer nested successfully.":"Layer order updated.");return true}
function saveLayerDocument(doc){const file=project?.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file)return false;pushEditorHistory(file.path,file.content);file.content="<!doctype html>\n"+doc.documentElement.outerHTML;if(activePath===file.path){const editor=$("code-editor"),start=editor.selectionStart,end=editor.selectionEnd;editor.value=file.content;editor.setSelectionRange(Math.min(start,file.content.length),Math.min(end,file.content.length));updateEditorPosition();syncCodeSurface()}scheduleSave();schedulePreview();return true}
function handleLayerAction(action,selector){if(!project||!isSafeVisualSelector(selector))return;const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file)return;const doc=new DOMParser().parseFromString(file.content,"text/html");let node=null;try{node=doc.querySelector(selector)}catch{}if(!node||node===doc.body)return;project.layerLocks=project.layerLocks||[];const locks=new Set(project.layerLocks);if(action==="lock"||action==="unlock"){if(action==="lock")locks.add(selector);else locks.delete(selector);project.layerLocks=[...locks];scheduleSave();renderLayers();return}if(action==="visibility"){node.style.display=node.style.display==="none"?"":"none"}else if(action==="rename"){const current=node.getAttribute("data-studio-layer-name")||layerDisplayName(node),next=prompt("Layer name",current);if(next===null)return;if(next.trim())node.setAttribute("data-studio-layer-name",next.trim().slice(0,60));else node.removeAttribute("data-studio-layer-name")}else if(action==="up"||action==="down"){const sibling=action==="up"?node.previousElementSibling:node.nextElementSibling;if(!sibling||["SCRIPT","STYLE","TEMPLATE"].includes(sibling.tagName))return;if(action==="up"||action==="down"){const lockedNodes=captureLockedLayerNodes(doc);if(action==="up")node.parentElement.insertBefore(node,sibling);else node.parentElement.insertBefore(sibling,node);refreshLayerLocks(lockedNodes)}}else return;saveLayerDocument(doc);renderLayers()}
function updateEditorPosition(){const editor=$("code-editor"),pos=lineColumn(editor.value,editor.selectionStart);$("editor-position").textContent="Ln "+pos.line+", Col "+pos.column}
const editorHistory=new Map();
function historyFor(path){if(!editorHistory.has(path))editorHistory.set(path,{undo:[],redo:[],last:null});return editorHistory.get(path)}
function pushEditorHistory(path,value){if(!path||typeof value!=="string")return;const h=historyFor(path);if(h.last===value)return;h.undo.push(value);if(h.undo.length>100)h.undo.shift();h.redo.length=0;h.last=value;updateHistoryButtons()}
function updateHistoryButtons(){const u=$("undo-edit"),r=$("redo-edit");if(u)u.disabled=!projectHistory.undo.length;if(r)r.disabled=!projectHistory.redo.length}
function restoreProjectHistory(snapshot){if(!project||!snapshot)return;const state=JSON.parse(snapshot);project.files=state.files;project.folders=state.folders||[];project.layerLocks=state.layerLocks||[];projectHistory.applying=true;projectHistory.last=projectHistorySnapshot();projectHistory.projectId=project.id;const file=project.files.find(x=>x.path===activePath&&x.kind==="text");if(file){const editor=$("code-editor");editor.value=file.content;updateEditorPosition();syncCodeSurface();renderAutocomplete()}renderTree();renderTabs();renderLayers();renderPageSelect();schedulePreview();scheduleSave();projectHistory.applying=false;updateHistoryButtons()}
function undoEditor(){if(!project||!projectHistory.undo.length)return;const current=projectHistorySnapshot();projectHistory.redo.push(current);const previous=projectHistory.undo.pop();restoreProjectHistory(previous)}
function redoEditor(){if(!project||!projectHistory.redo.length)return;const current=projectHistorySnapshot();projectHistory.undo.push(current);const next=projectHistory.redo.pop();restoreProjectHistory(next)}
function recordFileMutation(file){if(file?.kind==="text")pushEditorHistory(file.path,file.content)}
let completionItems=[],completionIndex=0;
function renderAutocomplete(){const editor=$("code-editor"),language=$("editor-language").textContent,items=autocompleteSuggestions(editor.value,editor.selectionStart,language);completionItems=items;completionIndex=0;const menu=$("autocomplete-menu");if(!items.length||editor.disabled||document.activeElement!==editor){menu.hidden=true;menu.innerHTML="";return}menu.innerHTML=items.map((item,index)=>'<button type="button" class="completion-item '+(index===0?"active":"")+'" data-completion="'+index+'"><span>'+esc(item.label)+'</span><small>'+esc(item.kind)+'</small></button>').join("");menu.hidden=false}
function acceptAutocomplete(index=completionIndex){const item=completionItems[index];if(!item)return false;const editor=$("code-editor"),value=editor.value;setEditorValue(value.slice(0,item.start)+item.text+value.slice(item.end),item.start+item.text.length,item.start+item.text.length);completionItems=[];$("autocomplete-menu").hidden=true;editor.focus();return true}

function syncCodeSurface(){const editor=$("code-editor"),content=$("code-highlight-content"),gutter=$("code-line-gutter"),language=$("editor-language").textContent;content.innerHTML=highlightCode(editor.value,language);gutter.textContent=lineNumbers(editor.value);content.style.transform="translate("+(-editor.scrollLeft)+"px,"+(-editor.scrollTop)+"px)";gutter.style.transform="translateY("+(-editor.scrollTop)+"px)";$("code-editor-wrap").dataset.language=language}
function syncEditorScroll(){const editor=$("code-editor"),content=$("code-highlight-content"),gutter=$("code-line-gutter");content.style.transform="translate("+(-editor.scrollLeft)+"px,"+(-editor.scrollTop)+"px)";gutter.style.transform="translateY("+(-editor.scrollTop)+"px)"}
function insertPair(editor,close){const start=editor.selectionStart,end=editor.selectionEnd,value=editor.value;setEditorValue(value.slice(0,start)+close+value.slice(end),start,start);}
function setEditorValue(value,start,end){const editor=$("code-editor"),f=project?.files.find(x=>x.path===activePath);if(!f||f.kind!=="text")return;pushEditorHistory(f.path,f.content);editor.value=value;f.content=value;historyFor(f.path).last=value;updateHistoryButtons();editor.setSelectionRange(Math.min(start,value.length),Math.min(end,value.length));updateEditorPosition();syncCodeSurface();scheduleSave();schedulePreview()}
async function formatActiveDocument(){const editor=$("code-editor"),language=$("editor-language").textContent;if(editor.disabled)return;const source=editor.value;const button=$("format-document");if(button)button.disabled=true;try{const result=await formatDocumentAsync(source,language);if(result.error){toast("Cannot format: "+result.error);return}if(result.unsupported){toast("No safe formatter is available for this file type yet.");return}if(editor.value!==source){toast("Formatting cancelled because the document changed while the formatter was loading.");return}if(!result.changed||result.formatted===source){toast("Already formatted.");return}setEditorValue(result.formatted,0,0);toast(language+" formatted locally.");}finally{if(button)button.disabled=false}}
function openFind(replace=false){$("find-tools").hidden=false;$("replace-tools").hidden=!replace;$("find-query").focus();$("find-query").select()}
function closeFind(){$("find-tools").hidden=true;$("code-editor").focus()}
function findNext(){const editor=$("code-editor"),query=$("find-query").value,match=findNextMatch(editor.value,query,editor.selectionEnd);if(!match){toast(query?"No matches found.":"Enter text to find.");return}editor.focus();editor.setSelectionRange(match.start,match.end);updateEditorPosition()}
function replaceCurrent(){const editor=$("code-editor"),query=$("find-query").value;if(!query){toast("Enter text to find.");return}const selected=editor.value.slice(editor.selectionStart,editor.selectionEnd);if(selected.toLocaleLowerCase()===query.toLocaleLowerCase()){const start=editor.selectionStart,replacement=$("replace-query").value;setEditorValue(editor.value.slice(0,start)+replacement+editor.value.slice(editor.selectionEnd),start,start+replacement.length)}findNext()}
function replaceEveryMatch(){const editor=$("code-editor"),result=replaceAllText(editor.value,$("find-query").value,$("replace-query").value);if(!result.count){toast("No matches found.");return}setEditorValue(result.value,0,0);toast("Replaced "+result.count+" occurrence(s).")}
function handleEditorKeys(e){const editor=e.currentTarget;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();if(e.shiftKey)redoEditor();else undoEditor();return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="y"){e.preventDefault();redoEditor();return}if(!$("autocomplete-menu").hidden){if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();completionIndex=(completionIndex+(e.key==="ArrowDown"?1:completionItems.length-1))%completionItems.length;$("autocomplete-menu").querySelectorAll(".completion-item").forEach((node,index)=>node.classList.toggle("active",index===completionIndex));return}if(e.key==="Enter"||e.key==="Tab"){e.preventDefault();acceptAutocomplete();return}if(e.key==="Escape"){$("autocomplete-menu").hidden=true;completionItems=[];return}}if(e.shiftKey&&e.altKey&&e.key.toLowerCase()==="f"){e.preventDefault();formatActiveDocument();return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="f"){e.preventDefault();openFind(false);return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="h"){e.preventDefault();openFind(true);return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();clearTimeout(saveTimer);persist().then(()=>toast("Project saved locally.")).catch(error=>setStatus("Save failed: "+error.message,true));return}if(e.key==="Tab"){e.preventDefault();const result=indentSelection(editor.value,editor.selectionStart,editor.selectionEnd,"  ",e.shiftKey);setEditorValue(result.value,result.selectionStart,result.selectionEnd);return}const pair=matchingPair(e.key);if(pair&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&editor.selectionStart===editor.selectionEnd){e.preventDefault();const start=editor.selectionStart;setEditorValue(editor.value.slice(0,start)+e.key+pair+editor.value.slice(start),start+1,start+1);return}if(e.key==="Enter"&&!e.shiftKey){const before=editor.value.slice(0,editor.selectionStart),indent=before.slice(before.lastIndexOf("\n")+1).match(/^\s*/)?.[0]||"";if(indent){e.preventDefault();const start=editor.selectionStart,end=editor.selectionEnd;setEditorValue(editor.value.slice(0,start)+"\n"+indent+editor.value.slice(end),start+1+indent.length,start+1+indent.length)}}}
function renderTabs(){$("open-tabs").innerHTML=openTabs.filter(p=>project.files.some(f=>f.path===p)).map(p=>'<button class="tab '+(p===activePath?"active":"")+'" data-tab="'+encodeURIComponent(p)+'">'+esc(p.split("/").pop())+'</button>').join("")}
function renderEditor(){const f=project.files.find(x=>x.path===activePath),editable=f?.kind==="text";$("active-file-path").textContent=f?.path||"Select a file";$("active-file-size").textContent=f?bytes(fileBytes(f)):"";$("editor-language").textContent=editable?languageForPath(f.path):f?.kind==="asset"?"Binary asset":"No file";$("code-editor").disabled=!editable;$("code-editor").value=editable?f.content:"";$("code-editor").placeholder=f?.kind==="asset"?"Binary asset selected. It is stored and exported, not edited as text.":"Select a text file from the explorer to edit it.";$("rename-file").disabled=!f;$("delete-file").disabled=!f;updateEditorPosition();syncCodeSurface();historyFor(activePath||"").last=editable?f.content:null;updateHistoryButtons();if(f?.kind==="asset")$("preview-status").textContent="Asset selected · binary asset preserved."}
function openFile(path){if(!project.files.some(f=>f.path===path))return;activePath=path;if(!openTabs.includes(path))openTabs.push(path);renderTree();renderTabs();renderEditor();renderCodeIntelligence()}
function createProject(template){const name=prompt("Project name","My website");if(!name?.trim())return;const previous=project;project={id:crypto.randomUUID(),name:name.trim().slice(0,80),files:template==="starter"?starterFiles.map(f=>({...f})):[],folders:[],createdAt:Date.now(),updatedAt:Date.now()};activePath=null;openTabs=[];persist().then(()=>{render();toast("Project created and saved locally.");if($("project-library")?.open)renderProjectLibrary()}).catch(e=>{project=previous;render();setStatus("Project could not be saved: "+e.message,true);toast("Save failed. Export or retry before leaving.")})}
function addPage(){if(!project)return;const path=prompt("New page path","about.html");if(!path?.trim())return;try{const safe=safePath(path.trim());if(!/\.html?$/i.test(safe))throw new Error("A page must use an .html extension.");if(project.files.some(f=>f.path.toLowerCase()===safe.toLowerCase()))throw new Error("That page already exists.");project.files.push({path:safe,kind:"text",content:`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(safe.split("/").pop().replace(/\.html?$/i,""))}</title>
</head>
<body>
  <main>
    <h1>New page</h1>
    <p>Start building this page.</p>
    <a href="index.html">Home</a>
  </main>
</body>
</html>`});activePath=safe;openFile(safe);scheduleSave();render();toast("Page created.")}catch(e){toast(e.message)}}
function addFolder(){if(!project)return;const path=prompt("New folder path","assets");if(!path?.trim())return;try{const safe=safePath(path.trim());if(project.folders?.some(x=>x.toLowerCase()===safe.toLowerCase()))throw new Error("Folder already exists.");project.folders=project.folders||[];project.folders.push(safe);scheduleSave();renderTree();toast("Folder added to the project.")}catch(e){toast(e.message)}}
function addFile(){if(!project)return;$("new-file-path").value=activePath?.includes("/")?activePath.split("/").slice(0,-1).join("/")+"/":"";$("file-dialog-error").textContent="";$("file-dialog").showModal();$("new-file-path").focus()}
function commitNewFile(e){e.preventDefault();try{const path=safePath($("new-file-path").value);if(project.files.some(f=>f.path.toLowerCase()===path.toLowerCase()))throw new Error("A file with that path already exists.");if(project.files.length>=MAX_FILES)throw new Error("Project file limit reached.");project.files.push({path,kind:"text",content:""});$("file-dialog").close();activePath=path;openFile(path);scheduleSave();render()}catch(error){$("file-dialog-error").textContent=error.message}}
function renameFile(){const f=project?.files.find(x=>x.path===activePath);if(!f)return;const next=prompt("New relative file path",f.path);if(!next||next===f.path)return;try{const path=safePath(next);if(project.files.some(x=>x!==f&&x.path.toLowerCase()===path.toLowerCase()))throw new Error("That path already exists.");const old=f.path;f.path=path;openTabs=openTabs.map(x=>x===old?path:x);activePath=path;scheduleSave();render()}catch(e){toast(e.message)}}
function deleteFile(){if(!project||!activePath||!confirm("Delete "+activePath+" from this project?"))return;project.files=project.files.filter(f=>f.path!==activePath);openTabs=openTabs.filter(x=>x!==activePath);activePath=project.files[0]?.path||null;scheduleSave();render()}
function deleteProject(){if(!project||!confirm("Delete this local project? This cannot be undone."))return;removeSavedProject(project.id)}
function toBase64(buf){const u=new Uint8Array(buf);let s="";for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode(...u.subarray(i,i+0x8000));return btoa(s)}
function isText(f){return /\.(?:html?|css|js|mjs|cjs|jsx|ts|tsx|json|md|txt|xml|ya?ml|svg|webmanifest|toml|ini|sh|py|sql)$/i.test(f.name)||/^text\//.test(f.type)||/javascript|json|xml/.test(f.type)}
async function importFiles(list){if(!project){createProject("blank");if(!project)return}const selected=Array.from(list||[]).filter(f=>!(f.webkitRelativePath||f.name).split("/").some(p=>p.startsWith(".")||["node_modules","dist","build"].includes(p.toLowerCase())));if(!selected.length)throw new Error("No eligible project files found.");if(project.files.length+selected.length>MAX_FILES)throw new Error("Import would exceed 2,000 files.");let incoming=[],total=project.files.reduce((n,f)=>n+fileBytes(f),0);for(const f of selected){const path=safePath(f.webkitRelativePath||f.name);if(f.size>MAX_FILE)throw new Error(path+" exceeds 64 MB.");total+=f.size;if(total>MAX_TOTAL)throw new Error("Import exceeds the 100 MB local workspace limit.");incoming.push(isText(f)?{path,kind:"text",content:await f.text()}:{path,kind:"asset",base64:toBase64(await f.arrayBuffer()),mime:f.type||"application/octet-stream"})}const seen=new Set(project.files.map(f=>f.path.toLowerCase()));for(const f of incoming){if(seen.has(f.path.toLowerCase()))throw new Error("Import contains a path already in the project: "+f.path);seen.add(f.path.toLowerCase())}project.files.push(...incoming);scheduleSave();render();toast("Imported "+incoming.length+" files. Hidden and generated folders were skipped.")}
function assetData(f){return "data:"+(f.mime||"application/octet-stream")+";base64,"+f.base64}
function renderPageSelect(){const select=$("page-select");if(!select)return;const pages=listHtmlPages(project?.files||[]);select.innerHTML=pages.map(path=>'<option value="'+esc(path)+'">'+esc(path)+'</option>').join("");select.disabled=!pages.length;if(pages.includes(currentPreviewPath))select.value=currentPreviewPath;else if(pages.length)select.value=pages[0]}
function previewAssetUrl(raw,fromPath,map,diagnostics){const resolved=resolveProjectReference(raw,fromPath),file=resolved&&map.get(resolved.path);if(file?.kind==="asset")return assetData(file);if(file?.kind==="text"&&/\.svg$/i.test(file.path))return "data:image/svg+xml;base64,"+btoa(unescape(encodeURIComponent(file.content)));if(resolved)diagnostics.push("Asset unavailable: "+raw);return null}
async function buildPreview(requestedRoute){
if(!project)return;const checkedProjectId=project.id;$("preview-status").textContent="Checking project code before preview…";await refreshCompilerDiagnostics();if(!project||project.id!==checkedProjectId)return;renderCodeIntelligence();const codeHealth=collectCodeDiagnostics();if(codeHealth.errors){$("preview-status").textContent="Preview blocked · fix "+codeHealth.errors+" error"+(codeHealth.errors===1?"":"s")+" before running · showing the last working preview";switchBottom("problems");return}selectedVisual=null;$("visual-selection").textContent="Select an element in the preview";$("apply-visual-style").disabled=true;updateVisualElementActions();
const map=new Map(project.files.map(f=>[f.path,f]));
const initial=map.get("index.html")||project.files.find(f=>/\.html?$/i.test(f.path));
if(!initial){$("preview-status").textContent="Add an index.html file to run the preview.";return}
if(!requestedRoute&&!map.has(currentPreviewPath))currentPreviewPath=initial.path;
const target=typeof requestedRoute==="string"&&requestedRoute?requestedRoute:currentPreviewPath||initial.path;
const page=resolvePageEntry(project.files,target,initial.path);
const entry=page.entry||initial,route=entry.path,search=page.search||"",hash=page.hash||"";
currentPreviewPath=route;
renderPageSelect();renderLayers();
const doc=new DOMParser().parseFromString(entry.content,"text/html"),diagnostics=[];
for(const link of [...doc.querySelectorAll('link[rel~="stylesheet"][href]')]){
const raw=link.getAttribute("href");
const resolvedStyle=resolveProjectReference(raw,entry.path),styleFile=resolvedStyle&&map.get(resolvedStyle.path);
if(styleFile?.kind==="text"&&/\.css$/i.test(styleFile.path)){
const style=doc.createElement("style");
style.textContent=styleFile.content.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi,(whole,quote,ref)=>{const url=previewAssetUrl(ref,styleFile.path,map,diagnostics);return url?'url("'+url+'")':whole});
link.replaceWith(style);
}else if(resolvedStyle&&!styleFile){diagnostics.push("Stylesheet unavailable: "+raw);link.remove()}
}
for(const node of [...doc.querySelectorAll("[src], [poster]")]){
if(node.tagName==="SCRIPT")continue;
for(const attr of ["src","poster"]){if(!node.hasAttribute(attr))continue;const raw=node.getAttribute(attr),url=previewAssetUrl(raw,entry.path,map,diagnostics);if(url)node.setAttribute(attr,url);else if(resolveProjectReference(raw,entry.path))node.removeAttribute(attr)}
if(node.hasAttribute("srcset")){const rewritten=node.getAttribute("srcset").split(",").map(item=>{const bits=item.trim().split(/\s+/),url=previewAssetUrl(bits[0],entry.path,map,diagnostics);return (url||bits[0])+(bits[1]?" "+bits[1]:"")}).join(", ");node.setAttribute("srcset",rewritten)}
}
for(const node of [...doc.querySelectorAll("[style]")]){const style=node.getAttribute("style");if(!style||!/url\(/i.test(style))continue;const rewritten=style.replace(/url\(\s*(["']?)([^)'"]+)\1\s*\)/gi,(whole,quote,raw)=>{const url=previewAssetUrl(raw,entry.path,map,diagnostics);return url?'url("'+url+'")':whole});node.setAttribute("style",rewritten)}
for(const script of [...doc.querySelectorAll("script[src]")]){
const raw=script.getAttribute("src"),resolvedScript=resolveProjectReference(raw,entry.path),file=resolvedScript&&map.get(resolvedScript.path);
if(file?.kind==="text"&&/\.(?:js|mjs)$/i.test(file.path)){script.removeAttribute("src");script.textContent=file.content}
else{diagnostics.push("Script blocked or missing: "+raw);script.remove()}
}
const base=doc.createElement("base");base.href="https://studio-preview.invalid/"+entry.path.split("/").map(encodeURIComponent).join("/");doc.head.prepend(base);
const csp=doc.createElement("meta");csp.httpEquiv="Content-Security-Policy";csp.content="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline' data:; script-src 'unsafe-inline' data: blob:; font-src data:; connect-src 'none'; form-action 'none';";doc.head.prepend(csp);
const monitor=doc.createElement("script");
monitor.textContent=visualMonitorScript;
doc.head.append(monitor);
$("preview-frame").srcdoc="<!doctype html>"+doc.documentElement.outerHTML;
$("preview-status").textContent=(page.missing?"Route not found; showing fallback · ":"Opening ")+route+search+hash+" · isolated preview"+(compilerReport.status==="ready"?" · compiler checked": " · basic checks only");
renderCodeIntelligence();if(diagnostics.length){const assetNotice=document.createElement("div");assetNotice.className="code-compiler-status";assetNotice.textContent=diagnostics.join("\n");$("bottom-problems").append(assetNotice);}
switchBottom("problems");
}function schedulePreview(){clearTimeout(previewTimer);previewTimer=setTimeout(buildPreview,550)}
function switchBottom(name){document.querySelectorAll(".bottom-tab").forEach(b=>b.classList.toggle("active",b.dataset.bottom===name));document.querySelectorAll(".bottom-content").forEach(el=>el.hidden=el.id!=="bottom-"+name)}
function logLine(kind,detail){consoleLines.push({kind,detail});if(consoleLines.length>100)consoleLines.shift();$("bottom-console").innerHTML=consoleLines.map(x=>'<div class="console-line '+(x.kind==="error"?"error":"")+'">['+esc(x.kind)+'] '+esc(x.detail)+'</div>').join("");switchBottom("console")}
function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&-(c&1))}return(c^0xffffffff)>>>0}
function zipProject(files){const enc=new TextEncoder(),locals=[],centrals=[];let offset=0,total=0;if(files.length>MAX_FILES)throw new Error("Too many files for ZIP export.");for(const f of files){const name=enc.encode(f.path),data=f.kind==="asset"?Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0)):enc.encode(f.content||"");total+=data.length;if(total>MAX_TOTAL)throw new Error("ZIP export exceeds the 100 MB limit.");const crc=crc32(data),local=new Uint8Array(30+name.length+data.length),lv=new DataView(local.buffer);lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);lv.setUint32(14,crc,true);lv.setUint32(18,data.length,true);lv.setUint32(22,data.length,true);lv.setUint16(26,name.length,true);local.set(name,30);local.set(data,30+name.length);locals.push(local);const central=new Uint8Array(46+name.length),cv=new DataView(central.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x0800,true);cv.setUint32(16,crc,true);cv.setUint32(20,data.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,offset,true);central.set(name,46);centrals.push(central);offset+=local.length}const centralSize=centrals.reduce((n,x)=>n+x.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);const out=new Uint8Array(offset+centralSize+22);let at=0;for(const x of locals){out.set(x,at);at+=x.length}for(const x of centrals){out.set(x,at);at+=x.length}out.set(end,at);return out}
function exportProject(){if(!project)return;const blob=new Blob([zipProject(project.files)],{type:"application/zip"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=(project.name||"website").toLowerCase().replace(/[^a-z0-9-]+/g,"-")+".zip";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);toast("Project ZIP exported.")}
function resolveVisualSourceTarget(doc,selection){
 if(!doc||!selection||!isSafeVisualSelector(selection.selector))return null;
 const normalized=value=>String(value||"").replace(/\s+/g," ").trim();
 const identity=selection.identity||{};
 const classTokens=String(identity.className||"").split(/\s+/).filter(Boolean);
 const attributeKeys=["alt","name","type","href"].filter(key=>typeof identity[key]==="string"&&identity[key]!=="");
 const matches=node=>{
  if(!node||node.tagName?.toLowerCase()!==selection.tag)return false;
  if(identity.id&&node.id!==identity.id)return false;
  if(classTokens.length&&!classTokens.every(token=>node.classList?.contains(token)))return false;
  if(attributeKeys.some(key=>(node.getAttribute(key)||"")!==identity[key]))return false;
  if(selection.text){
   const sourceText=normalized(node.textContent).slice(0,100);
   if(sourceText!==selection.text&&!sourceText.startsWith(selection.text)&&!selection.text.startsWith(sourceText))return false;
  }
  return true;
 };
 let target=null;try{target=doc.querySelector(selection.selector)}catch{}
 // The preview and source are parsed separately. Browser innerText can normalize
 // whitespace differently from source textContent, so text must not veto an
 // otherwise exact, safe structural selector match.
 if(target&&target.tagName?.toLowerCase()===selection.tag&&(!identity.id||target.id===identity.id))return target;
 const candidates=[...doc.querySelectorAll(selection.tag)].filter(matches);
 return candidates.length===1?candidates[0]:null;
}
function applyVisualStyle(){if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select an element in the preview first.");return}if((project.layerLocks||[]).includes(selectedVisual.selector)){toast("This layer is locked. Unlock it before editing.");return}const styles=normalizeVisualStyles({color:$("visual-color").value,backgroundColor:$("visual-background").value,fontSize:$("visual-font-size").value,padding:$("visual-padding").value,margin:$("visual-margin").value,borderRadius:$("visual-border-radius").value,textAlign:$("visual-text-align").value,fontWeight:$("visual-font-weight").value,useColor:$("use-visual-color").checked,useBackground:$("use-visual-background").checked,useFontSize:$("use-visual-font-size").checked,usePadding:$("use-visual-padding").checked,useMargin:$("use-visual-margin").checked,useBorderRadius:$("use-visual-border-radius").checked,useTextAlign:$("use-visual-text-align").checked,useFontWeight:$("use-visual-font-weight").checked});const clearBackground=!$("use-visual-background").checked;if(!Object.keys(styles).length&&!clearBackground){toast("Choose at least one valid style.");return}const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file){toast("The current preview page is not editable.");return}const doc=new DOMParser().parseFromString(file.content,"text/html");const target=resolveVisualSourceTarget(doc,selectedVisual);if(!target){toast("Could not safely match this selected element to the source. Refresh the preview and select it again.");return}pushEditorHistory(file.path,file.content);const declarations={...styles};if(clearBackground)declarations.backgroundColor="transparent";if(activeVisualBreakpoint==="desktop"){if(clearBackground){target.style.removeProperty("background");target.style.removeProperty("background-image");target.style.setProperty("background-color","transparent","important");}for(const [key,value] of Object.entries(styles))target.style[key]=value;}else applyResponsiveVisualStyles(doc,selectedVisual.selector,activeVisualBreakpoint,Object.fromEntries(Object.entries(declarations).map(([k,v])=>[k,v])));file.content="<!doctype html>\n"+doc.documentElement.outerHTML;if(activePath===file.path){const editor=$("code-editor"),start=editor.selectionStart,end=editor.selectionEnd;editor.value=file.content;editor.setSelectionRange(Math.min(start,file.content.length),Math.min(end,file.content.length));updateEditorPosition()}scheduleSave();schedulePreview();toast("Style saved to "+file.path)}
function applyVisualBackgroundV2(){
 if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select an element on the canvas first.");return}
 if((project.layerLocks||[]).includes(selectedVisual.selector)){toast("Unlock this layer before changing its background.");return}
 const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file){toast("The current preview page is not editable.");return}
 const doc=new DOMParser().parseFromString(file.content,"text/html"),el=resolveVisualSourceTarget(doc,selectedVisual);if(!el||el===doc.body){toast("Could not safely match the selected element to source.");return}
 const mode=$("visual-background-mode").value,first=$("visual-gradient-start").value,second=$("visual-gradient-end").value,angle=Math.max(0,Math.min(360,Number($("visual-gradient-angle").value)||135)),x=Number($("visual-background-x").value),y=Number($("visual-background-y").value),size=Math.max(10,Math.min(300,Number($("visual-background-size").value)||100)),overlay=$("visual-overlay-color").value,opacity=Math.max(0,Math.min(100,Number($("visual-overlay-opacity").value)||0))/100,image=$("visual-background-asset").value,video=$("visual-background-video-asset").value;
 pushEditorHistory(file.path,file.content);const originalInlineStyle=el.getAttribute("style");
 if(mode==="solid"){el.style.removeProperty("background-image");if($("use-visual-background").checked){el.style.backgroundColor=$("visual-background").value}else{el.style.removeProperty("background");el.style.removeProperty("background-image");el.style.setProperty("background-color","transparent","important")}}
 else if(mode==="gradient"){el.style.backgroundColor="transparent";el.style.backgroundImage="linear-gradient("+angle+"deg,"+first+","+second+")"}
 else if(mode==="image"&&image){const asset=project.files.find(f=>f.path===image&&f.kind==="asset");if(!asset||!/^image\/(png|jpeg|webp|gif|avif)$/.test(asset.mime||"")){toast("Choose a supported image asset.");return}
 const hex=overlay.slice(1),r=parseInt(hex.slice(0,2),16),g=parseInt(hex.slice(2,4),16),b=parseInt(hex.slice(4,6),16),url='url("'+relativeVisualAsset(image).replace(/["\\\n\r]/g,"")+'")';
 el.style.backgroundColor="transparent";el.style.backgroundImage=(opacity>0?"linear-gradient(rgba("+r+","+g+","+b+","+opacity+"),rgba("+r+","+g+","+b+","+opacity+")),":"")+url;el.style.backgroundPosition=x+"% "+y+"%";el.style.backgroundSize=size+"%";el.style.backgroundRepeat="no-repeat";
 }else if(mode==="image"&&video){applyVisualBackground();return}
 else if(mode==="image"){toast("Choose a project image or video first.");return}
 if(activeVisualBreakpoint!=="desktop"){const declarations={backgroundImage:el.style.backgroundImage||"none",backgroundColor:el.style.backgroundColor||"transparent",backgroundPosition:el.style.backgroundPosition||"50% 50%",backgroundSize:el.style.backgroundSize||"auto"};if(originalInlineStyle===null)el.removeAttribute("style");else el.setAttribute("style",originalInlineStyle);applyResponsiveVisualStyles(doc,selectedVisual.selector,activeVisualBreakpoint,declarations)}
 saveLayerDocument(doc);toast("Background saved for "+activeVisualBreakpoint+".");
}
function applyVisualBackgroundColorOnly(){if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select an element in the preview first.");return}if((project.layerLocks||[]).includes(selectedVisual.selector)){toast("This layer is locked. Unlock it before editing.");return}const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file){toast("The current preview page is not editable.");return}const doc=new DOMParser().parseFromString(file.content,"text/html"),target=resolveVisualSourceTarget(doc,selectedVisual);if(!target){toast("Could not safely match this selected element to the source. Refresh the preview and select it again.");return}const backgroundInput=$("visual-background"),backgroundEnabled=$("use-visual-background").checked;pushEditorHistory(file.path,file.content);if(backgroundEnabled){target.style.removeProperty("background");target.style.removeProperty("background-image");target.style.backgroundColor=backgroundInput.value;$("use-visual-background").checked=true}else{target.style.removeProperty("background");target.style.removeProperty("background-image");target.style.setProperty("background-color","transparent","important")}lastVisualBackgroundValue=backgroundInput.value;file.content="<!doctype html>\n"+doc.documentElement.outerHTML;if(activePath===file.path){const editor=$("code-editor"),start=editor.selectionStart,end=editor.selectionEnd;editor.value=file.content;editor.setSelectionRange(Math.min(start,file.content.length),Math.min(end,file.content.length));updateEditorPosition()}scheduleSave();schedulePreview();toast("Background saved to "+file.path)}
function colorToHex(value){const match=String(value||"").match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);if(!match)return /^#[0-9a-f]{6}$/i.test(value)?value:"#e9eef5";return "#"+match.slice(1,4).map(n=>Number(n).toString(16).padStart(2,"0")).join("")}

function visualAssetOptions(){const select=$("visual-image-asset"),background=$("visual-background-asset"),video=$("visual-background-video-asset");if(!select||!background||!video)return;const current=select.value,bgCurrent=background.value,videoCurrent=video.value,assets=project.files.filter(f=>f.kind==="asset"||(f.kind==="text"&&/\.svg$/i.test(f.path))),images=assets.filter(f=>/^image\//.test(f.mime||"")||/\.svg$/i.test(f.path)),videos=assets.filter(f=>/^video\//.test(f.mime||""));const options=items=>items.map(f=>'<option value="'+esc(f.path)+'">'+esc(f.path)+'</option>').join("");select.innerHTML='<option value="">Choose image asset…</option>'+options(images);background.innerHTML='<option value="">Choose image asset…</option>'+options(images);video.innerHTML='<option value="">Choose video asset…</option>'+options(videos);if([...select.options].some(o=>o.value===current))select.value=current;if([...background.options].some(o=>o.value===bgCurrent))background.value=bgCurrent;if([...video.options].some(o=>o.value===videoCurrent))video.value=videoCurrent}
function relativeVisualAsset(path){const from=currentPreviewPath.split("/").slice(0,-1),to=path.split("/");while(from.length&&to.length&&from[0]===to[0]){from.shift();to.shift()}return [...from.map(()=>".."),...to].join("/")||"./"+path}
function applyVisualBackground(){
 if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select an element on the canvas first.");return}
 if((project.layerLocks||[]).includes(selectedVisual.selector)){toast("Unlock this layer before changing its background.");return}
 const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text"),doc=file&&new DOMParser().parseFromString(file.content,"text/html"),el=resolveVisualSourceTarget(doc,selectedVisual);
 if(!el||el===doc.body){toast("Could not safely match the selected element to the source. Refresh and select it again.");return}
 const image=$("visual-background-asset").value,video=$("visual-background-video-asset").value,x=50,y=50,scale=100;
 if(image){const asset=project.files.find(f=>f.path===image&&f.kind==="asset");if(!asset||!/^image\/(png|jpeg|webp|gif|avif)$/.test(asset.mime||"")){toast("Choose a supported image asset.");return}if(el.matches("img")){el.setAttribute("src",relativeVisualAsset(image));el.style.objectFit="cover";el.style.objectPosition=x+"% "+y+"%";el.style.transform=scale===100?"":"scale("+scale/100+")";el.style.transformOrigin=x+"% "+y+"%";el.dataset.studioMediaX=String(x);el.dataset.studioMediaY=String(y);el.dataset.studioMediaScale=String(scale)}else{el.style.backgroundImage='url("'+relativeVisualAsset(image).replace(/["\\\n\r]/g,"")+'")';el.style.backgroundSize=scale+"%";el.style.backgroundPosition=x+"% "+y+"%";el.style.backgroundRepeat="no-repeat";el.dataset.studioMediaX=String(x);el.dataset.studioMediaY=String(y);el.dataset.studioMediaScale=String(scale)}}
 if(video){const asset=project.files.find(f=>f.path===video&&f.kind==="asset");if(!asset||!/^video\/(mp4|webm|ogg)$/.test(asset.mime||"")){toast("Choose a supported video asset.");return}
  if(el.matches("video")){el.setAttribute("src",relativeVisualAsset(video));el.setAttribute("autoplay","");el.setAttribute("loop","");el.setAttribute("muted","");el.setAttribute("playsinline","");el.autoplay=true;el.loop=true;el.muted=true;el.playsInline=true;el.style.objectFit="cover";el.style.objectPosition=x+"% "+y+"%";el.style.transform=scale===100?"":"scale("+scale/100+")";el.style.transformOrigin=x+"% "+y+"%";el.style.width=el.style.width||"100%";el.style.height=el.style.height||"100%";el.dataset.studioMediaX=String(x);el.dataset.studioMediaY=String(y);el.dataset.studioMediaScale=String(scale)}
  else{if(el.matches("img,input,br,hr,source,audio")){toast("Select a parent container to use a video background.");return}el.querySelectorAll(":scope > video[data-studio-background-video]").forEach(node=>node.remove());const layer=doc.createElement("video");layer.setAttribute("data-studio-background-video","");layer.setAttribute("aria-hidden","true");layer.setAttribute("tabindex","-1");layer.setAttribute("src",relativeVisualAsset(video));layer.autoplay=true;layer.loop=true;layer.muted=true;layer.playsInline=true;layer.style.cssText="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:"+x+"% "+y+"%;transform:"+(scale===100?"":"scale("+(scale/100)+")")+";transform-origin:"+x+"% "+y+"%;z-index:0;pointer-events:none;";layer.dataset.studioMediaX=String(x);layer.dataset.studioMediaY=String(y);layer.dataset.studioMediaScale=String(scale);layer.setAttribute("autoplay","");layer.setAttribute("muted","");layer.setAttribute("loop","");layer.setAttribute("playsinline","");layer.addEventListener("canplay",()=>{layer.play().catch(()=>{})},{once:true});if(getComputedStyle(el).position==="static"||!el.style.position)el.style.position="relative";el.style.isolation="isolate";el.style.overflow="hidden";for(const child of [...el.children]){if(child===layer)continue;const position=getComputedStyle(child).position;if(position==="static"||!child.style.position)child.style.position="relative";if(!child.style.zIndex)child.style.zIndex="1"}el.prepend(layer)}
 }
 if(!image&&!video){toast("Choose an image or video asset first.");return}saveLayerDocument(doc);selectedVisual={...selectedVisual,tag:el.tagName.toLowerCase()};visualAssetOptions();renderLayers();toast("Background media added to project and saved to source.");
}
async function importVisualBackground(file,kind){
 if(!file)return;if(!project){toast("Create or open a project first.");return}const ext=(file.name.match(/\.([a-z0-9]{1,8})$/i)||[])[1]?.toLowerCase()||"",detectedMime=file.type||({mp4:"video/mp4",m4v:"video/mp4",webm:"video/webm",ogv:"video/ogg",ogg:"video/ogg",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",gif:"image/gif",avif:"image/avif"}[ext]||"");const allowed=kind==="image"?/^image\/(png|jpeg|webp|gif|avif)$/:/^video\/(mp4|webm|ogg)$/;if(!allowed.test(detectedMime)){toast("Choose a supported "+kind+" file (MP4, WebM or OGG for video).");return}if(file.size>MAX_FILE){toast("Background media must be 64 MB or smaller.");return}const total=project.files.reduce((n,f)=>n+fileBytes(f),0);if(total+file.size>MAX_TOTAL){toast("Project would exceed the 100 MB asset limit.");return}if(project.files.length>=MAX_FILES){toast("Project file limit reached.");return}
 const extension=(file.name.match(/\.[a-z0-9]{1,8}$/i)||[""])[0].toLowerCase()||({"image/png":".png","image/jpeg":".jpg","image/webp":".webp","image/gif":".gif","image/avif":".avif","video/mp4":".mp4","video/webm":".webm","video/ogg":".ogv"}[file.type]||"");const base=(file.name.replace(/\.[^.]+$/,"").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60)||"background");let path="assets/backgrounds/"+base+extension,n=2;while(project.files.some(f=>f.path.toLowerCase()===path.toLowerCase()))path="assets/backgrounds/"+base+"-"+n+++extension;
 checkpointProjectHistory();project.files.push({path,kind:"asset",base64:toBase64(await file.arrayBuffer()),mime:detectedMime});visualAssetOptions();if(kind==="image"){$("visual-background-asset").value=path;$("visual-background-video-asset").value=""}else{$("visual-background-video-asset").value=path;$("visual-background-asset").value=""}applyVisualBackground();scheduleSave();renderTree();$("project-size").textContent=bytes(project.files.reduce((sum,f)=>sum+fileBytes(f),0));
}
function applyResponsiveVisualStyles(doc,selector,breakpoint,declarations){
 const style=doc.querySelector("style[data-studio-responsive-overrides]")||doc.createElement("style");
 style.setAttribute("data-studio-responsive-overrides","");if(!style.parentNode)doc.head.append(style);
 let state={};try{state=JSON.parse(style.dataset.overrides||"{}")}catch{}
 const key=selector+"::"+breakpoint;state[key]={...(state[key]||{}),...declarations};style.dataset.overrides=JSON.stringify(state);
 const rules=[];for(const [entry,values] of Object.entries(state)){const split=entry.lastIndexOf("::"),sel=entry.slice(0,split),bp=entry.slice(split+2);if(!sel||!["tablet","mobile"].includes(bp))continue;
 const body=Object.entries(values).filter(([,v])=>typeof v==="string"&&v.length<260).map(([k,v])=>k.replace(/[A-Z]/g,m=>"-"+m.toLowerCase())+":"+v).join(";");
 if(body)rules.push((bp==="tablet"?"@media (min-width:681px) and (max-width:1024px)":"@media (max-width:680px)")+"{"+sel+"{"+body+"}}")}
 style.textContent=rules.join("\n");
}
function setVisualBreakpoint(value){activeVisualBreakpoint=value==="768px"?"tablet":value==="390px"?"mobile":"desktop";const status=$("visual-breakpoint-status");if(status)status.textContent="Editing "+activeVisualBreakpoint+" styles · changes are saved independently from other breakpoints.";$("preview-frame").dataset.breakpoint=activeVisualBreakpoint;if(selectedVisual)setTimeout(()=>$("preview-frame").contentWindow?.postMessage({source:"BP_STUDIO_PARENT",kind:"select-layer",selector:selectedVisual.selector},"*"),80);}
function applyVisualLayout(){if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select an element on the canvas first.");return}if((project.layerLocks||[]).includes(selectedVisual.selector)){toast("Unlock this layer before editing.");return}const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text"),doc=file&&new DOMParser().parseFromString(file.content,"text/html");const el=resolveVisualSourceTarget(doc,selectedVisual);if(!el||el===doc.body){toast("Could not safely match this selected element to the source. Refresh the preview and select it again.");return}const validLength=v=>/^(auto|0|(?:\d{1,4}(?:\.\d{1,2})?)(?:px|%|vw|vh|rem|em))$/.test(String(v||"").trim()),declarations={};for(const key of ["width","height"]){const v=$("visual-"+key).value.trim();if(v&&validLength(v))declarations[key]=v}const display=$("visual-display").value,gap=$("visual-gap").value,align=$("visual-align").value,justify=$("visual-justify").value,bw=$("visual-border-width").value,bs=$("visual-border-style").value,bc=$("visual-border-color").value,fit=$("visual-object-fit").value;if(display)declarations.display=display;if(gap!==""&&Number(gap)>=0&&Number(gap)<=500)declarations.gap=Number(gap)+"px";if(align)declarations.alignItems=align;if(justify)declarations.justifyContent=justify;if(bw!==""&&Number(bw)>=0&&Number(bw)<=40){declarations.borderWidth=Number(bw)+"px";if(Number(bw)>0&&!bs)declarations.borderStyle="solid"}if(bs)declarations.borderStyle=bs;if((bs||bw!=="")&&bc)declarations.borderColor=bc;if(fit&&el.matches("img,video"))declarations.objectFit=fit;if(activeVisualBreakpoint==="desktop"){for(const [key,value] of Object.entries(declarations))el.style[key]=value}else applyResponsiveVisualStyles(doc,selectedVisual.selector,activeVisualBreakpoint,declarations);pushEditorHistory(file.path,file.content);const asset=$("visual-image-asset").value;const relativeAsset=path=>{const from=currentPreviewPath.split("/").slice(0,-1),to=path.split("/");while(from.length&&to.length&&from[0]===to[0]){from.shift();to.shift()}return [...from.map(()=>".."),...to].join("/")||"./"+path};if(asset&&el.matches("img"))el.setAttribute("src",relativeAsset(asset));const bgAsset=$("visual-background-asset").value;if(bgAsset){const backgroundValue="url("+JSON.stringify(relativeAsset(bgAsset))+")";if(activeVisualBreakpoint==="desktop")el.style.backgroundImage=backgroundValue;else applyResponsiveVisualStyles(doc,selectedVisual.selector,activeVisualBreakpoint,{backgroundImage:backgroundValue})}saveLayerDocument(doc);selectedVisual={...selectedVisual,tag:el.tagName.toLowerCase()};renderLayers();toast("Layout and border settings saved.");}
function visualProjectPathFromReference(htmlPath,reference){
 const raw=String(reference||"").split(/[?#]/,1)[0];if(!raw||/^(?:[a-z]+:|\/\/|data:|javascript:)/i.test(raw))return null;
 const parts=raw.startsWith("/")?[]:htmlPath.split("/").slice(0,-1);
 for(const part of raw.replace(/^\//,"").split("/")){if(!part||part===".")continue;if(part===".."){if(!parts.length)return null;parts.pop()}else parts.push(part)}
 try{return safePath(parts.join("/"))}catch{return null}
}
function visualBehaviorScriptTarget(doc,htmlFile){
 for(const script of [...doc.querySelectorAll("script[src]")]){if((script.getAttribute("type")||"").toLowerCase()==="importmap")continue;const path=visualProjectPathFromReference(htmlFile.path,script.getAttribute("src"));const file=path&&project.files.find(item=>item.path===path&&item.kind==="text"&&/\.(?:m?js)$/i.test(item.path));if(file)return {file,script}}
 const folder=htmlFile.path.includes("/")?htmlFile.path.split("/").slice(0,-1).join("/")+"/":"";let path=folder+"app.js",suffix=1;
 while(project.files.some(item=>item.path.toLowerCase()===path.toLowerCase()&&item.kind!=="text"))path=folder+"app-visual-"+(suffix++)+".js";
 let file=project.files.find(item=>item.path.toLowerCase()===path.toLowerCase());if(!file){if(project.files.length>=MAX_FILES)throw new Error("Project file limit reached; create a JavaScript file first.");file={path,kind:"text",content:""};project.files.push(file)}
 const script=doc.createElement("script");script.setAttribute("src",relativeVisualAsset(path));script.defer=true;doc.head.append(script);return {file,script};
}
function createVisualActionSource(id,name,eventName,body){
 const selector='[data-astra-visual-action="'+id+'"]';
 return "\n\n/* ASTRA VISUAL ACTION START "+id+" */\nfunction "+name+"(event, element) {\n"+body.split("\n").map(line=>"  "+line).join("\n")+"\n}\ndocument.addEventListener("+JSON.stringify(eventName)+", function(event) {\n  const origin = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;\n  const element = origin?.closest("+JSON.stringify(selector)+");\n  if (!element) return;\n  try { "+name+"(event, element); }\n  catch (error) { console.error('ASTRALORE visual action failed: '+"+JSON.stringify(name)+", error); }\n});\n/* ASTRA VISUAL ACTION END "+id+" */\n";
}
function uniqueVisualActionName(value,source){const base=String(value||"handleNewElement").replace(/[^A-Za-z0-9_$]/g,"").replace(/^[^A-Za-z_$]+/,"").slice(0,48)||"handleNewElement";let name=base,index=2;while(new RegExp("\\bfunction\\s+"+name.replace(/[$]/g,"\\$")+"\\s*\\(").test(source))name=base+index++;return name}
function insertVisualElement(kind){
 if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select a container or element on the canvas first.");return}
 if((project.layerLocks||[]).includes(selectedVisual.selector)){toast("Unlock this layer before inserting.");return}
 const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");
 if(!file){toast("Could not find the source file for the current preview page.");return}
 const doc=new DOMParser().parseFromString(file.content,"text/html");
 let target=resolveVisualSourceTarget(doc,selectedVisual);
 if(!target||target===doc.body){toast("Could not match the selected preview element to the page source. Refresh the preview and select it again.");return}
 if(["SCRIPT","STYLE","TEMPLATE","IMG","INPUT","BR","HR"].includes(target.tagName))target=target.parentElement;
 if(!target||target===doc.body){toast("Choose an element inside a page container before inserting.");return}
 let node;
 if(kind==="section"){node=doc.createElement("section");node.innerHTML="<h2>New section</h2><p>Add your content here.</p>"}
 else if(kind==="heading"){node=doc.createElement("h2");node.textContent="New heading"}
 else if(kind==="paragraph"){node=doc.createElement("p");node.textContent="Add your text here."}
 else if(kind==="button"){node=doc.createElement("button");node.type="button";node.textContent="New button"}
 else if(kind==="image"){node=doc.createElement("img");node.alt="New image";node.style.maxWidth="100%";node.style.height="auto"}
 else return;
 if(["SECTION","MAIN","ARTICLE","DIV","HEADER","FOOTER","NAV","BODY"].includes(target.tagName))target.append(node);else target.after(node);
 let behaviorPath=null;
 if($("visual-add-behavior").checked){
  const eventName=$("visual-behavior-event").value,allowed=["click","submit","change","input"];
  if(!allowed.includes(eventName)){toast("Choose a supported event.");return}
  const body=$("visual-behavior-code").value.trim();
  if(!body){toast("Write the function code or turn off JavaScript behaviour.");return}
  const actionId="astra-action-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,7);
  const scriptTarget=visualBehaviorScriptTarget(doc,file),name=uniqueVisualActionName($("visual-behavior-name").value,scriptTarget.file.content);
  node.setAttribute("data-astra-visual-action",actionId);node.setAttribute("data-astra-visual-event",eventName);
  pushEditorHistory(scriptTarget.file.path,scriptTarget.file.content);
  scriptTarget.file.content+=createVisualActionSource(actionId,name,eventName,body);
  behaviorPath=scriptTarget.file.path;$("visual-behavior-name").value=name;
 }
 pushEditorHistory(file.path,file.content);
 file.content="<!doctype html>\n"+doc.documentElement.outerHTML;
 openFile(file.path);
 if(behaviorPath)$("visual-behavior-file").textContent=behaviorPath;
 scheduleSave();schedulePreview();renderTree();renderTabs();
 selectedVisual={selector:layerSelector(node),tag:node.tagName.toLowerCase(),text:(node.textContent||"").slice(0,100)};
 updateVisualElementActions();visualAssetOptions();renderLayers();
 $("apply-visual-layout").disabled=false;$("visual-selection").textContent="<"+selectedVisual.tag+"> · Added";
 toast(behaviorPath?"Element and function saved to "+behaviorPath:kind+" element added to source.");
}

function findSelectedVisualAction(){
 if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector))throw new Error("Select an element in the preview first.");
 const htmlFile=project.files.find(item=>item.path===currentPreviewPath&&item.kind==="text");
 if(!htmlFile)throw new Error("The selected page source could not be found.");
 const doc=new DOMParser().parseFromString(htmlFile.content,"text/html");
 let node=null;try{node=doc.querySelector(selectedVisual.selector)}catch{}
 if(!node)throw new Error("The selected element no longer exists in the page source.");
 const actionId=node.getAttribute("data-astra-visual-action");
 if(!actionId)throw new Error("This element has no saved JavaScript behaviour. Add one using Add Element first.");
 const startMarker="/* ASTRA VISUAL ACTION START "+actionId+" */";
 const endMarker="/* ASTRA VISUAL ACTION END "+actionId+" */";
 const jsFile=project.files.find(item=>item.kind==="text"&&/\.(?:m?js)$/i.test(item.path)&&item.content.includes(startMarker)&&item.content.includes(endMarker));
 if(!jsFile)throw new Error("The saved function block could not be found in a project JavaScript file.");
 const start=jsFile.content.indexOf(startMarker),end=jsFile.content.indexOf(endMarker,start);
 const block=jsFile.content.slice(start+startMarker.length,end);
 const nameMatch=block.match(/\nfunction\s+([A-Za-z_$][\w$]*)\s*\(event,\s*element\)\s*\{/);
 if(!nameMatch)throw new Error("The saved function has an unsupported format and cannot be edited safely.");
 const bodyStart=block.indexOf("{",nameMatch.index+nameMatch[0].length-1)+1;
 const bodyEnd=block.lastIndexOf("\n}\ndocument.addEventListener(");
 if(bodyEnd<bodyStart)throw new Error("Could not isolate the saved function body safely.");
 return {actionId,node,jsFile,name:nameMatch[1],eventName:node.getAttribute("data-astra-visual-event")||"click",body:block.slice(bodyStart,bodyEnd).replace(/^\n/,"").replace(/\n$/,"")};
}
function loadSelectedVisualBehavior(silent=false){
 try{
  const saved=findSelectedVisualAction();
  $("visual-edit-behavior-event").value=saved.eventName;
  $("visual-edit-behavior-name").value=saved.name;
  $("visual-edit-behavior-code").value=saved.body;
  $("visual-edit-behavior-status").textContent="Loaded "+saved.name+" from "+saved.jsFile.path+".";
  $("save-visual-behavior").disabled=false;
 }catch(error){$("visual-edit-behavior-status").textContent=error.message;if(!silent)toast(error.message);$("save-visual-behavior").disabled=true}
}
function saveSelectedVisualBehavior(){
 try{
  const saved=findSelectedVisualAction(),name=$("visual-edit-behavior-name").value.trim(),body=$("visual-edit-behavior-code").value.trim(),eventName=$("visual-edit-behavior-event").value;
  if(!/^[A-Za-z_$][\w$]{0,47}$/.test(name))throw new Error("Use a valid JavaScript function name (letters, numbers, _ or $).");
  if(!body)throw new Error("Function code cannot be empty.");
  if(!["click","submit","change","input"].includes(eventName))throw new Error("Choose a supported event.");
  if(name!==saved.name&&new RegExp("\bfunction\s+"+name.replace(/[$]/g,"\\$")+"\s*\(").test(saved.jsFile.content))throw new Error("That function name is already used in this JavaScript file.");
  const startMarker="/* ASTRA VISUAL ACTION START "+saved.actionId+" */",endMarker="/* ASTRA VISUAL ACTION END "+saved.actionId+" */";
  const start=saved.jsFile.content.indexOf(startMarker),end=saved.jsFile.content.indexOf(endMarker,start)+endMarker.length;
  if(start<0||end<endMarker.length)throw new Error("The saved function block changed. Load it again before updating.");
  pushEditorHistory(saved.jsFile.path,saved.jsFile.content);
  saved.jsFile.content=saved.jsFile.content.slice(0,start)+createVisualActionSource(saved.actionId,name,eventName,body)+saved.jsFile.content.slice(end);
  const htmlFile=project.files.find(item=>item.path===currentPreviewPath&&item.kind==="text");
  if(htmlFile){const doc=new DOMParser().parseFromString(htmlFile.content,"text/html");let node=null;try{node=doc.querySelector(selectedVisual.selector)}catch{}if(node){node.setAttribute("data-astra-visual-event",eventName);pushEditorHistory(htmlFile.path,htmlFile.content);htmlFile.content="<!doctype html>\n"+doc.documentElement.outerHTML}}
  if(activePath===saved.jsFile.path||activePath===htmlFile?.path){const active=project.files.find(item=>item.path===activePath);if(active){const editor=$("code-editor");editor.value=active.content;updateEditorPosition();syncCodeSurface()}}
  $("visual-behavior-file").textContent=saved.jsFile.path;
  $("visual-edit-behavior-status").textContent="Updated "+name+" in "+saved.jsFile.path+".";
  scheduleSave();schedulePreview();renderTree();renderTabs();toast("Saved function updated in "+saved.jsFile.path+".");
 }catch(error){$("visual-edit-behavior-status").textContent=error.message;toast("Could not update function: "+error.message)}
}
function updateVisualElementActions(){
 const valid=!!project&&!!selectedVisual&&isSafeVisualSelector(selectedVisual.selector);
 const save=$("save-visual-element"),remove=$("delete-visual-element");
 if(save)save.disabled=!valid;
 if(remove)remove.disabled=!valid||(project.layerLocks||[]).includes(selectedVisual.selector);
}
async function saveSelectedVisualElement(){
 if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select an element on the canvas first.");return}
 clearTimeout(saveTimer);
 try{await persist();toast("Selected element and project saved on this device.");}
 catch(error){setStatus("Save failed: "+error.message,true);toast("Could not save this element: "+error.message)}
}
function deleteSelectedVisualElement(){
 if(!project||!selectedVisual||!isSafeVisualSelector(selectedVisual.selector)){toast("Select an element on the canvas first.");return}
 if((project.layerLocks||[]).includes(selectedVisual.selector)){toast("Unlock this element before deleting it.");return}
 const file=project.files.find(item=>item.path===currentPreviewPath&&item.kind==="text");if(!file)return;
 const doc=new DOMParser().parseFromString(file.content,"text/html");let node=null;try{node=doc.querySelector(selectedVisual.selector)}catch{}
 if(!node||node===doc.body){toast("This element cannot be deleted.");return}
 if(!confirm("Delete the selected "+node.tagName.toLowerCase()+" element from this page?"))return;
 const actionId=node.getAttribute("data-astra-visual-action");node.remove();
 if(actionId){
  const jsFile=project.files.find(item=>item.kind==="text"&&/\.(?:m?js)$/i.test(item.path)&&item.content.includes("ASTRA VISUAL ACTION START "+actionId));
  if(jsFile){const startMarker="/* ASTRA VISUAL ACTION START "+actionId+" */",endMarker="/* ASTRA VISUAL ACTION END "+actionId+" */",start=jsFile.content.indexOf(startMarker),end=jsFile.content.indexOf(endMarker,start);
   if(start>=0&&end>=0){pushEditorHistory(jsFile.path,jsFile.content);let after=end+endMarker.length;if(jsFile.content[after]==="\n")after++;jsFile.content=jsFile.content.slice(0,start)+jsFile.content.slice(after);
    if(activePath===jsFile.path){const editor=$("code-editor");editor.value=jsFile.content;updateEditorPosition();syncCodeSurface()}}
  }
 }
 saveLayerDocument(doc);selectedVisual=null;$("visual-selection").textContent="Select an element in the preview";updateVisualElementActions();renderLayers();toast("Element deleted from the page.");
}

function applyDirectVisualPatch(detail){if(!project||!detail||!isSafeVisualSelector(detail.selector))return;const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file)return;const doc=new DOMParser().parseFromString(file.content,"text/html");let target=null;try{target=doc.querySelector(detail.selector)}catch{}if(!target||target===doc.body||(project.layerLocks||[]).includes(detail.selector)){toast("This element cannot be edited in the current state.");return}const styles=detail.styles||{};for(const key of ["transform","translate","width","height"]){const value=styles[key];if(typeof value!=="string"||value.length>240)continue;if(key==="transform"&&CSS.supports("transform",value))target.style.transform=value;if(key==="translate"&&CSS.supports("translate",value))target.style.translate=value;if((key==="width"||key==="height")&&/^(?:\d{1,5}(?:\.\d{1,2})?)px$/.test(value)&&Number.parseFloat(value)<=10000)target.style[key]=value}saveLayerDocument(doc);selectedVisual={selector:detail.selector,tag:target.tagName.toLowerCase(),text:(target.textContent||"").trim().slice(0,100)};$("visual-selection").textContent="<"+selectedVisual.tag+"> · Updated";renderLayers();toast("Visual change written to source.");}
function applyDirectMediaPatch(detail){if(!project||!detail||!isSafeVisualSelector(detail.selector))return;const x=Math.max(0,Math.min(100,Number(detail.x))),y=Math.max(0,Math.min(100,Number(detail.y))),scale=Math.max(50,Math.min(200,Number(detail.scale)));if(![x,y,scale].every(Number.isFinite))return;const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file||(project.layerLocks||[]).includes(detail.selector))return;const doc=new DOMParser().parseFromString(file.content,"text/html");let target=null;try{target=doc.querySelector(detail.selector)}catch{}if(!target||target===doc.body)return;const media=target.matches("img,video")?target:target.querySelector(":scope > video[data-studio-background-video]");if(media){media.style.objectFit="cover";media.style.objectPosition=x+"% "+y+"%";media.style.transform=scale===100?"":"scale("+scale/100+")";media.style.transformOrigin=x+"% "+y+"%";media.dataset.studioMediaX=String(x);media.dataset.studioMediaY=String(y);media.dataset.studioMediaScale=String(scale)}else if(target.style.backgroundImage&&target.style.backgroundImage!=="none"){target.style.backgroundPosition=x+"% "+y+"%";target.style.backgroundSize=scale+"%";target.dataset.studioMediaX=String(x);target.dataset.studioMediaY=String(y);target.dataset.studioMediaScale=String(scale)}else return;saveLayerDocument(doc);selectedVisual={selector:detail.selector,tag:target.tagName.toLowerCase(),text:(target.textContent||"").trim().slice(0,100)};renderLayers();toast("Background media position saved.");}
function applyDirectStructurePatch(detail){if(!project||!detail||!isSafeVisualSelector(detail.selector)||!["delete","duplicate"].includes(detail.action))return;const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file)return;const doc=new DOMParser().parseFromString(file.content,"text/html");let target=null;try{target=doc.querySelector(detail.selector)}catch{}if(!target||target===doc.body||["SCRIPT","STYLE","TEMPLATE","META","LINK"].includes(target.tagName)||(project.layerLocks||[]).includes(detail.selector)){toast("This element cannot be changed.");return}if(detail.action==="delete"){target.remove();selectedVisual=null;toast("Element removed from the page.")}else{const clone=target.cloneNode(true);clone.removeAttribute("id");target.after(clone);selectedVisual={selector:layerSelector(clone),tag:clone.tagName.toLowerCase(),text:(clone.textContent||"").trim().slice(0,100)};toast("Element duplicated.")}saveLayerDocument(doc);renderLayers();}
function applyDirectTextPatch(detail){if(!project||!detail||!isSafeVisualSelector(detail.selector)||typeof detail.text!=="string"||detail.text.length>5000)return;const file=project.files.find(f=>f.path===currentPreviewPath&&f.kind==="text");if(!file)return;const doc=new DOMParser().parseFromString(file.content,"text/html");let target=null;try{target=doc.querySelector(detail.selector)}catch{}if(!target||target===doc.body||target.children.length||["SCRIPT","STYLE","TEMPLATE"].includes(target.tagName)||(project.layerLocks||[]).includes(detail.selector)){toast("Only unlocked plain-text elements can be edited inline.");return}target.textContent=detail.text;saveLayerDocument(doc);selectedVisual={selector:detail.selector,tag:target.tagName.toLowerCase(),text:detail.text.slice(0,100)};$("visual-selection").textContent="<"+selectedVisual.tag+"> · Text updated";renderLayers();toast("Text saved to project source.");}
function setVisualEditMode(enabled){visualEditMode=!!enabled;$("visual-edit-toggle").textContent=visualEditMode?"Exit visual editing":"Visual edit";$("visual-edit-toggle").classList.toggle("active",visualEditMode);$("visual-edit-toggle").setAttribute("aria-pressed",String(visualEditMode));$("preview-frame").contentWindow?.postMessage({source:"BP_STUDIO_PARENT",kind:"visual-mode",enabled:visualEditMode},"*");$("preview-status").textContent=visualEditMode?"Visual editing enabled · click, drag, resize or double-click text":"Preview running · isolated sandbox";}
function onMessage(e){if(e.source!==$("preview-frame").contentWindow||e.data?.source!=="BP_STUDIO_PREVIEW"||typeof e.data.kind!=="string")return;if(e.data.kind==="ready"){$("preview-status").textContent=visualEditMode?"Visual editing enabled · click, drag, resize or double-click text":"Preview running · isolated sandbox";$("preview-frame").contentWindow.postMessage({source:"BP_STUDIO_PARENT",kind:"visual-mode",enabled:visualEditMode},"*");logLine("info",e.data.detail)}else if(e.data.kind==="select"){const details=document.querySelector(".visual-context-panel");if(!e.data.detail){selectedVisual=null;if(details)details.open=false;configureVisualInspector(null);$("visual-context-menu").hidden=true;$("visual-context-menu").setAttribute("aria-expanded","false");$("visual-selection").textContent="Select an element in the preview";renderLayers();return}const detail=visualSelectionSummary(e.data.detail);if(!detail)return;const sameSelection=selectedVisual?.selector===detail.selector;selectedVisual=detail;if(!sameSelection){configureVisualInspector(detail);loadSelectedVisualBehavior(true);if(details)details.open=false;}$("visual-context-menu").hidden=true;$("visual-context-menu").setAttribute("aria-expanded","false");$("visual-selection").textContent="<"+detail.tag+">"+(detail.text?" · "+detail.text:"");visualAssetOptions();renderLayers();$("apply-visual-layout").disabled=false;$("visual-color").value=colorToHex(e.data.detail.color);$("visual-background").value=colorToHex(e.data.detail.backgroundColor);lastVisualBackgroundValue=$("visual-background").value;$("visual-font-size").value=parseFloat(e.data.detail.fontSize)||"";$("visual-padding").value=parseFloat(e.data.detail.padding)||"";$("visual-margin").value=parseFloat(e.data.detail.marginTop)||"";$("visual-border-radius").value=parseFloat(e.data.detail.borderRadius)||"";$("visual-text-align").value=["left","center","right","justify"].includes(e.data.detail.textAlign)?e.data.detail.textAlign:"left";$("visual-font-weight").value=["300","400","500","600","700","800","900"].includes(String(e.data.detail.fontWeight))?String(e.data.detail.fontWeight):"400";$("use-visual-margin").checked=false;$("use-visual-border-radius").checked=false;$("use-visual-text-align").checked=false;$("use-visual-font-weight").checked=false;$("use-visual-color").checked=true;$("use-visual-background").checked=!/^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)$/i.test(e.data.detail.backgroundColor||"");$("use-visual-font-size").checked=true;$("use-visual-padding").checked=true;$("apply-visual-style").disabled=(project?.layerLocks||[]).includes(detail.selector)}else if(e.data.kind==="context-menu"||e.data.kind==="selection-geometry"){const details=document.querySelector(".visual-context-panel"),rect=e.data.detail?.rect,frame=$("preview-frame").getBoundingClientRect();if(details&&rect){const width=360,gap=10,roomLeft=frame.left>=width+gap+12,roomRight=window.innerWidth-frame.right>=width+gap+12,left=roomLeft?frame.left-width-gap:roomRight?frame.right+gap:Math.max(12,Math.min(window.innerWidth-width-12,frame.left+rect.left)),panelHeight=Math.min(window.innerHeight*.72,720),top=Math.max(12,Math.min(window.innerHeight-panelHeight-12,frame.top+rect.top));details.style.position="fixed";details.style.left=left+"px";details.style.top=top+"px";details.style.right="auto";if(e.data.kind==="context-menu"){details.open=true;showVisualMenuRoot();}}}else if(e.data.kind==="visual-edit")applyDirectVisualPatch(e.data.detail);else if(e.data.kind==="visual-media-adjust")applyDirectMediaPatch(e.data.detail);else if(e.data.kind==="visual-text")applyDirectTextPatch(e.data.detail);else if(e.data.kind==="visual-structure")applyDirectStructurePatch(e.data.detail);else if(e.data.kind==="styled"){toast("Visual style applied to the project source.")}else if(e.data.kind==="navigate"&&typeof e.data.detail==="string"){buildPreview(e.data.detail)}else if(e.data.kind==="error"){$("preview-frame").srcdoc="";$("preview-status").textContent="Preview stopped · runtime error detected";logLine("error",e.data.detail);const mapped=analyzeRuntimeError(e.data.detail,project?.files.filter(file=>file.kind==="text")||[]);runtimeDiagnostic={id:"runtime:"+project?.id+":"+codeRevision,path:mapped.path||currentPreviewPath,line:mapped.line||1,column:mapped.column||1,offset:0,code:mapped.code,severity:"error",message:mapped.message,runtimeStack:mapped.stack,confidence:mapped.confidence,sourceMapped:mapped.mapped,explanation:mapped.explanation,projectId:project?.id||null,revision:codeRevision};renderCodeIntelligence();switchBottom("problems")}}
async function boot(){db=await openDB();const rows=await allProjects();project=rows.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))[0]||null;if(project){validateProject(project.files);render();renderCodeIntelligence();setStatus("Restored from this device")}else render();document.documentElement.dataset.studioReady="true"}

$("bottom-problems").addEventListener("click",event=>{
 const open=event.target.closest("[data-code-open]");
 if(open){event.preventDefault();openFile(open.dataset.codeOpen);const editor=$("code-editor"),line=Math.max(1,Number(open.dataset.codeLine)||1),offset=editor.value.split("\n").slice(0,line-1).join("\n").length+(line>1?1:0);editor.focus();editor.setSelectionRange(offset,offset);return}
 const atomicPreview=event.target.closest("[data-code-repair-atomic-preview]");
 if(atomicPreview){event.preventDefault();showAtomicRepairPreview();return}
 const atomicApply=event.target.closest("[data-code-repair-atomic-apply]");
 if(atomicApply){event.preventDefault();applyAtomicRepair();return}
 const preview=event.target.closest("[data-code-repair-preview]");
 if(preview){event.preventDefault();showCodeRepairPreview(preview.dataset.codeRepairPreview);return}
 const apply=event.target.closest("[data-code-repair-apply]");
 if(apply){event.preventDefault();applyCodeRepair(apply.dataset.codeRepairApply);return}
 if(event.target.closest("[data-code-repair-dismiss]")){event.preventDefault();event.target.closest(".code-repair-preview")?.remove()}
});
$("layers-refresh").addEventListener("click",renderLayers);$("open-project-library").addEventListener("click",()=>{$("project-library").showModal();renderProjectLibrary()});$("close-project-library").addEventListener("click",()=>$("project-library").close());$("library-new-project").addEventListener("click",()=>{$("project-library").close();createProject("blank")});$("project-library-list").addEventListener("click",e=>{const open=e.target.closest("[data-open-project]");if(open)openSavedProject(open.dataset.openProject);const remove=e.target.closest("[data-remove-project]");if(remove)removeSavedProject(remove.dataset.removeProject)});$("project-library").addEventListener("click",e=>{if(e.target===$("project-library"))$("project-library").close()});$("new-blank").addEventListener("click",()=>createProject("blank"));$("new-starter").addEventListener("click",()=>createProject("starter"));$("welcome-blank").addEventListener("click",()=>createProject("blank"));$("welcome-starter").addEventListener("click",()=>createProject("starter"));$("add-file").addEventListener("click",addFile);$("add-page").addEventListener("click",addPage);$("add-folder").addEventListener("click",addFolder);$("import-assets").addEventListener("click",()=>$("folder-import").click());$("folder-import").addEventListener("change",e=>importFiles(e.target.files).catch(err=>toast(err.message)).finally(()=>{e.target.value=""}));$("file-form").addEventListener("submit",commitNewFile);$("file-tree").addEventListener("click",e=>{const folder=e.target.closest("[data-folder]");if(folder){const path=decodeURIComponent(folder.dataset.folder);if(collapsedFolders.has(path))collapsedFolders.delete(path);else collapsedFolders.add(path);renderTree();return}const b=e.target.closest("[data-path]");if(b)openFile(decodeURIComponent(b.dataset.path))});$("open-tabs").addEventListener("click",e=>{const b=e.target.closest("[data-tab]");if(b)openFile(decodeURIComponent(b.dataset.tab))});$("file-search").addEventListener("input",renderTree);$("code-editor").addEventListener("input",()=>{const f=project?.files.find(x=>x.path===activePath);if(f?.kind==="text"){const nextValue=$("code-editor").value,h=historyFor(f.path);if(h.last!==nextValue){if(typeof h.last==="string"){h.undo.push(h.last);if(h.undo.length>100)h.undo.shift()}h.redo.length=0;h.last=nextValue}f.content=nextValue;codeRevision++;compilerReport={status:"pending",diagnostics:[],version:"",analyzedFiles:0,error:""};updateHistoryButtons();updateEditorPosition();syncCodeSurface();renderAutocomplete();renderCodeIntelligence();scheduleSave();scheduleCompilerDiagnostics();schedulePreview()}});$("code-editor").addEventListener("scroll",syncEditorScroll);$("code-editor").addEventListener("keyup",()=>{updateEditorPosition();syncCodeSurface();renderAutocomplete()});$("code-editor").addEventListener("click",()=>{updateEditorPosition();renderAutocomplete()});$("code-editor").addEventListener("keydown",handleEditorKeys);$("undo-edit").addEventListener("click",undoEditor);$("redo-edit").addEventListener("click",redoEditor);$("find-toggle").addEventListener("click",()=>openFind(false));$("format-document").addEventListener("click",formatActiveDocument);$("find-next").addEventListener("click",findNext);$("replace-one").addEventListener("click",replaceCurrent);$("replace-all").addEventListener("click",replaceEveryMatch);$("find-close").addEventListener("click",closeFind);$("apply-visual-style").addEventListener("click",applyVisualStyle);$("visual-background-mode").addEventListener("change",()=>{if($("visual-background-mode").value!=="image")applyVisualBackgroundV2()});$("apply-visual-background-only").addEventListener("click",applyVisualBackgroundV2);$("visual-background").addEventListener("input",()=>{$("use-visual-background").checked=true});$("visual-background").addEventListener("change",()=>{$("use-visual-background").checked=true});$("apply-visual-layout").addEventListener("click",applyVisualLayout);document.querySelector(".visual-inspector").addEventListener("click",e=>{const b=e.target.closest("[data-insert-element]");if(b)insertVisualElement(b.dataset.insertElement)});$("layers-list").addEventListener("click",e=>{const action=e.target.closest("[data-layer-action]");if(action){handleLayerAction(action.dataset.layerAction,action.dataset.layerSelector);return}const select=e.target.closest("[data-layer-select]");if(select){const selector=select.dataset.layerSelect;if(isSafeVisualSelector(selector))$("preview-frame").contentWindow.postMessage({source:"BP_STUDIO_PARENT",kind:"select-layer",selector},"*")}});$("layers-list").addEventListener("click",e=>{const toggle=e.target.closest("[data-layer-toggle]");if(!toggle||toggle.disabled)return;const selector=toggle.dataset.layerToggle;if(collapsedLayers.has(selector))collapsedLayers.delete(selector);else collapsedLayers.add(selector);renderLayers()});$("layers-list").addEventListener("dragstart",e=>{const row=e.target.closest("[data-layer-row]");if(!row||row.draggable===false){e.preventDefault();return}draggedLayer=row.dataset.layerRow;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",draggedLayer);row.classList.add("is-dragging")});$("layers-list").addEventListener("dragover",e=>{const row=e.target.closest("[data-layer-row]");if(!row||!draggedLayer||row.dataset.layerRow===draggedLayer)return;e.preventDefault();e.dataTransfer.dropEffect="move";$("layers-list").querySelectorAll(".layer-row.drop-before,.layer-row.drop-after,.layer-row.drop-inside").forEach(el=>el.classList.remove("drop-before","drop-after","drop-inside"));const rect=row.getBoundingClientRect(),ratio=(e.clientY-rect.top)/Math.max(rect.height,1),placement=ratio<.25?"before":ratio>.75?"after":"inside";row.classList.add("drop-"+placement)});$("layers-list").addEventListener("drop",e=>{const row=e.target.closest("[data-layer-row]");if(!row||!draggedLayer)return;e.preventDefault();const rect=row.getBoundingClientRect(),ratio=(e.clientY-rect.top)/Math.max(rect.height,1),placement=ratio<.25?"before":ratio>.75?"after":"inside";handleLayerDrop(draggedLayer,row.dataset.layerRow,placement);draggedLayer=null});$("layers-list").addEventListener("dragend",()=>{draggedLayer=null;$("layers-list").querySelectorAll(".layer-row").forEach(el=>el.classList.remove("is-dragging","drop-before","drop-after","drop-inside"))});$("layers-list").addEventListener("dblclick",e=>{const select=e.target.closest("[data-layer-select]");if(select)handleLayerAction("rename",select.dataset.layerSelect)});$("find-query").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();findNext()}if(e.key==="Escape")closeFind()});$("project-name").addEventListener("input",()=>{if(project){project.name=$("project-name").value.slice(0,80);scheduleSave()}});$("rename-file").addEventListener("click",renameFile);$("delete-file").addEventListener("click",deleteFile);$("delete-project").addEventListener("click",deleteProject);$("run-preview").addEventListener("click",()=>buildPreview(currentPreviewPath));$("page-select").addEventListener("change",e=>buildPreview(e.target.value));$("refresh-preview").addEventListener("click",buildPreview);$("export-project").addEventListener("click",()=>{try{exportProject()}catch(e){toast(e.message)}});$("viewport").addEventListener("change",e=>{$("preview-frame").style.maxWidth=e.target.value;$("preview-frame").style.margin="0 auto";setVisualBreakpoint(e.target.value)});setVisualBreakpoint($("viewport").value);document.querySelectorAll(".bottom-tab").forEach(b=>b.addEventListener("click",()=>switchBottom(b.dataset.bottom)));window.addEventListener("message",onMessage);$("save-visual-element").addEventListener("click",saveSelectedVisualElement);$("load-visual-behavior").addEventListener("click",loadSelectedVisualBehavior);$("save-visual-behavior").addEventListener("click",saveSelectedVisualBehavior);$("delete-visual-element").addEventListener("click",deleteSelectedVisualElement);$("visual-edit-toggle").addEventListener("click",()=>setVisualEditMode(!visualEditMode));function configureVisualInspector(detail){
 updateVisualElementActions();const tag=String(detail?.tag||"").toLowerCase(),isText=/^(a|button|p|span|strong|em|small|label|h[1-6]|li|blockquote|td|th|legend)$/.test(tag),isImage=/^(img|picture|video|audio|svg|canvas)$/.test(tag),isField=/^(input|textarea|select|option|form|fieldset)$/.test(tag),isContainer=/^(body|main|section|article|aside|header|footer|nav|div|ul|ol|li|form|fieldset)$/.test(tag),isControl=/^(a|button|input|textarea|select|label)$/.test(tag);
 const allow={text:isText||isField||isControl,background:true,spacing:true,layout:true,"border-image":true,add:true};
 const root=document.querySelector("#visual-menu-root");root?.querySelectorAll("[data-visual-menu-category]").forEach(b=>{b.hidden=!allow[b.dataset.visualMenuCategory]});
 const show=(id,on)=>{const el=$(id);if(el){const wrap=el.closest(".setting-card")||el.closest("label")||el;wrap.hidden=!on}};
 ["use-visual-color","visual-color","visual-font-size","use-visual-font-size","visual-text-align","use-visual-text-align","visual-font-weight","use-visual-font-weight"].forEach(id=>show(id,allow.text));
 ["use-visual-background","visual-background","visual-background-asset","visual-background-video-asset","choose-background-image","choose-background-video"].forEach(id=>show(id,true));
 ["use-visual-padding","visual-padding","use-visual-margin","visual-margin","use-visual-border-radius","visual-border-radius"].forEach(id=>show(id,true));
 ["visual-width","visual-height","visual-display","visual-gap","visual-align","visual-justify"].forEach(id=>show(id,true));
 ["visual-border-width","visual-border-style","visual-border-color"].forEach(id=>show(id,true));
 ["visual-object-fit"].forEach(id=>show(id,isImage));
 ["visual-image-asset"].forEach(id=>show(id,tag==="img"));
 const title=document.querySelector(".visual-menu-heading");if(title)title.textContent=tag?("EDIT "+tag.toUpperCase()):"EDIT SELECTED ELEMENT";
 const panels=document.querySelectorAll("[data-visual-menu-panel]");panels.forEach(panel=>{const category=panel.dataset.visualMenuPanel;panel.hidden=true;panel.dataset.available=String(!!allow[category])});
 showVisualMenuRoot();
}
function showVisualMenuRoot(){document.querySelectorAll("[data-visual-menu-panel]").forEach(panel=>panel.hidden=true);$("visual-menu-root").hidden=false}function showVisualMenuCategory(category){const panel=document.querySelector(`[data-visual-menu-panel="${category}"]`);if(!panel)return;const details=document.querySelector(".visual-context-panel");if(details)details.open=true;$("visual-menu-root").hidden=true;document.querySelectorAll("[data-visual-menu-panel]").forEach(item=>item.hidden=item!==panel);panel.hidden=false;panel.querySelector("input,select,button:not([data-visual-menu-back])")?.focus({preventScroll:true})}document.querySelector(".visual-context-panel").addEventListener("click",e=>{const option=e.target.closest("[data-visual-menu-category]");if(option){showVisualMenuCategory(option.dataset.visualMenuCategory);return}if(e.target.closest("[data-visual-menu-back]"))showVisualMenuRoot()});$("visual-context-menu").addEventListener("click",()=>{const details=document.querySelector(".visual-context-panel");if(!selectedVisual||!details)return;details.open=!details.open;$("visual-context-menu").setAttribute("aria-expanded",String(details.open));if(details.open)showVisualMenuRoot()});$("choose-background-image").addEventListener("click",()=>$("background-image-file").click());$("choose-background-video").addEventListener("click",()=>$("background-video-file").click());$("background-image-file").addEventListener("change",e=>importVisualBackground(e.target.files?.[0],"image").catch(error=>toast(error.message)).finally(()=>{e.target.value=""}));$("background-video-file").addEventListener("change",e=>importVisualBackground(e.target.files?.[0],"video").catch(error=>toast(error.message)).finally(()=>{e.target.value=""}));$("visual-background-asset").addEventListener("change",()=>{if($("visual-background-asset").value){$("visual-background-video-asset").value="";$("visual-background-mode").value="image";applyVisualBackgroundV2()}});$("visual-background-video-asset").addEventListener("change",()=>{if($("visual-background-video-asset").value){$("visual-background-asset").value="";$("visual-background-mode").value="image";applyVisualBackground()}});$("apply-visual-spacing").addEventListener("click",applyVisualStyle);$("apply-visual-layout-border").addEventListener("click",applyVisualLayout);document.addEventListener("keydown",e=>{if(e.key==="Escape"){const details=document.querySelector(".visual-context-panel");if(details?.open){details.open=false;showVisualMenuRoot();$("visual-context-menu").setAttribute("aria-expanded","false")}}});
function renderWebsiteCandidates(candidates,diversityReport=null){
 const host=$("describe-build-candidate-grid"),section=$("describe-build-candidates"),insight=$("describe-build-understanding");
 host.replaceChildren();
 const plan=candidates[0]?.spec.plan||{},spec=candidates[0]?.spec||{};
 insight.replaceChildren();
 const insightTitle=document.createElement("strong");insightTitle.textContent="What we understood from your brief";
 const tags=document.createElement("div");tags.className="describe-build-insight-tags";
 const values=[spec.label,spec.theme?spec.theme+" palette":"",plan.audience?"For "+plan.audience:"",plan.style?plan.style+" visual direction":"",plan.objective?plan.objective.replace("-"," "):"",...(plan.features||[]).map(feature=>feature.title)].filter(Boolean);
 values.forEach(value=>{const tag=document.createElement("span");tag.textContent=value;tags.append(tag)});
 insight.append(insightTitle,tags);
 if(diversityReport){const quality=document.createElement("span");quality.className="describe-build-diversity-summary";quality.textContent=diversityReport.evaluated+" layouts evaluated · "+diversityReport.selected+" distinct options selected";tags.append(quality)}
 candidates.forEach((candidate,index)=>{
  const card=document.createElement("article");card.className="generator-candidate";
  const head=document.createElement("div");head.className="generator-candidate-head";
  const title=document.createElement("strong");title.textContent="Option "+String(index+1).padStart(2,"0");
  const direction=document.createElement("span");const architectureLabels={editorial:"Editorial · type-led",asymmetric:"Asymmetric · offset",bento:"Bento · modular grid",sidebar:"Sidebar · split rail",immersive:"Immersive · full-bleed",magazine:"Magazine · layered",dashboard:"Dashboard · modular",stacked:"Stacked · framed",minimal:"Minimal · whitespace",split:"Split-screen · narrative",storefront:"Storefront · product grid"};direction.textContent=candidate.spec.label+" · "+(architectureLabels[candidate.spec.architecture]||candidate.spec.architecture||("layout "+(candidate.spec.variant+1)));
  head.append(title,direction);
  const frame=document.createElement("iframe");frame.className="generator-candidate-preview";frame.name="generator-candidate-"+index;frame.title="Preview of design option "+(index+1);frame.setAttribute("sandbox","allow-scripts");frame.loading="lazy";
  const previewStage=document.createElement("div");previewStage.className="generator-candidate-preview-stage";
  frame.style.width="1280px";frame.style.height="1000px";previewStage.append(frame);
  if(candidatePreviewObserver)candidatePreviewObserver.observe(previewStage);
  else{const fit=()=>{const scale=(previewStage.clientWidth||320)/1280;frame.style.transform="scale("+scale+")";previewStage.style.height=Math.min(235,1000*scale)+"px"};requestAnimationFrame(fit);window.addEventListener("resize",fit,{passive:true});}
  const html=candidate.files.find(file=>file.path==="index.html").content;
  const css=candidate.files.find(file=>file.path==="styles.css").content;
  const appJs=candidate.files.find(file=>file.path==="app.js")?.content||"";
  const safeAppJs=appJs.replace(/<\/script/gi,"<\\x3c/script");
  frame.srcdoc=html.replace('<link rel="stylesheet" href="styles.css">',"<style>"+css+"</style>").replace(/<script src="app\.js"><\/script>/i,"<script>"+safeAppJs+"</script>");
  const foot=document.createElement("div");foot.className="generator-candidate-foot";
  const note=document.createElement("p");const qualityScore=diversityReport?.qualityScores?.[index]?.score;note.textContent=candidate.spec.theme+" theme · "+candidate.spec.pages.length+" pages · "+(Number.isFinite(qualityScore)?qualityScore+"/100 quality · ":"")+"editable source";
  const choose=document.createElement("button");choose.type="button";choose.className="button primary";choose.textContent="Use this design";choose.dataset.generatorCandidate=String(index);
  foot.append(note,choose);card.append(head,previewStage,foot);host.append(card);
 });
 section.hidden=false;
 host.onclick=event=>{const button=event.target.closest("[data-generator-candidate]");if(button)selectGeneratedCandidate(Number(button.dataset.generatorCandidate));};
}
async function selectGeneratedCandidate(index){
 const generated=generatedWebsiteCandidates[index],error=$("describe-build-error");
 if(!generated)return;
 try{
  validateProject(generated.files);
  if(project){clearTimeout(saveTimer);await persist()}
  const previous=project;
  project={id:crypto.randomUUID(),name:generated.name,files:generated.files,folders:[],createdAt:Date.now(),updatedAt:Date.now()};
  activePath=null;openTabs=[];currentPreviewPath="index.html";selectedVisual=null;resetProjectHistory();
  try{await persist()}catch(storageError){project=previous;render();throw storageError}
  generatedWebsiteCandidates=[];$("describe-build-candidates").hidden=true;
  render();buildPreview("index.html");$("describe-build-dialog").close();
  toast(generated.summary);
 }catch(generationError){error.textContent=generationError.message||"Could not open this design. Your current project is unchanged."}
}
async function generateDescribedProject(){
 const prompt=$("describe-build-prompt").value.trim(),error=$("describe-build-error"),button=$("describe-build-generate");
 error.textContent="";
 if(prompt.length<12||prompt.length>2000){error.textContent="Describe your website in 12–2,000 characters.";return}
 generatedWebsiteCandidates=[];$("describe-build-candidates").hidden=true;$("describe-build-candidate-grid").replaceChildren();
 button.disabled=true;button.textContent="Creating four directions…";
 try{
  const pool=Array.from({length:8},(_,variant)=>createWebsiteProject(prompt,{seed:crypto.randomUUID(),variant}));
  pool.forEach(candidate=>validateProject(candidate.files));
  const selection=selectDiverseCandidates(pool,{limit:4,maxSimilarity:0.80});
  if(selection.candidates.length!==4)throw new Error("The layout evaluator could not find four distinct, valid designs. Try refining your brief.");
  const candidates=selection.candidates;
  generatedWebsiteCandidates=candidates;
  renderWebsiteCandidates(candidates,selection.report);
  button.textContent="Generate four new options";
 }catch(generationError){error.textContent=generationError.message||"Website generation failed."}
 finally{button.disabled=false;if(button.textContent==="Creating four directions…")button.textContent="Generate four options"}
}
$("describe-build-open").addEventListener("click",()=>{$("describe-build-error").textContent="";$("describe-build-dialog").showModal();$("describe-build-prompt").focus()});
$("describe-build-close").addEventListener("click",()=>$("describe-build-dialog").close());
$("describe-build-cancel").addEventListener("click",()=>$("describe-build-dialog").close());
$("describe-build-generate").addEventListener("click",generateDescribedProject);
$("describe-build-prompt").addEventListener("keydown",event=>{if((event.ctrlKey||event.metaKey)&&event.key==="Enter"){event.preventDefault();generateDescribedProject()}});
boot().catch(e=>{document.documentElement.dataset.studioReady="error";setStatus("Storage unavailable: "+e.message,true);toast("Local storage could not be opened.")});
})();