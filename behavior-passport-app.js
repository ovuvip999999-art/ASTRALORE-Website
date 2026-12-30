(() => {
"use strict";
let localAuditModulePromise=null;
function loadLocalAuditModule(){if(!localAuditModulePromise)localAuditModulePromise=import("./behavior-passport-local-audit.mjs");return localAuditModulePromise;}
const KEY="behavior-passport-workspace-v1";
const MAX_FILES=10000, MAX_TOTAL=10*1024*1024*1024, MAX_FILE=64*1024*1024, DB_NAME="behavior-passport-source-v2", DB_STORE="files", ALLOWED=/\.(?:js|mjs|cjs|ts|tsx|jsx|json|html|css|md|txt|ya?ml)$/i, ALLOWED_NAMES=/^(?:README|LICENSE|NOTICE|CHANGELOG|CONTRIBUTING|Dockerfile|Makefile|Procfile)$/i;
const isSupportedPath=path=>{const name=path.split("/").pop()||"";return ALLOWED.test(name)||ALLOWED_NAMES.test(name)};
const $=id=>document.getElementById(id);
let state=load(), activeId=state.activeProjectId&&state.projects.some(p=>p.id===state.activeProjectId)?state.activeProjectId:state.projects[0]?.id||null, latestComparison=null, toastTimer=null;
const captureInFlight=new Set();
const SOURCE_SAFETY_NOTE="No code was executed or uploaded; imported source is stored locally only.";
function load(){try{const x=JSON.parse(localStorage.getItem(KEY)||"{}");return x&&Array.isArray(x.projects)?x:{projects:[]}}catch{return{projects:[]}}}
function persist(){try{localStorage.setItem(KEY,JSON.stringify({...state,activeProjectId:activeId}));return true}catch{return false}}
function uid(){return crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2)}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function active(){return state.projects.find(p=>p.id===activeId)||null}
function toast(msg){const el=$("toast");el.textContent=msg;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),3000)}
function stamp(){return new Date().toISOString()}
function render(){
 const list=$("projectList");list.innerHTML=state.projects.length?state.projects.map(p=>'<button class="bp-project-item '+(p.id===activeId?"active":"")+'" data-project="'+esc(p.id)+'"><b>'+esc(p.name)+'</b><small>'+esc(p.source?.label||"No source connected")+'</small></button>').join(""):'<p class="bp-muted">No projects yet. Create one to begin.</p>';
 const p=active();$("emptyState").hidden=!!p;$("projectView").hidden=!p;
 if(!p){window.BehaviorPassportProjectContext=null;window.dispatchEvent(new CustomEvent("behavior-passport-project",{detail:null}));return;}
 window.BehaviorPassportProjectContext={projectId:p.id,repositoryFullName:p.source?.repositoryFullName||null,ref:p.source?.ref||null,sourceLabel:p.source?.label||null,fileCount:p.source?.files?.length||0,totalBytes:p.source?.totalBytes||0,hasPackageJson:!!p.source?.files?.some(f=>/(^|\/)package\.json$/i.test(f.path)),sourceAvailable:p.source?.storage==="indexeddb-blob-v2",localOnly:!p.source?.repositoryFullName&&p.source?.storage==="indexeddb-blob-v2"};
 window.dispatchEvent(new CustomEvent("behavior-passport-project",{detail:window.BehaviorPassportProjectContext}));
 $("activeProjectName").textContent=p.name;$("activeProjectMeta").textContent=(p.description||"No description")+(p.createdAt?" · Created "+new Date(p.createdAt).toLocaleDateString():"");
 renderSource(p);renderSourceIntelligence(p);renderLocalPreflight(p);renderReports(p);renderCaptureProvenance(p);
}
function renderSource(p){
 const files=p.source?.files||[],query=$("sourceSearch").value.trim().toLowerCase();
 const visible=files.map((f,i)=>({f,i})).filter(x=>!query||x.f.path.toLowerCase().includes(query));
 const kinds={};files.forEach(f=>{const name=f.path.split("/").pop()||f.path,ext=name.includes(".")?name.split(".").pop().toLowerCase():"no extension";kinds[ext]=(kinds[ext]||0)+1});
 const typeSummary=Object.entries(kinds).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k,v])=>k+" "+v).join(" · ");
 $("sourceSummary").textContent=p.source?files.length+" files · "+formatBytes(p.source.totalBytes||0)+(typeSummary?" · "+typeSummary:"")+" · "+p.source.label:"No source has been connected yet.";
 $("clearSource").disabled=!p.source;
 $("sourceFilteredCount").textContent=files.length?(visible.length+" of "+files.length+" files"):"";
 $("sourceFiles").innerHTML=visible.length?visible.map(({f,i})=>'<div class="bp-file-row"><span>'+esc(f.path)+'</span><span><small>'+formatBytes(f.size)+'</small> <button class="bp-mini-view" data-source-file="'+i+'">Inspect</button></span></div>').join(""):files.length?'<div class="bp-empty-inline">No files match this search.</div>':'<div class="bp-empty-inline">Connect a folder or public repository to see supported files here.</div>';
 $("sourcePreview").hidden=true;$("sourcePreviewCode").textContent="";
}
function formatBytes(n){if(n<1024)return n+" B";if(n<1024**2)return(n/1024).toFixed(1)+" KB";if(n<1024**3)return(n/1024**2).toFixed(1)+" MB";return(n/1024**3).toFixed(2)+" GB"}

function renderSourceIntelligence(p){
 const root=$("sourceIntelligenceResults"),status=$("sourceIntelligenceStatus"),r=p.sourceIntelligence;
 if(!root||!status)return;
 if(!p.source){status.textContent="Import a project source folder or repository first.";root.innerHTML='<div class="bp-empty-inline">No source inventory is connected.</div>';return}
 if(!r){status.textContent=p.source.files.length.toLocaleString()+" source files ready · analysis has not been run.";root.innerHTML='<div class="bp-empty-inline">Select Analyze source to map the project architecture.</div>';return}
 status.textContent="Analysis saved · "+new Date(r.analyzedAt).toLocaleString()+" · "+r.filesAnalyzed.toLocaleString()+" files inspected"+(r.filesSkipped?" · "+r.filesSkipped.toLocaleString()+" skipped by the analysis budget":"");
 const metric=(value,label)=>'<div class="bp-intel-metric"><strong>'+esc(String(value))+'</strong><span>'+esc(label)+'</span></div>';
 const list=(items,empty)=>items?.length?'<ul class="bp-intel-list">'+items.map(x=>'<li>'+x+'</li>').join("")+'</ul>':'<p class="bp-help">'+empty+'</p>';
 const entries=list((r.entryPoints||[]).map(x=>'<code>'+esc(x.path)+'</code><small>'+esc(x.reason)+'</small>'),"No conventional entry-point names were detected.");
 const folders=list((r.folders||[]).map(x=>'<code>'+esc(x.path||"/")+'</code><small>'+esc(String(x.files))+' files</small>'),"No nested folders were detected.");
 const deps=list((r.dependencies||[]).map(x=>'<code>'+esc(x.name)+'</code><small>'+esc(x.version||x.source)+'</small>'),"No package dependencies were detected in package manifests or static imports.");
 const edges=list((r.localLinks||[]).map(x=>'<code>'+esc(x.from)+'</code><span class="bp-intel-arrow">→</span><code>'+esc(x.to)+'</code>'),"No resolvable local module links were detected.");
 const external=list((r.externalModules||[]).map(x=>'<code>'+esc(x)+'</code>'),"No external module specifiers were detected.");
 const kinds=list((r.fileTypes||[]).map(x=>'<code>'+esc(x.name)+'</code><small>'+esc(String(x.count))+'</small>'),"No file types detected.");
 const warnings=list((r.warnings||[]).map(x=>esc(x)),"No analysis-budget warnings.");
 root.innerHTML='<div class="bp-intel-metrics">'+metric(r.filesAnalyzed,"Files inspected")+metric(r.localLinks?.length||0,"Local links resolved")+metric(r.externalModules?.length||0,"External modules")+metric(r.dependencies?.length||0,"Manifest dependencies")+'</div><div class="bp-intel-grid"><article class="bp-card"><h4>Likely entry points</h4>'+entries+'</article><article class="bp-card"><h4>Project folders</h4>'+folders+'</article><article class="bp-card"><h4>Package dependencies</h4>'+deps+'</article><article class="bp-card"><h4>External modules</h4>'+external+'</article><article class="bp-card"><h4>Local module relationships</h4>'+edges+'</article><article class="bp-card"><h4>Source composition</h4>'+kinds+'</article></div><article class="bp-card bp-intel-stack"><h4>Detected architecture signals</h4>'+list((r.signals||[]).map(x=>'<b>'+esc(x.name)+'</b><small>'+esc(x.evidence)+'</small>'),"No specific framework or runtime signals detected.")+'</article><article class="bp-card bp-intel-stack"><h4>Analysis coverage & notes</h4><p class="bp-help">'+esc(r.coverage)+'</p>'+warnings+'</article>';
}

