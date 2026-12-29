(() => {
"use strict";
const KEY="behavior-passport-workspace-v1";
const MAX_FILES=10000, MAX_TOTAL=10*1024*1024*1024, MAX_FILE=64*1024*1024, DB_NAME="behavior-passport-source-v2", DB_STORE="files", ALLOWED=/\.(?:js|mjs|cjs|ts|tsx|jsx|json|html|css|md|txt|ya?ml)$/i, ALLOWED_NAMES=/^(?:README|LICENSE|NOTICE|CHANGELOG|CONTRIBUTING|Dockerfile|Makefile|Procfile)$/i;
const isSupportedPath=path=>{const name=path.split("/").pop()||"";return ALLOWED.test(name)||ALLOWED_NAMES.test(name)};
const $=id=>document.getElementById(id);
let state=load(), activeId=null, latestComparison=null, toastTimer=null;
const captureInFlight=new Set();
const SOURCE_SAFETY_NOTE="No code was executed or uploaded; imported source is stored locally only.";
function load(){try{const x=JSON.parse(localStorage.getItem(KEY)||"{}");return x&&Array.isArray(x.projects)?x:{projects:[]}}catch{return{projects:[]}}}
function persist(){try{localStorage.setItem(KEY,JSON.stringify(state));return true}catch{return false}}
function uid(){return crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2)}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function active(){return state.projects.find(p=>p.id===activeId)||null}
function toast(msg){const el=$("toast");el.textContent=msg;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),3000)}
function stamp(){return new Date().toISOString()}
function render(){
 const list=$("projectList");list.innerHTML=state.projects.length?state.projects.map(p=>'<button class="bp-project-item '+(p.id===activeId?"active":"")+'" data-project="'+esc(p.id)+'"><b>'+esc(p.name)+'</b><small>'+esc(p.source?.label||"No source connected")+'</small></button>').join(""):'<p class="bp-muted">No projects yet. Create one to begin.</p>';
 const p=active();$("emptyState").hidden=!!p;$("projectView").hidden=!p;
 if(!p)return;
 $("activeProjectName").textContent=p.name;$("activeProjectMeta").textContent=(p.description||"No description")+(p.createdAt?" · Created "+new Date(p.createdAt).toLocaleDateString():"");
 renderSource(p);renderReports(p);renderCaptureProvenance(p);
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
function openDialog(){ $("projectName").value="";$("projectDescription").value="";$("projectDialog").showModal();setTimeout(()=>$("projectName").focus(),30)}
function createProject(e){e.preventDefault();const name=$("projectName").value.trim();if(!name)return;const p={id:uid(),name,description:$("projectDescription").value.trim(),createdAt:stamp(),source:null,observations:[],history:[]};state.projects.unshift(p);activeId=p.id;persist();$("projectDialog").close();render();toast("Project created on this device.")}
function selectPanel(name){document.querySelectorAll(".bp-tab").forEach(b=>{const on=b.dataset.panel===name;b.classList.toggle("active",on);b.setAttribute("aria-selected",String(on))});document.querySelectorAll(".bp-panel").forEach(el=>{const on=el.id==="panel-"+name;el.hidden=!on;el.classList.toggle("active",on)})}
function openSourceDb(){return new Promise((resolve,reject)=>{const request=indexedDB.open(DB_NAME,1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(DB_STORE))db.createObjectStore(DB_STORE,{keyPath:"key"})};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("IndexedDB unavailable"))})}
async function putSourceBlob(key,blob){const db=await openSourceDb();try{await new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,"readwrite");tx.objectStore(DB_STORE).put({key,blob});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Source storage transaction aborted"))})}finally{db.close()}}
async function getSourceBlob(key){const db=await openSourceDb();try{return await new Promise((resolve,reject)=>{const req=db.transaction(DB_STORE,"readonly").objectStore(DB_STORE).get(key);req.onsuccess=()=>resolve(req.result?.blob||null);req.onerror=()=>reject(req.error)})}finally{db.close()}}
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
 const previousSource=p.source,oldKeys=p.source?.files?.map(f=>f.storageKey).filter(Boolean)||[],written=[];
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
  p.source={label,files:clean.map(f=>({path:f.path,size:f.size,storageKey:f.storageKey})),totalBytes:total,connectedAt:stamp(),storage:"indexeddb-blob-v2"};
  if(!persist())throw new Error("Project metadata could not be saved. Browser local storage is full.");
  await deleteSourceBlobs(oldKeys);
  render();toast("Imported "+clean.length.toLocaleString()+" files · "+formatBytes(total)+". Source remains local and was not executed or uploaded.");
 }catch(error){p.source=previousSource;await deleteSourceBlobs(written);throw error}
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
  const previousSource=p.source,oldKeys=p.source?.files?.map(f=>f.storageKey).filter(Boolean)||[],written=[],metadata=[];
  try{
   for(let index=0;index<files.length;index++){
    const file=files[index];
    const url="https://raw.githubusercontent.com/"+owner+"/"+name+"/"+meta.default_branch+"/"+file.path.split("/").map(encodeURIComponent).join("/");
    const response=await fetch(url);if(!response.ok)throw new Error("Could not read "+file.path+" ("+response.status+").");
    const blob=await response.blob();if(blob.size!==file.size)throw new Error("Size mismatch while downloading "+file.path+".");
    const key=uid();await putSourceBlob(key,blob);written.push(key);metadata.push({path:file.path,size:blob.size,storageKey:key});
    if((index+1)%20===0||index===files.length-1)$("sourceSummary").textContent="Importing "+(index+1).toLocaleString()+" / "+files.length.toLocaleString()+" files · "+formatBytes(total);
   }
   p.source={label:"GitHub · "+owner+"/"+name+" · "+meta.default_branch,files:metadata,totalBytes:total,connectedAt:stamp(),storage:"indexeddb-blob-v2"};
   if(!persist())throw new Error("Project metadata could not be saved. Browser local storage is full.");
   await deleteSourceBlobs(oldKeys);render();toast("Imported "+files.length.toLocaleString()+" files · "+formatBytes(total)+". Source remains local and was not executed or uploaded.");
  }catch(error){p.source=previousSource;await deleteSourceBlobs(written);throw error}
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
function parseOutput(raw){let value;try{value=JSON.parse(raw)}catch{throw new Error("Output must be valid JSON.")}return value}
async function sourceSnapshot(p){
 const source=p.source;if(!source?.files?.length)return null;
 const manifest=[];
 for(const file of source.files.slice().sort((a,b)=>a.path.localeCompare(b.path))){
  const blob=await getSourceBlob(file.storageKey);if(!blob)throw new Error("Missing locally stored source file: "+file.path);
  if(blob.size>MAX_FILE)throw new Error("A source file exceeds the fingerprint safety limit.");
  const digest=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
  const fileHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  manifest.push({path:file.path,size:file.size,sha256:fileHash});
 }
 let sha256=null;
 try{const payload=JSON.stringify({algorithm:"sha256-per-file-manifest-v2",files:manifest});const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload));sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")}catch{}
 return {label:source.label,fileCount:manifest.length,totalBytes:source.totalBytes||0,sha256,algorithm:"sha256-per-file-manifest-v2",capturedAt:stamp()};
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
  const obs={id:uid(),kind,version,scenario,output,sourceSnapshot:snapshot,capturedAt:stamp()};
  p.observations.push(obs);
  p.history.unshift({id:uid(),type:kind,version,scenario,createdAt:obs.capturedAt,observationId:obs.id});
  if(p.history.length>100)p.history.length=100;
  if(!persist()){p.observations.pop();p.history.shift();toast("Could not save. Browser storage may be full.");return false}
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
function compare(){
 const p=active();if(!p)return;
 const candidates=p.observations.filter(o=>o.kind==="candidate");let pair=null;
 for(const c of candidates.slice().reverse()){const b=p.observations.filter(o=>o.kind==="baseline"&&o.scenario.toLowerCase()===c.scenario.toLowerCase()).slice().reverse()[0];if(b){pair={baseline:b,candidate:c};break}}
 if(!pair){$("comparisonResult").innerHTML='<div class="bp-empty-inline">A matching baseline and candidate scenario are required. Save both captures first.</div>';return}
 const prior=p.latestComparison;
 if(prior&&prior.baselineObservationId===pair.baseline.id&&prior.candidateObservationId===pair.candidate.id){p.selectedComparison=prior;renderComparison(prior);renderReports(p);toast("This exact capture pair was already compared.");return}
 const a=flatten(canonical(pair.baseline.output)),b=flatten(canonical(pair.candidate.output)),keys=[...new Set([...Object.keys(a),...Object.keys(b)])].sort();
 const changes=keys.filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));
 const result={id:uid(),baselineObservationId:pair.baseline.id,candidateObservationId:pair.candidate.id,scenario:pair.baseline.scenario,baselineVersion:pair.baseline.version,candidateVersion:pair.candidate.version,baseline:pair.baseline.output,candidate:pair.candidate.output,changes:changes.map(path=>({path,before:Object.prototype.hasOwnProperty.call(a,path)?a[path]:"<missing>",after:Object.prototype.hasOwnProperty.call(b,path)?b[path]:"<missing>"})),unchanged:keys.length-changes.length,createdAt:stamp(),source:p.source?.label||null,baselineSourceSnapshot:pair.baseline.sourceSnapshot||null,candidateSourceSnapshot:pair.candidate.sourceSnapshot||null,sourceFingerprintChanged:!!(pair.baseline.sourceSnapshot?.sha256&&pair.candidate.sourceSnapshot?.sha256&&pair.baseline.sourceSnapshot.sha256!==pair.candidate.sourceSnapshot.sha256),disclaimer:"Comparison of user-supplied JSON observations only. No project source was executed or independently verified."};
 latestComparison=result;p.comparisons=p.comparisons||[];p.comparisons.push(result);p.latestComparison=result;p.selectedComparison=result;p.history.unshift({id:result.id,type:"comparison",scenario:result.scenario,createdAt:result.createdAt,summary:changes.length+" changed fields"});if(p.history.length>100)p.history.length=100;persist();renderComparison(result);renderReports(p);toast("Comparison generated from saved observations.");
}
function snapshotMarkup(label,s){
 if(!s)return '<div class="bp-provenance-row"><b>'+esc(label)+'</b><span>Unavailable · no source snapshot was captured</span></div>';
 return '<div class="bp-provenance-row"><b>'+esc(label)+'</b><span>'+esc(String(s.fileCount))+' files · '+esc(formatBytes(s.totalBytes||0))+' · '+(s.sha256?'<code>'+esc(s.sha256)+'</code>':'Fingerprint unavailable')+' · '+esc(new Date(s.capturedAt).toLocaleString())+'</span></div>';
}
function renderComparison(r){
 const box=$("comparisonResult");
 const rows=r.changes.length?r.changes.map(c=>'<div class="bp-diff-row changed"><div><b>'+esc(c.path)+' · BASELINE</b><code>'+esc(JSON.stringify(c.before))+'</code></div><div><b>CANDIDATE</b><code>'+esc(JSON.stringify(c.after))+'</code></div></div>').join(""):'<div class="bp-empty-inline">No differences were found in the supplied JSON observations.</div>';
 const a=r.baselineSourceSnapshot,b=r.candidateSourceSnapshot,available=!!(a?.sha256&&b?.sha256);
 const status=available?(r.sourceFingerprintChanged?'CHANGED':'MATCHED'):'UNAVAILABLE';
 const provenance='<section class="bp-comparison-provenance"><h4>Source fingerprint · '+status+'</h4>'+snapshotMarkup('Baseline source',a)+snapshotMarkup('Candidate source',b)+'</section>';
 const total=r.changes.length+r.unchanged;
 box.innerHTML='<div class="bp-result-banner"><b>'+esc(r.baselineVersion)+' → '+esc(r.candidateVersion)+'</b><span>'+r.changes.length+' changed · '+r.unchanged+' unchanged · '+total+' total fields</span></div>'+provenance+rows+'<p class="bp-help">'+esc(r.disclaimer)+'</p>';
}
function renderReports(p){
 const r=p.selectedComparison||p.latestComparison;$("exportPassport").disabled=!r;$("reportSummary").innerHTML=r?'<div class="bp-report-card"><h4>'+esc(p.name)+' · '+esc(r.baselineVersion)+' → '+esc(r.candidateVersion)+'</h4><p>Scenario: '+esc(r.scenario)+'<br>'+r.changes.length+' changed fields · '+r.unchanged+' unchanged fields<br>Generated '+esc(new Date(r.createdAt).toLocaleString())+'</p><p>'+esc(r.disclaimer)+'</p></div>':'<div class="bp-empty-inline">No comparison report has been generated yet.</div>';
 const h=(p.history||[]).slice(0,100);$("historyCount").textContent=h.length+" most recent records";$("historyList").innerHTML=h.length?h.map(item=>'<div class="bp-history-item"><div><b>'+esc(item.type==="comparison"?"Release comparison":item.type==="baseline"?"Baseline capture":"Candidate capture")+' · '+esc(item.scenario||"")+'</b><small>'+esc(item.version||item.summary||"")+' · '+esc(new Date(item.createdAt).toLocaleString())+'</small></div><button data-history="'+esc(item.id)+'">View record</button></div>').join(""):'<div class="bp-empty-inline">Saved captures and comparisons will appear here.</div>';
}
function exportReport(){
 const p=active(),r=p?.selectedComparison||p?.latestComparison;if(!p||!r)return;
 const generatedAt=stamp(),a=r.baselineSourceSnapshot,b=r.candidateSourceSnapshot;
 const limitations=["This passport compares user-supplied JSON observations only.","Uploaded source files were catalogued and fingerprinted but not executed.","A source fingerprint identifies the captured inventory; it does not prove runtime behaviour or repository authorship.","The report is not a security audit, test certification, or proof that all runtime behaviours were covered."];
 const doc={format:"behavior-passport/v1",project:{name:p.name,description:p.description,source:p.source?.label||null},generatedAt,comparison:r,history:(p.history||[]).slice(0,100),limitations};
 download("behavior-passport-"+slug(p.name)+".json",JSON.stringify(doc,null,2),"application/json");
 const escJson=v=>esc(JSON.stringify(v,null,2));
 const snapshotHtml=(label,s)=>'<section><h3>'+esc(label)+'</h3>'+(s?'<p>'+esc(String(s.fileCount))+' files · '+esc(formatBytes(s.totalBytes||0))+'</p><p>Captured: '+esc(new Date(s.capturedAt).toLocaleString())+'</p><p>SHA-256: <code class="hash">'+(s.sha256?esc(s.sha256):'Unavailable')+'</code></p>':'<p>Source snapshot unavailable.</p>')+'</section>';
 const changeHtml=r.changes.length?r.changes.map(c=>'<li><b>'+esc(c.path)+'</b><pre>Before: '+escJson(c.before)+'\\nAfter: '+escJson(c.after)+'</pre></li>').join(""):'<li>No observed field differences.</li>';
 const htmlReport='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Behavior Passport · '+esc(p.name)+'</title><style>body{font:15px/1.6 system-ui;max-width:960px;margin:40px auto;padding:0 22px;color:#202637}h1,h2,h3{line-height:1.25}section,.summary,.note{border:1px solid #d8deea;border-radius:10px;padding:16px;margin:18px 0}.summary{background:#f4f6fb}.stats{display:flex;flex-wrap:wrap;gap:18px}.stats strong{display:block;font-size:22px}pre{background:#f2f4f8;padding:14px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}code.hash{overflow-wrap:anywhere;font-size:12px}li{margin:12px 0}.note{background:#fff7df}.muted{color:#596579}</style><body><h1>Behavior Passport</h1><h2>'+esc(p.name)+'</h2><p>'+esc(r.baselineVersion)+' → '+esc(r.candidateVersion)+' · '+esc(r.scenario)+'</p><div class="summary"><div class="stats"><div><strong>'+r.changes.length+'</strong>Changed fields</div><div><strong>'+r.unchanged+'</strong>Unchanged fields</div><div><strong>'+(r.changes.length+r.unchanged)+'</strong>Total fields</div></div><p>Comparison generated: '+esc(new Date(r.createdAt).toLocaleString())+'</p></div><h2>Source provenance</h2><p><b>Fingerprint comparison: '+(a?.sha256&&b?.sha256?(r.sourceFingerprintChanged?'CHANGED':'MATCHED'):'UNAVAILABLE')+'</b></p>'+snapshotHtml('Baseline source snapshot',a)+snapshotHtml('Candidate source snapshot',b)+'<h2>Observed differences</h2><ul>'+changeHtml+'</ul><h2>Baseline observation</h2><pre>'+escJson(r.baseline)+'</pre><h2>Candidate observation</h2><pre>'+escJson(r.candidate)+'</pre><h2>Scope and limitations</h2><div class="note"><p>'+esc(r.disclaimer)+'</p><ul>'+limitations.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul></div><p class="muted">Project: '+esc(p.name)+' · Source: '+esc(p.source?.label||'Not connected')+' · Exported: '+esc(new Date(generatedAt).toLocaleString())+'</p></body></html>';
 download("behavior-passport-"+slug(p.name)+".html",htmlReport,"text/html");toast("Complete JSON and HTML passport reports exported.");
}
function download(name,content,type){const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function slug(s){return String(s).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"project"}
function rename(){const p=active();if(!p)return;const name=prompt("New project name",p.name);if(name?.trim()){p.name=name.trim().slice(0,80);persist();render();toast("Project renamed.")}}
function removeProject(){const p=active();if(!p)return;if(!confirm('Delete "'+p.name+'" and its local captures/history?'))return;const keys=p.source?.files?.map(f=>f.storageKey)||[];deleteSourceBlobs(keys).catch(()=>{});state.projects=state.projects.filter(x=>x.id!==p.id);activeId=state.projects[0]?.id||null;latestComparison=null;persist();render();toast("Project deleted from this browser.")}
function historyClick(id){const p=active(),item=p?.history.find(x=>x.id===id);if(!p||!item)return;if(item.type==="comparison"){const record=(p.comparisons||[]).find(x=>x.id===id);if(record){p.selectedComparison=record;persist();renderComparison(record);renderReports(p);selectPanel("compare");return}}const o=p.observations.find(x=>x.id===item.observationId);if(!o){toast("This record is not available in the current local project.");return}selectPanel("capture");$(o.kind+"Version").value=o.version;$(o.kind+"Scenario").value=o.scenario;$(o.kind+"Output").value=JSON.stringify(o.output,null,2);toast("Capture loaded into the editor.")}
document.addEventListener("click",e=>{
 const project=e.target.closest("[data-project]");if(project){activeId=project.dataset.project;latestComparison=active()?.latestComparison||null;render();selectPanel("source");return}
 const tab=e.target.closest("[data-panel]");if(tab){selectPanel(tab.dataset.panel);return}
 const history=e.target.closest("[data-history]");if(history){historyClick(history.dataset.history);return}
 const sourceFile=e.target.closest("[data-source-file]");if(sourceFile){const f=active()?.source?.files?.[Number(sourceFile.dataset.sourceFile)];if(f){$("sourcePreview").hidden=false;$("sourcePreviewTitle").textContent=f.path+" · "+formatBytes(f.size)+" · loading preview…";$("sourcePreviewCode").textContent="";getSourceBlob(f.storageKey).then(blob=>blob?blob.slice(0,256*1024).text():"").then(content=>{const lines=(content||"").split("\\n").length;$("sourcePreviewTitle").textContent=f.path+" · "+formatBytes(f.size)+" · "+lines+" lines · preview limited to first 256 KB";$("sourcePreviewCode").textContent=content||"(empty file)"}).catch(()=>{$("sourcePreviewCode").textContent="Preview unavailable; local source blob could not be read."});}return}
});
$("newProjectShortcut").addEventListener("click",openDialog);$("emptyCreate").addEventListener("click",openDialog);$("projectForm").addEventListener("submit",createProject);
$("folderInput").addEventListener("change",e=>{importFolder(e.target.files);e.target.value=""});
$("githubForm").addEventListener("submit",e=>{e.preventDefault();importGithub($("githubRepo").value)});
$("clearSource").addEventListener("click",()=>{const p=active();if(p){const keys=p.source?.files?.map(f=>f.storageKey)||[];p.source=null;persist();deleteSourceBlobs(keys).catch(()=>{});render();toast("Source inventory removed.")}});
$("saveBaseline").addEventListener("click",()=>{capture("baseline")});$("saveCandidate").addEventListener("click",()=>{capture("candidate")});$("runBaselineRequest").addEventListener("click",()=>runRequest("baseline"));$("runCandidateRequest").addEventListener("click",()=>runRequest("candidate"));$("runComparison").addEventListener("click",compare);$("exportPassport").addEventListener("click",exportReport);$("renameProject").addEventListener("click",rename);$("deleteProject").addEventListener("click",removeProject);
migrateLegacySources().then(render).catch(error=>{console.error("Source storage migration failed",error);render();toast("Some older source files could not be migrated. Re-import that source to use large-import storage.")});
})();