function openDialog(){ $("projectName").value="";$("projectDescription").value="";$("projectDialog").showModal();setTimeout(()=>$("projectName").focus(),30)}
function createProject(e){e.preventDefault();const name=$("projectName").value.trim();if(!name)return;const previousActiveId=activeId,p={id:uid(),name,description:$("projectDescription").value.trim(),createdAt:stamp(),source:null,observations:[],history:[]};state.projects.unshift(p);activeId=p.id;if(!persist()){state.projects.shift();activeId=previousActiveId;toast("Project could not be saved. Browser storage may be full.");return}$("projectDialog").close();render();toast("Project created on this device.")}
function selectPanel(name){document.querySelectorAll(".bp-tab").forEach(b=>{const on=b.dataset.panel===name;b.classList.toggle("active",on);b.setAttribute("aria-selected",String(on))});document.querySelectorAll(".bp-panel").forEach(el=>{const on=el.id==="panel-"+name;el.hidden=!on;el.classList.toggle("active",on)})}
function openSourceDb(){return new Promise((resolve,reject)=>{const request=indexedDB.open(DB_NAME,1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(DB_STORE))db.createObjectStore(DB_STORE,{keyPath:"key"})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("IndexedDB unavailable"))})}
async function putSourceBlob(key,blob){const db=await openSourceDb();try{await new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,"readwrite");tx.objectStore(DB_STORE).put({key,blob});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Source storage transaction aborted"))})}finally{db.close()}}
async function getSourceBlob(key){const db=await openSourceDb();try{return await new Promise((resolve,reject)=>{const req=db.transaction(DB_STORE,"readonly").objectStore(DB_STORE).get(key);req.onsuccess=()=>resolve(req.result?.blob||null);req.onerror=()=>reject(req.error)})}finally{db.close()}}
window.BehaviorPassportGetExecutionFiles=async function(){const p=active();if(!p?.source||p.source.storage!=="indexeddb-blob-v2")throw new Error("This source is not available as local project files.");const files=[];let totalBytes=0;for(const entry of p.source.files||[]){const blob=await getSourceBlob(entry.storageKey);if(!blob)throw new Error("A local source file is missing: "+entry.path);if(entry.size!=null&&blob.size!==Number(entry.size))throw new Error("Source size mismatch for "+entry.path+": stored "+blob.size+" bytes, expected "+entry.size+" bytes.");totalBytes+=blob.size;files.push({path:entry.path,content:await blob.text(),byteSize:blob.size})}if(p.source.totalBytes!=null&&totalBytes!==Number(p.source.totalBytes))throw new Error("Source inventory byte total mismatch: stored files contain "+totalBytes+" bytes, expected "+p.source.totalBytes+" bytes.");return {projectName:p.name,files,totalBytes}};
async function deleteSourceBlobs(keys){if(!keys?.length)return;const db=await openSourceDb();try{await new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,"readwrite"),store=tx.objectStore(DB_STORE);keys.forEach(key=>store.delete(key));tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})}finally{db.close()}}
async function checkImportCapacity(fileCount,totalBytes){
 if(fileCount>MAX_FILES)throw new Error("Import contains more than 10,000 supported files.");
 if(totalBytes>MAX_TOTAL)throw new Error("Import exceeds the 10 GB product limit.");
 if([...arguments].length&&totalBytes<0)throw new Error("Invalid import size.");
 if(!navigator.storage?.estimate)throw new Error("This browser cannot report storage quota, so a large import cannot be safely started.");
 try{await navigator.storage.persist?.()}catch{}
 const estimate=await navigator.storage.estimate(),available=Math.max(0,(estimate.quota||0)-(estimate.usage||0));
 const usable=Math.floor(available*.85);
 if(totalBytes>usable)throw new Error("Not enough browser storage. This import needs "+formatBytes(totalBytes)+"; current safe available capacity is about "+formatBytes(usable)+".");
}
async function importSources(entries,label){
 const p=active();if(!p)return;
 const clean=entries.filter(f=>isSupportedPath(f.path)&&!f.path.split("/").some(x=>x===".."||x.startsWith("."))).sort((a,b)=>a.path.localeCompare(b.path));
 if(!clean.length)throw new Error("No supported source files were found.");
 if(clean.length>MAX_FILES)throw new Error("Import contains more than 10,000 supported files.");
 const total=clean.reduce((n,f)=>n+f.size,0);
 if(clean.some(f=>f.size>MAX_FILE))throw new Error("A source file exceeds the 64 MB per-file safety limit.");
 await checkImportCapacity(clean.length,total);
 const previousSource=p.source,previousIntel=p.sourceIntelligence,previousPreflight=p.localPreflight,oldKeys=p.source?.files?.map(f=>f.storageKey).filter(Boolean)||[],retainedKeys=new Set((p.observations||[]).flatMap(o=>o.sourceSnapshot?.sourceFiles||[]).map(f=>f.storageKey).filter(Boolean)),written=[];
 try{
  for(let start=0;start<clean.length;start+=20){
   const batch=clean.slice(start,start+20);
   for(const file of batch){
    const key=uid();
    await putSourceBlob(key,file.blob);
    written.push(key);
    file.storageKey=key;
   }
   const progress=Math.min(start+batch.length,clean.length);
   $("sourceSummary").textContent="Importing "+progress.toLocaleString()+" / "+clean.length.toLocaleString()+" files · "+formatBytes(total);
  }
  p.source={label,files:clean.map(f=>({path:f.path,size:f.size,storageKey:f.storageKey})),totalBytes:total,connectedAt:stamp(),storage:"indexeddb-blob-v2"};p.sourceIntelligence=null;p.localPreflight=null;
  if(!persist())throw new Error("Project metadata could not be saved. Browser local storage is full.");
  await deleteSourceBlobs(oldKeys.filter(key=>!retainedKeys.has(key)));
  render();toast("Imported "+clean.length.toLocaleString()+" files · "+formatBytes(total)+". Earlier captured source snapshots remain preserved locally; source was not executed or uploaded.");void runLocalPreflight({silent:true});
 }catch(error){p.source=previousSource;p.sourceIntelligence=previousIntel;p.localPreflight=previousPreflight;await deleteSourceBlobs(written);throw error}
}
async function importFolder(fileList){
 const files=Array.from(fileList||[]).filter(f=>isSupportedPath(f.webkitRelativePath||f.name)||isSupportedPath(f.name));
 const entries=files.map(f=>({path:f.webkitRelativePath||f.name,size:f.size,blob:f}));
 try{await importSources(entries,"Local folder")}catch(error){toast(error.message||"Could not import the selected folder.")}
}
async function importGithub(repo){
 const p=active();if(!p)return;const match=repo.trim().match(/^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/);if(!match){toast("Enter a repository as owner/name.");return}
 const btn=$("githubImportButton");if(!btn){toast("GitHub import control is unavailable. Refresh the workspace and try again.");return}btn.disabled=true;btn.textContent="Loading…";
 try{
  const [,owner,name]=match;
  // Keep owner and repository as distinct, validated URL path segments.
  const repoPath="/repos/"+owner+"/"+name;
  const metaUrl=new URL(repoPath,"https://api.github.com");
  const metaRes=await fetch(metaUrl.href,{headers:{Accept:"application/vnd.github+json"}});
  if(!metaRes.ok)throw new Error(metaRes.status===404?"Repository not found or not public.":"GitHub request failed ("+metaRes.status+").");
  const meta=await metaRes.json(),treeUrl=new URL(repoPath+"/git/trees/"+encodeURIComponent(meta.default_branch),"https://api.github.com");
  treeUrl.searchParams.set("recursive","1");
  const treeRes=await fetch(treeUrl.href,{headers:{Accept:"application/vnd.github+json"}});
  if(!treeRes.ok)throw new Error("Could not read repository tree ("+treeRes.status+").");
  const tree=await treeRes.json();if(tree.truncated)throw new Error("GitHub marked this repository tree as truncated; no partial import was saved.");
  const files=(tree.tree||[]).filter(x=>x.type==="blob"&&isSupportedPath(x.path)&&!x.path.split("/").some(s=>s===".."||s.startsWith("."))).sort((a,b)=>a.path.localeCompare(b.path));
  if(!files.length)throw new Error("No supported source files found.");
  if(files.length>MAX_FILES)throw new Error("Repository has more than 10,000 supported files.");
  const total=files.reduce((n,f)=>n+(f.size||0),0);if(files.some(f=>(f.size||0)>MAX_FILE))throw new Error("A repository file exceeds the 64 MB per-file safety limit.");
  await checkImportCapacity(files.length,total);
  const previousSource=p.source,previousIntel=p.sourceIntelligence,previousPreflight=p.localPreflight,oldKeys=p.source?.files?.map(f=>f.storageKey).filter(Boolean)||[],retainedKeys=new Set((p.observations||[]).flatMap(o=>o.sourceSnapshot?.sourceFiles||[]).map(f=>f.storageKey).filter(Boolean)),written=[],metadata=[];
  try{
   for(let index=0;index<files.length;index++){
    const file=files[index];
    const url="https://raw.githubusercontent.com/"+owner+"/"+name+"/"+meta.default_branch+"/"+file.path.split("/").map(encodeURIComponent).join("/");
    const response=await fetch(url);if(!response.ok)throw new Error("Could not read "+file.path+" ("+response.status+").");
    const blob=await response.blob();if(blob.size!==file.size)throw new Error("Size mismatch while downloading "+file.path+".");
    const key=uid();await putSourceBlob(key,blob);written.push(key);metadata.push({path:file.path,size:blob.size,storageKey:key});
    if((index+1)%20===0||index===files.length-1)$("sourceSummary").textContent="Importing "+(index+1).toLocaleString()+" / "+files.length.toLocaleString()+" files · "+formatBytes(total);
   }
   p.source={label:"GitHub · "+owner+"/"+name+" · "+meta.default_branch,repositoryFullName:owner+"/"+name,ref:meta.default_branch,visibility:"public",files:metadata,totalBytes:total,connectedAt:stamp(),storage:"indexeddb-blob-v2"};p.sourceIntelligence=null;p.localPreflight=null;
   if(!persist())throw new Error("Project metadata could not be saved. Browser local storage is full.");
   await deleteSourceBlobs(oldKeys.filter(key=>!retainedKeys.has(key)));render();toast("Imported "+files.length.toLocaleString()+" files · "+formatBytes(total)+". Earlier captured source snapshots remain preserved locally; source was not executed or uploaded.");void runLocalPreflight({silent:true});window.dispatchEvent(new CustomEvent("behavior-passport-source-imported",{detail:window.BehaviorPassportProjectContext}));
  }catch(error){p.source=previousSource;p.sourceIntelligence=previousIntel;p.localPreflight=previousPreflight;await deleteSourceBlobs(written);throw error}
 }catch(err){toast(err.message||"Repository import failed.");}
 finally{btn.disabled=false;btn.innerHTML='Import repo <span>↗</span>'}
}

async function migrateLegacySources(){
 let changed=false;
 for(const project of state.projects){
  const files=project.source?.files||[];
  for(const file of files){
   if(!file.storageKey&&typeof file.content==="string"){
    const key=uid();await putSourceBlob(key,new Blob([file.content],{type:"text/plain"}));
    file.storageKey=key;delete file.content;changed=true;
   }
  }
  if(files.length&&files.every(file=>file.storageKey))project.source.storage="indexeddb-blob-v2";
 }
 if(changed&&!persist())toast("Legacy source files were migrated, but project metadata could not be saved. Export your reports before clearing browser data.");
}


function renderLocalPreflight(p){
 const root=$("localPreflightResults"),status=$("localPreflightStatus"),report=p?.localPreflight;
 if(!root||!status)return;
 if(!p?.source){status.textContent="Import a local folder or repository to run the private preflight.";root.innerHTML='<div class="bp-empty-inline">No local source is connected.</div>';return}
 if(!report){status.textContent="Local source imported · automatic preflight is waiting to run.";root.innerHTML='<div class="bp-empty-inline">The read-only checks will run automatically after import.</div>';return}
 status.textContent=report.status.toUpperCase()+" · "+report.fileCount.toLocaleString()+" files scanned · "+new Date(report.generatedAt).toLocaleString();
 const metric=(value,label)=>'<div class="bp-intel-metric"><strong>'+esc(String(value))+'</strong><span>'+esc(label)+'</span></div>';
 const findings=report.findings.map(item=>'<li><b>'+esc(item.severity.toUpperCase())+' · '+esc(item.code)+'</b>'+(item.file?' · <code>'+esc(item.file)+'</code>':'')+'<small>'+esc(item.message)+'</small></li>').join("");
 root.innerHTML='<div class="bp-intel-metrics">'+metric(report.counts.pass,"Passed")+metric(report.counts.review,"Needs review")+metric(report.counts.fail,"Failed")+'</div><div class="bp-card bp-intel-stack"><p class="bp-help">'+esc(report.sourceBoundary)+' This is a static preflight, not a real test/build run.</p><p class="bp-help">'+report.jsonFiles+' JSON files · '+report.htmlFiles+' HTML files · '+report.testFiles+' likely test files · '+report.packageManifests+' package manifests · '+report.declaredScripts+' declared scripts</p><div class="bp-agent-actions"><button class="button button-quiet" type="button" data-local-preflight-export="json">Download JSON</button><button class="button button-quiet" type="button" data-local-preflight-export="md">Download Markdown</button></div><ul class="bp-intel-list">'+findings+'</ul></div>';
 root.querySelectorAll("[data-local-preflight-export]").forEach(button=>button.addEventListener("click",event=>{event.preventDefault();event.stopPropagation();const kind=button.dataset.localPreflightExport;if(kind==="json")download("behavior-passport-local-preflight.json",JSON.stringify(report,null,2),"application/json");else loadLocalAuditModule().then(audit=>download("behavior-passport-local-preflight.md",audit.formatBehaviorPassportLocalPreflightMarkdown(report),"text/markdown")).catch(()=>toast("Markdown export is unavailable."));}));
}
async function runLocalPreflight({silent=false}={}){
 const p=active();if(!p?.source?.files?.length){if(!silent)toast("Import source files before running the local preflight.");return}
 const button=$("runLocalPreflight"),status=$("localPreflightStatus");
 if(button?.disabled)return;
 const sourceBytes=Number(p.source.totalBytes)||0;
 if(sourceBytes>32*1024*1024){const message="Local preflight skipped: source exceeds the 32 MB inspection budget. No source files were loaded for this scan.";if(status)status.textContent=message;if(!silent)toast(message);return}
 if(button){button.disabled=true;button.textContent="Scanning…"}
 if(status)status.textContent="Inspecting source locally. No code is being executed or uploaded.";
 try{
  const source=await window.BehaviorPassportGetExecutionFiles();
  const audit=await loadLocalAuditModule();
  const report=audit.analyzeBehaviorPassportLocalSource(source);
  p.localPreflight=report;
  if(!persist())throw new Error("Could not save the local preflight report in this browser.");
  renderLocalPreflight(p);
  if(!silent)toast("Local preflight complete · "+report.counts.fail+" failed · "+report.counts.review+" review.");
 }catch(error){
  if(status)status.textContent="Local preflight could not finish: "+(error.message||"source read failed.");
  if(!silent)toast(error.message||"Local preflight failed.");
 }finally{
  if(button){button.disabled=false;button.textContent="Run again"}
 }
}
function normalizeSourcePath(path){
 const parts=[];for(const part of path.replace(/\\/g,"/").split("/")){if(!part||part===".")continue;if(part===".."){parts.pop();continue}parts.push(part)}return parts.join("/");
}
async function analyzeSource(){
 const p=active();if(!p?.source?.files?.length){toast("Import source files before running Source Intelligence.");return}
 if(p.source.storage==="evidence-manifest-only"){toast("This imported evidence archive contains source paths and sizes only. Re-import the original folder to inspect or analyze source contents.");return}
 const button=$("runSourceIntelligence"),status=$("sourceIntelligenceStatus");
 if(button?.disabled)return;
 if(button){button.disabled=true;button.textContent="Analyzing…"}
 status.textContent="Reading source metadata and building the dependency map…";
 try{
  const files=p.source.files,paths=new Set(files.map(f=>f.path)),texts=new Map(),typeCounts={},folderCounts={},manifestDeps=new Map(),imports=[],entryPoints=[],signals=[],warnings=[];
  const MAX_PER_FILE=512*1024,MAX_ANALYSIS_BYTES=32*1024*1024;let bytesRead=0,filesAnalyzed=0,filesSkipped=0;
  const builtin=new Set(["assert","buffer","child_process","crypto","events","fs","http","https","module","os","path","process","stream","timers","url","util","zlib"]);
  const addSignal=(name,evidence)=>{if(!signals.some(x=>x.name===name))signals.push({name,evidence})};
  for(const f of files){
   const base=f.path.split("/").pop()||f.path,ext=(base.includes(".")?base.split(".").pop():"[no extension]").toLowerCase();
   typeCounts[ext]=(typeCounts[ext]||0)+1;
   const dir=f.path.includes("/")?f.path.slice(0,f.path.lastIndexOf("/")):"/";
   folderCounts[dir]=(folderCounts[dir]||0)+1;
   const lower=base.toLowerCase();
   if(["index.html","index.js","index.mjs","index.ts","index.tsx","main.js","main.ts","app.js","app.ts","server.js","server.ts","worker.js"].includes(lower))entryPoints.push({path:f.path,reason:"Conventional entry-point filename"});
   if(f.size>MAX_PER_FILE||bytesRead+Math.min(f.size,MAX_PER_FILE)>MAX_ANALYSIS_BYTES){filesSkipped++;continue}
   const blob=await getSourceBlob(f.storageKey);if(!blob){filesSkipped++;warnings.push("Could not read locally stored file: "+f.path);continue}
   const content=await blob.slice(0,MAX_PER_FILE).text();bytesRead+=Math.min(blob.size,MAX_PER_FILE);filesAnalyzed++;texts.set(f.path,content);
   if(blob.size>MAX_PER_FILE)warnings.push(f.path+" was inspected only up to 512 KB.");
   if(lower==="package.json"){
    try{const pkg=JSON.parse(content);for(const [name,version] of Object.entries({...pkg.dependencies,...pkg.devDependencies,...pkg.peerDependencies}))manifestDeps.set(name,{name,version:String(version),source:"package.json"});if(pkg.main)entryPoints.push({path:normalizeSourcePath((dir==="/"?"":dir+"/")+pkg.main),reason:"package.json main field"});if(pkg.module)entryPoints.push({path:normalizeSourcePath((dir==="/"?"":dir+"/")+pkg.module),reason:"package.json module field"});if(pkg.scripts?.start)addSignal("Node.js application","package.json defines a start script");}catch{warnings.push("Could not parse "+f.path+" as JSON.")}
   }
  }
  const resolveLocal=(from,spec)=>{
   if(!spec.startsWith(".")&&!spec.startsWith("/"))return null;
   const joined=spec.startsWith("/")?spec.slice(1):(from.includes("/")?from.slice(0,from.lastIndexOf("/"))+"/":"")+spec;
   const normalized=normalizeSourcePath(joined),candidates=[normalized,...[".js",".mjs",".cjs",".ts",".tsx",".jsx",".json",".css",".html"].map(x=>normalized+x),...["index.js","index.mjs","index.ts","index.tsx","index.jsx"].map(x=>normalized.replace(/\/$/,"")+"/"+x)];
   return candidates.find(x=>paths.has(x))||null;
  };
  const externalSet=new Set(),edgeSet=new Set();
  for(const [path,content] of texts){
   const base=path.split("/").pop().toLowerCase();
   if(/\.(?:m?js|cjs|tsx?|jsx)$/.test(base)){
    const patterns=[/\b(?:import|export)\s+(?:[^"'\x60;]*?\s+from\s*)?["']([^"']+)["']/g,/\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g,/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g];
    for(const re of patterns){let m;while((m=re.exec(content))!==null){const spec=m[1];if(spec.startsWith(".")||spec.startsWith("/")){const target=resolveLocal(path,spec);if(target)edgeSet.add(path+"→"+target);else if(!spec.startsWith("/"))imports.push({from:path,spec})}else{const root=spec.startsWith("@")?spec.split("/").slice(0,2).join("/"):spec.split("/")[0];if(root&&!builtin.has(root))externalSet.add(root)}}}
    if(/\bexport\s+(?:default|const|function|class|\{)/.test(content))addSignal("JavaScript/TypeScript modules","Static export declarations detected");
   }
   if(base.endsWith(".html")){
    const re=/<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["']/gi;let m;while((m=re.exec(content))!==null){const spec=m[1];if(spec.startsWith(".")||spec.startsWith("/")){const target=resolveLocal(path,spec);if(target)edgeSet.add(path+"→"+target)}}
    if(/<script\b/i.test(content))addSignal("Browser-based web application","HTML documents reference script assets");
   }
   if(base.endsWith(".css")&&/@import\s/.test(content))addSignal("CSS module composition","Stylesheets contain @import directives");
   if(base==="wrangler.toml"||base==="wrangler.json"||base==="wrangler.jsonc")addSignal("Cloudflare Workers","Wrangler configuration detected");
  }
  const manifestNames=new Set(manifestDeps.keys());
  for(const name of externalSet)if(!manifestNames.has(name))manifestDeps.set(name,{name,version:"Not declared in an inspected package.json",source:"Static import"});
  const deps=[...manifestDeps.values()].sort((a,b)=>a.name.localeCompare(b.name));
  const signalsEvidence=deps.map(x=>x.name);
  if(signalsEvidence.some(x=>x==="react"||x==="react-dom"))addSignal("React","React dependencies found in package manifests or imports");
  if(signalsEvidence.some(x=>x==="next"))addSignal("Next.js","Next.js dependency detected");
  if(signalsEvidence.some(x=>x==="vue"))addSignal("Vue","Vue dependency detected");
  if(signalsEvidence.some(x=>x==="vite"))addSignal("Vite","Vite dependency detected");
  if(signalsEvidence.some(x=>x==="express"||x==="fastify"||x==="hono"))addSignal("Node.js HTTP service","Server framework dependency detected");
  if(files.some(f=>/\.py$/i.test(f.path)))addSignal("Python components","Python source files are present");
  const localLinks=[...edgeSet].map(x=>{const [from,to]=x.split("→");return{from,to}}).sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
  const result={analyzedAt:stamp(),filesAnalyzed,filesSkipped,totalFiles:files.length,bytesRead,entryPoints:[...new Map(entryPoints.map(x=>[x.path,x])).values()].slice(0,80),folders:Object.entries(folderCounts).sort((a,b)=>b[1]-a[1]).slice(0,40).map(([path,count])=>({path,files:count})),fileTypes:Object.entries(typeCounts).sort((a,b)=>b[1]-a[1]).slice(0,20).map(([name,count])=>({name,count})),dependencies:deps.slice(0,200),externalModules:[...externalSet].sort().slice(0,200),localLinks:localLinks.slice(0,500),signals,coverage:"Inspected "+filesAnalyzed+" of "+files.length+" files and read "+formatBytes(bytesRead)+". Per-file read limit: 512 KB; total analysis read budget: 32 MB. Dependency and entry-point detection uses static text heuristics, not a compiler or runtime.",warnings:[...new Set(warnings)].slice(0,30)};
  p.sourceIntelligence=result;
  if(!persist())throw new Error("Analysis completed, but its summary could not be saved to this browser.");
  renderSourceIntelligence(p);toast("Source Intelligence complete · "+filesAnalyzed+" files inspected.");
 }catch(error){status.textContent="Analysis could not finish: "+error.message;toast(error.message||"Source analysis failed.");}
 finally{if(button){button.disabled=false;button.innerHTML='Analyze source <span>→</span>'}}
}

function parseOutput(raw){let value;try{value=JSON.parse(raw)}catch{throw new Error("Output must be valid JSON.")}return value}
async function sourceSnapshot(p){
 const source=p.source;if(!source?.files?.length||source.storage==="evidence-manifest-only")return null;
 const manifest=[];
 for(const file of source.files.slice().sort((a,b)=>a.path.localeCompare(b.path))){
  const blob=await getSourceBlob(file.storageKey);if(!blob)throw new Error("Missing locally stored source file: "+file.path);
  if(blob.size>MAX_FILE)throw new Error("A source file exceeds the fingerprint safety limit.");
  if(file.size!=null&&blob.size!==Number(file.size))throw new Error("Source size mismatch for "+file.path+": stored "+blob.size+" bytes, expected "+file.size+" bytes.");
  const digest=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
  const fileHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  manifest.push({path:file.path,size:blob.size,sha256:fileHash});
 }
 let sha256=null;
 try{const payload=JSON.stringify({algorithm:"sha256-per-file-manifest-v2",files:manifest});const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload));sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")}catch{}
 return {label:source.label,fileCount:manifest.length,totalBytes:source.totalBytes||0,sha256,algorithm:"sha256-per-file-manifest-v2",fileManifest:manifest,sourceFiles:source.files.map(file=>({path:file.path,size:file.size,storageKey:file.storageKey})),capturedAt:stamp()};
}
async function capture(kind){
 const p=active();if(!p)return;
 const version=$(kind+"Version").value.trim(),scenario=$(kind+"Scenario").value.trim(),raw=$(kind+"Output").value.trim();
 if(!version||!scenario||!raw){toast("Enter version, scenario name and JSON output.");return false}
 let output;try{output=parseOutput(raw)}catch(e){toast(e.message);return false}
 const button=$(kind==="baseline"?"saveBaseline":"saveCandidate");
 if(captureInFlight.has(kind))return false;
 captureInFlight.add(kind);if(button)button.disabled=true;
 try{
  const snapshot=await sourceSnapshot(p);
  const priorHistory=p.history.slice(),obs={id:uid(),kind,version,scenario,output,sourceSnapshot:snapshot,capturedAt:stamp()};
  p.observations.push(obs);
  p.history.unshift({id:uid(),type:kind,version,scenario,createdAt:obs.capturedAt,observationId:obs.id});
  if(p.history.length>100)p.history.length=100;
  if(!persist()){p.observations.pop();p.history=priorHistory;toast("Could not save. Browser storage may be full.");return false}
  renderReports(p);renderCaptureProvenance(p);toast((kind==="baseline"?"Baseline":"Candidate")+" observation saved"+(snapshot?.sha256?" with SHA-256 source fingerprint.":"."));
  return true;
 }finally{captureInFlight.delete(kind);if(button)button.disabled=false}
}
function renderCaptureProvenance(p){
 const el=$("baselineProvenance");if(!el)return;
 const baselines=(p.observations||[]).filter(o=>o.kind==="baseline").slice().reverse();
 const latest=baselines[0],s=latest?.sourceSnapshot;
 if(!latest){el.textContent=p.source?"Source connected · "+p.source.files.length+" files ready. Save a baseline to freeze this source inventory.":"Import a source repository or folder before capturing to attach source provenance.";return}
 el.textContent=s?(s.fileCount+" files · "+formatBytes(s.totalBytes)+" · "+(s.sha256?"SHA-256 "+s.sha256.slice(0,16)+"…":"fingerprint unavailable")+" · captured "+new Date(s.capturedAt).toLocaleString()):"Baseline saved without an imported source snapshot.";
}
async function runRequest(kind){
 const p=active();if(!p)return;
 const urlText=$("runnerUrl").value.trim(),method=$("runnerMethod").value;
 if(!urlText){toast("Enter your local test URL.");return}
 let url;try{url=new URL(urlText)}catch{toast("Enter a valid absolute URL.");return}
 const localHosts=["localhost","127.0.0.1","::1","[::1]"];
 if(url.username||url.password||!(url.origin===location.origin||localHosts.includes(url.hostname))){toast("For safety, requests are limited to this site's origin or localhost.");return}
 if(url.protocol!=="http:"&&url.protocol!=="https:"){toast("Only HTTP and HTTPS targets are supported.");return}
 if(!["GET","HEAD"].includes(method)&&!confirm("Send a "+method+" request to "+url.origin+"? This may change data on your local test server."))return;
 let headers={};try{const raw=$("runnerHeaders").value.trim();headers=raw?JSON.parse(raw):{};if(!headers||Array.isArray(headers)||typeof headers!=="object")throw new Error()}catch{toast("Request headers must be a JSON object.");return}
 for(const key of Object.keys(headers)){if(/^(host|cookie|origin|referer|content-length|connection|transfer-encoding)$/i.test(key)){toast("That request header is browser-controlled and cannot be set here.");return}}
 let body;const rawBody=$("runnerBody").value.trim();if(!["GET","HEAD"].includes(method)&&rawBody){try{JSON.parse(rawBody);body=rawBody}catch{toast("Request body must be valid JSON.");return}}
 const timeout=Math.max(1,Math.min(15,Number($("runnerTimeout").value)||10))*1000;
 const version=$(kind+"Version").value.trim(),scenario=$(kind+"Scenario").value.trim();
 if(!version||!scenario){toast("Enter the "+kind+" version and scenario name first.");selectPanel("capture");return}
 const button=$(kind==="baseline"?"runBaselineRequest":"runCandidateRequest"),status=$("runnerStatus");
 button.disabled=true;status.textContent="Request running…";const started=performance.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{
  const response=await fetch(url.href,{method,headers,body,signal:controller.signal,credentials:"omit",redirect:"manual",cache:"no-store",referrerPolicy:"no-referrer"});
  const elapsed=Math.round(performance.now()-started),textBody=(await response.text()).slice(0,32768);
  let observedBody=textBody;try{observedBody=JSON.parse(textBody)}catch{}
  const safeHeaders={};for(const key of ["content-type","cache-control","etag","last-modified","location"])if(response.headers.has(key))safeHeaders[key]=response.headers.get(key);
  const observation={request:{method,url:url.origin+url.pathname+url.search,headers:Object.keys(headers).sort(),body:body?JSON.parse(body):null},response:{status:response.status,statusText:response.statusText,ok:response.ok,headers:safeHeaders,body:observedBody,bodyTruncated:textBody.length>=32768},durationMs:elapsed};
  $(""+kind+"Output").value=JSON.stringify(observation,null,2);const saved=await capture(kind);
  status.textContent=saved?kind.toUpperCase()+" captured · HTTP "+response.status+" · "+elapsed+" ms":kind.toUpperCase()+" request completed but capture was not saved.";
 }catch(error){const elapsed=Math.round(performance.now()-started);status.textContent=error.name==="AbortError"?"Request timed out after "+timeout/1000+" seconds.":"Request failed: "+error.message;toast(error.name==="AbortError"?"Local request timed out.":"Request failed. Check the local server and its CORS settings.");}
 finally{clearTimeout(timer);button.disabled=false}
}
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==="object"){return Object.keys(v).sort().reduce((o,k)=>(o[k]=canonical(v[k]),o),{})}return v}
function flatten(v,prefix="",out={}){if(v&&typeof v==="object"&&!Array.isArray(v)){const keys=Object.keys(v);if(!keys.length)out[prefix||"$"]=JSON.stringify(v);else keys.forEach(k=>flatten(v[k],prefix?prefix+"."+k:k,out))}else if(Array.isArray(v)){if(!v.length)out[prefix||"$"]="[]";else v.forEach((x,i)=>flatten(x,prefix+"["+i+"]",out))}else out[prefix||"$"]=v;return out}
function classifyBehaviorChange(change){
 const path=String(change.path||'').toLowerCase();
 const changeType=change.before==='<missing>'?'Added':change.after==='<missing>'?'Removed':'Modified';
 const category=/auth|login|session|token|permission|role|security|secret|crypto|password/.test(path)?'Identity & security':/payment|billing|checkout|price|invoice|subscription/.test(path)?'Payments':/api|request|response|endpoint|route|http/.test(path)?'API & integration':/database|db|data|schema|storage|cache|query/.test(path)?'Data & storage':/config|env|deploy|worker|runtime|build|package|dependency/.test(path)?'Configuration & runtime':/ui|view|page|component|style|css|html|theme/.test(path)?'User interface':'General behaviour';
 const high=/auth|login|session|token|permission|role|security|secret|crypto|password|payment|billing|checkout|delete|admin/.test(path);
 const medium=/api|request|response|endpoint|route|database|db|data|schema|storage|cache|config|env|deploy|worker|runtime|build|package|dependency|error|timeout/.test(path);
 const attention=high?'High attention':medium?'Review':'Routine';
 const rationale=high?'Touches an identity, security, payment, or privileged-operation field; review before release.':medium?'Touches an integration, data, or runtime-related field; check compatibility and downstream consumers.':'General observed behaviour change; confirm it matches the intended release.';
 return {...change,changeType,category,attention,rationale};
}
function manifestRoot(files){const roots=new Set((files||[]).map(x=>String(x.path||"").replace(/\\/g,"/").split("/")[0]));return roots.size===1&&[...(files||[])].some(x=>String(x.path||"").includes("/"))?[...roots][0]:""}
function normalizeImpactPath(path,root){const parts=String(path||"").replace(/\\/g,"/").split("/").filter(Boolean);if(root&&parts[0]===root)parts.shift();return parts.join("/")}
function impactPathKey(path,root){return normalizeImpactPath(path,root).normalize("NFC").toLocaleLowerCase("en-US")}
function buildImpactAnalysis(project,changes,pair){
 const files=project.source?.files||[],intel=project.sourceIntelligence;
 const baseline=pair?.baseline?.sourceSnapshot?.fileManifest,candidate=pair?.candidate?.sourceSnapshot?.fileManifest;
 if(!Array.isArray(baseline)||!Array.isArray(candidate))return{status:"needs-recapture",reason:"Source-file comparison needs per-file SHA-256 manifests. Re-capture both observations after importing each source version.",changedFiles:[],affectedModules:[],unmappedChanges:[],linksConsidered:0,needsRecapture:true};
 const baseRoot=manifestRoot(baseline),candidateRoot=manifestRoot(candidate),activeRoot=manifestRoot(files);
 const activeByRelative=new Map(files.map(file=>[impactPathKey(file.path,activeRoot),file.path]));
 const before=new Map(baseline.map(file=>[impactPathKey(file.path,baseRoot),file]));
 const after=new Map(candidate.map(file=>[impactPathKey(file.path,candidateRoot),file]));
 const changedFiles=[],unmapped=[];
 for(const key of new Set([...before.keys(),...after.keys()])){
  const a=before.get(key),b=after.get(key);if(a&&b&&a.sha256===b.sha256)continue;
  const sourcePath=b?.path||a?.path||key,relativePath=normalizeImpactPath(sourcePath,b?candidateRoot:baseRoot),actualPath=activeByRelative.get(key)||relativePath,status=!a?"Added":!b?"Removed":"Modified";
  changedFiles.push({path:actualPath,relativePath,status,beforeSha256:a?.sha256||null,afterSha256:b?.sha256||null});
  if(!activeByRelative.has(key))unmapped.push(relativePath);
 }
 if(!intel)return{status:changedFiles.length?"changes-detected":"unchanged",reason:changedFiles.length?"Source changes were detected from the two observations' independent per-file SHA-256 manifests. Run Source Intelligence on the active candidate to map potential downstream modules; dependency tracing is not available yet.":"No per-file source changes were detected between these captures.",changedFiles,affectedModules:[],unmappedChanges:unmapped,linksConsidered:0,dependencyMappingAvailable:false};
 const reverse=new Map();let linksConsidered=0;
 for(const edge of intel.localLinks||[]){const from=impactPathKey(edge.from,activeRoot),to=impactPathKey(edge.to,activeRoot);if(!activeByRelative.has(from)||!activeByRelative.has(to))continue;if(!reverse.has(to))reverse.set(to,new Set());reverse.get(to).add(from);linksConsidered++}
 const affected=new Map(),maxDepth=8;
 for(const changed of changedFiles){const key=impactPathKey(changed.relativePath,"");if(!activeByRelative.has(key))continue;const queue=[{key,path:activeByRelative.get(key),depth:0}],seen=new Set([key]);while(queue.length){const current=queue.shift();if(current.depth>=maxDepth)continue;for(const parent of reverse.get(current.key)||[]){if(seen.has(parent))continue;seen.add(parent);const parentPath=activeByRelative.get(parent)||parent,prior=affected.get(parent);if(!prior||current.depth+1<prior.depth)affected.set(parent,{path:parentPath,depth:current.depth+1,dependsOn:current.path,changeStatus:changed.status});queue.push({key:parent,path:parentPath,depth:current.depth+1})}}}
 const affectedModules=[...affected.values()].sort((a,b)=>a.depth-b.depth||a.path.localeCompare(b.path));
 return{status:changedFiles.length?"mapped":"unchanged",reason:changedFiles.length?"Added, removed and modified source files were identified from independent per-file SHA-256 manifests; potential downstream dependents were traced through the candidate's static import graph.":"No per-file source changes were detected between these captures.",changedFiles,affectedModules,unmappedChanges:unmapped,linksConsidered,maxDepth,dependencyMappingAvailable:true};
}
function compare(){
 const p=active();if(!p)return;
 const candidates=p.observations.filter(o=>o.kind==="candidate");let pair=null;
 for(const c of candidates.slice().reverse()){const b=p.observations.filter(o=>o.kind==="baseline"&&o.scenario.toLowerCase()===c.scenario.toLowerCase()).slice().reverse()[0];if(b){pair={baseline:b,candidate:c};break}}
 if(!pair){$("comparisonResult").innerHTML='<div class="bp-empty-inline">A matching baseline and candidate scenario are required. Save both captures first.</div>';return}
 const prior=p.latestComparison;
 if(prior&&prior.baselineObservationId===pair.baseline.id&&prior.candidateObservationId===pair.candidate.id){p.selectedComparison=prior;renderComparison(prior);renderReports(p);toast("This exact capture pair was already compared.");return}
 const a=flatten(canonical(pair.baseline.output)),b=flatten(canonical(pair.candidate.output)),keys=[...new Set([...Object.keys(a),...Object.keys(b)])].sort();
 const changes=keys.filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k])).map(path=>classifyBehaviorChange({path,before:Object.prototype.hasOwnProperty.call(a,path)?a[path]:"<missing>",after:Object.prototype.hasOwnProperty.call(b,path)?b[path]:"<missing>"}));
 const changeCounts={high:changes.filter(x=>x.attention==="High attention").length,review:changes.filter(x=>x.attention==="Review").length,routine:changes.filter(x=>x.attention==="Routine").length};
 const impactAnalysis=buildImpactAnalysis(p,changes,pair);
 const result={id:uid(),baselineObservationId:pair.baseline.id,candidateObservationId:pair.candidate.id,scenario:pair.baseline.scenario,baselineVersion:pair.baseline.version,candidateVersion:pair.candidate.version,baseline:pair.baseline.output,candidate:pair.candidate.output,changes,changeCounts,impactAnalysis,unchanged:keys.length-changes.length,createdAt:stamp(),source:p.source?.label||null,baselineSourceSnapshot:pair.baseline.sourceSnapshot||null,candidateSourceSnapshot:pair.candidate.sourceSnapshot||null,sourceFingerprintChanged:!!(pair.baseline.sourceSnapshot?.sha256&&pair.candidate.sourceSnapshot?.sha256&&pair.baseline.sourceSnapshot.sha256!==pair.candidate.sourceSnapshot.sha256),disclaimer:"Change Intelligence classifies differences in user-supplied JSON observations using field-name heuristics. It does not inspect runtime impact or prove a defect."};
 const priorLatest=p.latestComparison,priorSelected=p.selectedComparison,priorHistory=p.history.slice(),priorComparisonCount=(p.comparisons||[]).length;latestComparison=result;p.comparisons=p.comparisons||[];p.comparisons.push(result);p.latestComparison=result;p.selectedComparison=result;p.history.unshift({id:result.id,type:"comparison",scenario:result.scenario,createdAt:result.createdAt,summary:changes.length+" changed fields"});if(p.history.length>100)p.history.length=100;if(!persist()){p.comparisons.length=priorComparisonCount;p.latestComparison=priorLatest||null;p.selectedComparison=priorSelected||null;p.history=priorHistory;latestComparison=priorLatest||null;renderComparison(priorSelected||priorLatest||null);renderReports(p);toast("Comparison could not be saved. Browser storage may be full.");return}renderComparison(result);renderReports(p);toast("Comparison generated from saved observations.");
}
function snapshotMarkup(label,s){
 if(!s)return '<div class="bp-provenance-row"><b>'+esc(label)+'</b><span>Unavailable · no source snapshot was captured</span></div>';
 return '<div class="bp-provenance-row"><b>'+esc(label)+'</b><span>'+esc(String(s.fileCount))+' files · '+esc(formatBytes(s.totalBytes||0))+' · '+(s.sha256?'<code>'+esc(s.sha256)+'</code>':'Fingerprint unavailable')+' · '+esc(new Date(s.capturedAt).toLocaleString())+'</span></div>';
}
function renderComparison(r){
 const box=$("comparisonResult");
 if(!r){box.innerHTML='<div class="bp-empty-inline">Save a baseline and candidate observation for the same scenario, then run comparison.</div>';return}
 const changes=(r.changes||[]).map(classifyBehaviorChange),counts=r.changeCounts||{high:changes.filter(x=>x.attention==="High attention").length,review:changes.filter(x=>x.attention==="Review").length,routine:changes.filter(x=>x.attention==="Routine").length};
 const rows=changes.length?changes.map(c=>'<div class="bp-diff-row changed"><div class="bp-diff-side baseline"><b>'+esc(c.path)+' · '+esc(c.changeType)+' · '+esc(c.category)+'</b><span class="bp-change-badge '+(c.attention==="High attention"?"high":c.attention==="Review"?"review":"routine")+'">'+esc(c.attention)+'</span><code>'+esc(JSON.stringify(c.before))+'</code></div><div class="bp-diff-side candidate"><b>CANDIDATE</b><code>'+esc(JSON.stringify(c.after))+'</code><small>'+esc(c.rationale)+'</small></div></div>').join(""):'<div class="bp-empty-inline">No differences were found in the supplied JSON observations.</div>';
 const changeIntel='<section class="bp-change-intel"><div class="bp-change-intel-head"><div><h4>Change Intelligence</h4><p>Heuristic triage of observed field changes · not a runtime risk assessment</p></div><span>'+changes.length+' changes classified</span></div><div class="bp-change-metrics"><div><b>'+counts.high+'</b><small>High attention</small></div><div><b>'+counts.review+'</b><small>Review</small></div><div><b>'+counts.routine+'</b><small>Routine</small></div></div><p class="bp-help">Review high-attention changes first, then validate integration and data changes against the intended release. Labels are based on field names, not code execution.</p></section>';
 const impact=r.impactAnalysis||{status:'unavailable',reason:'No impact analysis was saved with this comparison.',changedFiles:[],affectedModules:[],unmappedChanges:[]};
 const fileRows=impact.changedFiles?.length?'<div class="bp-impact-files"><h5>Source file changes · '+impact.changedFiles.length+'</h5><ul class="bp-impact-list">'+impact.changedFiles.map(x=>'<li><code>'+esc(x.path)+'</code><small>'+esc(x.status)+'</small></li>').join('')+'</ul></div>':''; const impactRows=impact.affectedModules?.length?'<h5>Potential downstream modules</h5><ul class="bp-impact-list">'+impact.affectedModules.map(x=>'<li><code>'+esc(x.path)+'</code><small>'+esc('Depth '+x.depth+' · depends on '+x.dependsOn)+'</small></li>').join('')+'</ul>':(impact.dependencyMappingAvailable===false?'<p class="bp-help">Dependency mapping unavailable · run Source Intelligence to trace downstream modules. File-level changes above are still valid.</p>':'<p class="bp-help">No downstream modules were identified from the changed source files and available static links.</p>');
 const impactMarkup='<section class="bp-impact-analysis"><div class="bp-change-intel-head"><div><h4>Impact Analysis</h4><p>Source-file changes and potential downstream modules from the static dependency graph</p></div><span>'+((impact.affectedModules||[]).length)+' potential modules</span></div><p class="bp-help">'+esc(impact.reason||'')+'</p><div class="bp-impact-meta">'+((impact.changedFiles||[]).length)+' source files changed · '+(impact.linksConsidered||0)+' dependency links considered · '+((impact.unmappedChanges||[]).length)+' changed files unmatched</div>'+fileRows+impactRows+'</section>';
 const a=r.baselineSourceSnapshot,b=r.candidateSourceSnapshot,available=!!(a?.sha256&&b?.sha256);
 const status=available?(r.sourceFingerprintChanged?'CHANGED':'MATCHED'):'UNAVAILABLE';
 const provenance='<section class="bp-comparison-provenance"><h4>Source fingerprint · '+status+'</h4>'+snapshotMarkup('Baseline source',a)+snapshotMarkup('Candidate source',b)+'</section>';
 const total=r.changes.length+r.unchanged;
 box.innerHTML='<div class="bp-result-banner"><b>'+esc(r.baselineVersion)+' → '+esc(r.candidateVersion)+'</b><span>'+r.changes.length+' changed · '+r.unchanged+' unchanged · '+total+' total fields</span></div>'+changeIntel+impactMarkup+provenance+rows+'<p class="bp-help">'+esc(r.disclaimer)+'</p>';
}
function renderReports(p){
 const r=p.selectedComparison||p.latestComparison;$("exportPassport").disabled=!r;$("reportSummary").innerHTML=r?'<div class="bp-report-card"><h4>'+esc(p.name)+' · '+esc(r.baselineVersion)+' → '+esc(r.candidateVersion)+'</h4><p>Scenario: '+esc(r.scenario)+'<br>'+r.changes.length+' changed fields · '+r.unchanged+' unchanged fields<br>Generated '+esc(new Date(r.createdAt).toLocaleString())+'</p><p>'+esc(r.disclaimer)+'</p></div>':'<div class="bp-empty-inline">No comparison report has been generated yet.</div>';
 const h=(p.history||[]).slice(0,100);$("historyCount").textContent=h.length+" most recent records";$("historyList").innerHTML=h.length?h.map(item=>'<div class="bp-history-item"><div><b>'+esc(item.type==="comparison"?"Release comparison":item.type==="baseline"?"Baseline capture":"Candidate capture")+' · '+esc(item.scenario||"")+'</b><small>'+esc(item.version||item.summary||"")+' · '+esc(new Date(item.createdAt).toLocaleString())+'</small></div><button data-history="'+esc(item.id)+'">View record</button></div>').join(""):'<div class="bp-empty-inline">Saved captures and comparisons will appear here.</div>';
}

async function sha256Text(value){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
}
async function verifyEvidencePackage(doc){
 if(!doc||doc.format!=="behavior-passport/v1"||doc.evidencePackageVersion!=="2.0.0")throw new Error("Unsupported Behavior Passport evidence package.");
 if(!doc.integrity||doc.integrity.algorithm!=="SHA-256"||typeof doc.integrity.digest!=="string")throw new Error("Evidence package has no supported SHA-256 integrity record.");
 const payload={...doc};delete payload.integrity;
 const actual=await sha256Text(JSON.stringify(payload));
 if(actual.toLowerCase()!==doc.integrity.digest.toLowerCase())throw new Error("Checksum mismatch. The evidence file may have been changed or damaged; it was not imported.");
 return {valid:true,digest:actual};
}
async function importEvidencePackage(file){
 const status=$("evidenceImportStatus");
 if(!file)return;
 status.className="bp-runner-status bp-integrity-result pending";status.textContent="VERIFYING INTEGRITY · Reading package and checking SHA-256…";
 try{
  if(file.size>25*1024*1024)throw new Error("Evidence package exceeds the 25 MB import safety limit.");
  const doc=JSON.parse(await file.text());
  const integrity=await verifyEvidencePackage(doc);
  const comparison=doc.comparison;
  if(!comparison||!comparison.baseline||!comparison.candidate||!Array.isArray(comparison.changes))throw new Error("Evidence package is missing its comparison or observations.");
  const manifest=doc.sourceInventory||null,manifestFiles=Array.isArray(manifest?.files)?manifest.files:[];
  if(manifestFiles.length>MAX_FILES)throw new Error("Evidence manifest exceeds the 10,000-file safety limit.");
  const files=manifestFiles.map(item=>{
   const path=typeof item?.path==="string"?item.path.replace(/\\/g,"/"):"";
   if(!path||path.startsWith("/")||/^[A-Za-z]:/.test(path)||path.split("/").some(part=>part===".."||part.startsWith("."))||!Number.isFinite(Number(item.size))||Number(item.size)<0)throw new Error("Evidence manifest contains an invalid source-file record.");
   return {path,size:Number(item.size)};
  });
  const importedName=String(doc.project?.name||"Imported evidence").slice(0,80);
  const now=stamp();
  const baseline={id:comparison.baselineObservationId||uid(),kind:"baseline",version:String(comparison.baselineVersion||comparison.baseline.version||"unknown"),scenario:String(comparison.scenario||"Imported scenario"),output:comparison.baseline,sourceSnapshot:comparison.baselineSourceSnapshot||null,capturedAt:comparison.baselineSourceSnapshot?.capturedAt||comparison.createdAt||now};
  const candidate={id:comparison.candidateObservationId||uid(),kind:"candidate",version:String(comparison.candidateVersion||comparison.candidate.version||"unknown"),scenario:String(comparison.scenario||"Imported scenario"),output:comparison.candidate,sourceSnapshot:comparison.candidateSourceSnapshot||null,capturedAt:comparison.candidateSourceSnapshot?.capturedAt||comparison.createdAt||now};
  const project={
   id:uid(),name:(importedName+" (evidence import)").slice(0,100),description:String(doc.project?.description||"Imported, checksum-verified Behavior Passport evidence package."),
   createdAt:doc.generatedAt||now,
   source:manifest?{label:String(manifest.label||doc.project?.source||"Imported evidence manifest"),files,totalBytes:Number(manifest.totalBytes)||0,connectedAt:doc.generatedAt||now,storage:"evidence-manifest-only"}:null,
   sourceIntelligence:doc.sourceIntelligence||null,observations:[baseline,candidate],
   comparisons:[comparison],latestComparison:comparison,selectedComparison:comparison,
   history:Array.isArray(doc.history)?doc.history.slice(0,100):[],
   importedEvidence:{evidenceId:String(doc.evidenceId||""),checksum:integrity.digest,verifiedAt:now,sourceContentsIncluded:false}
  };
  if(!project.history.length){
   project.history=[{id:uid(),type:"comparison",scenario:comparison.scenario,createdAt:comparison.createdAt||now,summary:(comparison.changes||[]).length+" changed fields"},{id:uid(),type:"baseline",version:baseline.version,scenario:baseline.scenario,createdAt:baseline.capturedAt,observationId:baseline.id},{id:uid(),type:"candidate",version:candidate.version,scenario:candidate.scenario,createdAt:candidate.capturedAt,observationId:candidate.id}];
  }
  const previousActiveId=activeId,previousLatestComparison=latestComparison;state.projects.unshift(project);activeId=project.id;latestComparison=comparison;
  if(!persist()){state.projects.shift();activeId=previousActiveId;latestComparison=previousLatestComparison;throw new Error("Verified package could not be saved. Browser local storage may be full.");}
  render();selectPanel("reports");renderComparison(comparison);
  status.className="bp-runner-status bp-integrity-result verified";status.textContent="INTEGRITY VERIFIED · SHA-256 "+integrity.digest+" · Evidence package imported successfully · "+files.length+" source-path records restored. Original source contents are not included.";
  toast("Checksum verified. Evidence package imported as a read-only source-manifest archive.");
 }catch(error){
  status.className="bp-runner-status bp-integrity-result failed";status.textContent="INTEGRITY NOT VERIFIED · Import rejected · "+(error.message||"Evidence package could not be verified.");
  toast(error.message||"Evidence import failed.");
 }
}

async function exportReport(){
 const p=active(),r=p?.selectedComparison||p?.latestComparison;if(!p||!r)return;
 try{
  const generatedAt=stamp(),evidenceId=uid(),a=r.baselineSourceSnapshot,b=r.candidateSourceSnapshot;
  const comparisonExport=JSON.parse(JSON.stringify(r));
  for(const snapshot of [comparisonExport.baselineSourceSnapshot,comparisonExport.candidateSourceSnapshot])if(snapshot)delete snapshot.sourceFiles;
  const limitations=["Change Intelligence uses field-name heuristics to prioritize review; it is not a runtime risk assessment.","Impact Analysis traces only exact source-path matches through the static import graph; it does not prove runtime impact.","This passport compares user-supplied JSON observations only.","Uploaded source files were catalogued and fingerprinted but not executed.","A source fingerprint identifies the captured inventory; it does not prove runtime behaviour or repository authorship.","The SHA-256 checksum detects changes to the exported JSON payload but is not a digital signature or proof of authorship.","The report is not a security audit, test certification, or proof that all runtime behaviours were covered."];
  const sourceFiles=(p.source?.files||[]).map(f=>({path:f.path,size:f.size}));
  const sourceIntel=p.sourceIntelligence||null;
  const evidenceCore={format:"behavior-passport/v1",evidencePackageVersion:"2.0.0",evidenceId,project:{name:p.name,description:p.description,source:p.source?.label||null},generatedAt,sourceInventory:{label:p.source?.label||null,fileCount:sourceFiles.length,totalBytes:p.source?.totalBytes||0,files:sourceFiles},sourceIntelligence:sourceIntel,comparison:comparisonExport,history:(p.history||[]).slice(0,100),limitations};
  const payload=JSON.stringify(evidenceCore),checksum=await sha256Text(payload);
  const doc={...evidenceCore,integrity:{algorithm:"SHA-256",scope:"JSON serialization of all evidence fields except the integrity object.",digest:checksum}};
  const selfCheck=await verifyEvidencePackage(doc);if(!selfCheck.valid||selfCheck.digest!==checksum)throw new Error("Generated evidence checksum did not verify.");
  download("behavior-passport-"+slug(p.name)+"-evidence.json",JSON.stringify(doc,null,2),"application/json");
  const escJson=v=>esc(JSON.stringify(v,null,2));
  const snapshotHtml=(label,s)=>'<section><h3>'+esc(label)+'</h3>'+(s?'<p>'+esc(String(s.fileCount))+' files · '+esc(formatBytes(s.totalBytes||0))+'</p><p>Captured: '+esc(new Date(s.capturedAt).toLocaleString())+'</p><p>SHA-256: <code class="hash">'+(s.sha256?esc(s.sha256):'Unavailable')+'</code></p>':'<p>Source snapshot unavailable.</p>')+'</section>';
  const impact=r.impactAnalysis||{affectedModules:[],changedFiles:[],unmappedChanges:[],reason:"Impact analysis unavailable."};
  const impactHtml="<h2>Impact analysis</h2><p>"+esc(impact.reason||"")+"</p><p>"+(impact.changedFiles||[]).length+" source paths matched · "+(impact.affectedModules||[]).length+" potential downstream modules · "+(impact.unmappedChanges||[]).length+" fields not mapped.</p><ul>"+(impact.affectedModules||[]).map(x=>"<li>"+esc(x.path)+" · depth "+esc(String(x.depth))+" · depends on "+esc(x.dependsOn)+"</li>").join("")+"</ul>";
  const changeHtml=r.changes.length?r.changes.map(c=>'<li><b>'+esc(c.path)+' · '+esc(c.changeType||"Changed")+' · '+esc(c.category||"General behaviour")+' · '+esc(c.attention||"Review")+'</b><p>'+esc(c.rationale||"Review this observed change.")+'</p><pre>Before: '+escJson(c.before)+'\\nAfter: '+escJson(c.after)+'</pre></li>').join(""):'<li>No observed field differences.</li>';
  const integrityHtml='<section><h2>Evidence integrity</h2><p><b>SHA-256 checksum</b></p><code class="hash">'+esc(checksum)+'</code><p>Evidence ID: '+esc(evidenceId)+'</p><p class="muted">Checksum covers the JSON evidence fields except the integrity object. It can detect accidental changes; it is not a digital signature and does not verify who created the report.</p></section>';
  const architectureHtml=sourceIntel?'<section><h2>Source Intelligence summary</h2><p>'+esc(String(sourceIntel.filesAnalyzed))+' files inspected · '+esc(String(sourceIntel.totalFiles))+' total files · '+esc(String(sourceIntel.dependencies?.length||0))+' dependencies · '+esc(String(sourceIntel.localLinks?.length||0))+' local module links</p><p>Detected signals: '+esc((sourceIntel.signals||[]).map(x=>x.name).join(", ")||"None")+'</p><p class="muted">'+esc(sourceIntel.coverage||"")+'</p></section>':'<section><h2>Source Intelligence summary</h2><p>Not run for this project.</p></section>';
  const htmlReport='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Behavior Passport · '+esc(p.name)+'</title><style>body{font:15px/1.6 system-ui;max-width:960px;margin:40px auto;padding:0 22px;color:#202637}h1,h2,h3{line-height:1.25}section,.summary,.note{border:1px solid #d8deea;border-radius:10px;padding:16px;margin:18px 0}.summary{background:#f4f6fb}.stats{display:flex;flex-wrap:wrap;gap:18px}.stats strong{display:block;font-size:22px}pre{background:#f2f4f8;padding:14px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}code.hash{overflow-wrap:anywhere;font-size:12px}.muted{color:#596579}li{margin:12px 0}.note{background:#fff7df}</style><body><h1>Behavior Passport</h1><h2>'+esc(p.name)+'</h2><p>'+esc(r.baselineVersion)+' → '+esc(r.candidateVersion)+' · '+esc(r.scenario)+'</p><div class="summary"><div class="stats"><div><strong>'+r.changes.length+'</strong>Changed fields</div><div><strong>'+r.unchanged+'</strong>Unchanged fields</div><div><strong>'+(r.changes.length+r.unchanged)+'</strong>Total fields</div></div><p>Comparison generated: '+esc(new Date(r.createdAt).toLocaleString())+'</p></div>'+integrityHtml+architectureHtml+'<h2>Source provenance</h2><p><b>Fingerprint comparison: '+(a?.sha256&&b?.sha256?(r.sourceFingerprintChanged?'CHANGED':'MATCHED'):'UNAVAILABLE')+'</b></p>'+snapshotHtml('Baseline source snapshot',a)+snapshotHtml('Candidate source snapshot',b)+'<h2>Observed differences</h2><ul>'+changeHtml+'</ul>'+impactHtml+'<h2>Baseline observation</h2><pre>'+escJson(r.baseline)+'</pre><h2>Candidate observation</h2><pre>'+escJson(r.candidate)+'</pre><h2>Scope and limitations</h2><div class="note"><p>'+esc(r.disclaimer)+'</p><ul>'+limitations.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul></div><p class="muted">Project: '+esc(p.name)+' · Source: '+esc(p.source?.label||'Not connected')+' · Exported: '+esc(new Date(generatedAt).toLocaleString())+'</p></body></html>';
  download("behavior-passport-"+slug(p.name)+"-evidence.html",htmlReport,"text/html");
  toast("Evidence package exported with SHA-256 integrity checksum.");
 }catch(error){toast("Evidence export failed: "+(error.message||"Could not generate report."));}
}
function download(name,content,type){const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function slug(s){return String(s).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"project"}
function rename(){const p=active();if(!p)return;const previousName=p.name,name=prompt("New project name",p.name);if(name?.trim()){p.name=name.trim().slice(0,80);if(!persist()){p.name=previousName;render();toast("Rename could not be saved. Browser storage may be full.");return}render();toast("Project renamed.")}}
function removeProject(){const p=active();if(!p)return;if(!confirm('Delete "'+p.name+'" and its local captures/history?'))return;const priorProjects=state.projects.slice(),priorActiveId=activeId,priorLatest=latestComparison,keys=[...(p.source?.files||[]),...(p.observations||[]).flatMap(o=>o.sourceSnapshot?.sourceFiles||[])].map(f=>f.storageKey).filter(Boolean);state.projects=state.projects.filter(x=>x.id!==p.id);activeId=state.projects[0]?.id||null;latestComparison=null;if(!persist()){state.projects=priorProjects;activeId=priorActiveId;latestComparison=priorLatest;render();toast("Project deletion could not be saved. No source files were removed.");return}deleteSourceBlobs([...new Set(keys)]).catch(error=>console.error("Could not clean deleted project source blobs",error));render();toast("Project deleted from this browser.")}
function historyClick(id){const p=active(),item=p?.history.find(x=>x.id===id);if(!p||!item)return;if(item.type==="comparison"){const record=(p.comparisons||[]).find(x=>x.id===id);if(record){p.selectedComparison=record;persist();renderComparison(record);renderReports(p);selectPanel("compare");return}}const o=p.observations.find(x=>x.id===item.observationId);if(!o){toast("This record is not available in the current local project.");return}selectPanel("capture");$(o.kind+"Version").value=o.version;$(o.kind+"Scenario").value=o.scenario;$(o.kind+"Output").value=JSON.stringify(o.output,null,2);toast("Capture loaded into the editor.")}
document.addEventListener("click",e=>{
 const project=e.target.closest("[data-project]");if(project){activeId=project.dataset.project;latestComparison=active()?.latestComparison||null;persist();render();selectPanel("source");return}
 const tab=e.target.closest("[data-panel]");if(tab){selectPanel(tab.dataset.panel);return}
 const history=e.target.closest("[data-history]");if(history){historyClick(history.dataset.history);return}
 const sourceFile=e.target.closest("[data-source-file]");if(sourceFile){const f=active()?.source?.files?.[Number(sourceFile.dataset.sourceFile)];if(f&&!f.storageKey){toast("This evidence archive includes the file path and size, not the original file contents.");return}if(f){$("sourcePreview").hidden=false;$("sourcePreviewTitle").textContent=f.path+" · "+formatBytes(f.size)+" · loading preview…";$("sourcePreviewCode").textContent="";getSourceBlob(f.storageKey).then(blob=>blob?blob.slice(0,256*1024).text():"").then(content=>{const lines=(content||"").split("\\n").length;$("sourcePreviewTitle").textContent=f.path+" · "+formatBytes(f.size)+" · "+lines+" lines · preview limited to first 256 KB";$("sourcePreviewCode").textContent=content||"(empty file)"}).catch(()=>{$("sourcePreviewCode").textContent="Preview unavailable; local source blob could not be read."});}return}
});
$("newProjectShortcut").addEventListener("click",openDialog);$("emptyCreate").addEventListener("click",openDialog);$("projectForm").addEventListener("submit",createProject);
$("folderInput").addEventListener("change",e=>{importFolder(e.target.files);e.target.value=""});
$("sourceSearch").addEventListener("input",()=>{const p=active();if(p)renderSource(p)});
$("githubForm").addEventListener("submit",e=>{e.preventDefault();importGithub($("githubRepo").value)});
$("clearSource").addEventListener("click",()=>{const p=active();if(p){const previous={source:p.source,sourceIntelligence:p.sourceIntelligence,localPreflight:p.localPreflight},keys=p.source?.files?.map(f=>f.storageKey)||[],retained=new Set((p.observations||[]).flatMap(o=>o.sourceSnapshot?.sourceFiles||[]).map(f=>f.storageKey).filter(Boolean));p.source=null;p.sourceIntelligence=null;p.localPreflight=null;if(!persist()){Object.assign(p,previous);toast("Source inventory could not be removed from saved storage.");return}deleteSourceBlobs(keys.filter(key=>!retained.has(key))).catch(error=>console.error("Could not clean unreferenced source blobs",error));render();toast("Active source disconnected. Captured observation snapshots remain preserved.")}});
$("saveBaseline").addEventListener("click",()=>{capture("baseline")});$("saveCandidate").addEventListener("click",()=>{capture("candidate")});$("runBaselineRequest").addEventListener("click",()=>runRequest("baseline"));$("runCandidateRequest").addEventListener("click",()=>runRequest("candidate"));$("runComparison").addEventListener("click",compare);$("runSourceIntelligence").addEventListener("click",analyzeSource);$("runLocalPreflight").addEventListener("click",()=>runLocalPreflight());$("exportPassport").addEventListener("click",exportReport);$("evidenceImportInput").addEventListener("change",e=>{const file=e.target.files?.[0];if(file)importEvidencePackage(file);e.target.value="";});$("renameProject").addEventListener("click",rename);$("deleteProject").addEventListener("click",removeProject);
migrateLegacySources().then(render).catch(error=>{console.error("Source storage migration failed",error);render();toast("Some older source files could not be migrated. Re-import that source to use large-import storage.")});
})();