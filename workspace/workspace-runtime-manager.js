(function(){
"use strict";
const MAX_SOURCE_BYTES=256*1024,MAX_OUTPUT_CHARS=64*1024;
const COMPILED={
 c:{language:"c",entry:"main.c",label:"C / Clang"},
 cpp:{language:"cpp",entry:"main.cpp",label:"C++ / Clang"},
 go:{language:"go",entry:"main.go",label:"Go"},
 rust:{language:"rust",entry:"main.rs",label:"Rust"}
};
let enginePromise=null,engine=null,active=false;
function sizeOf(value){return new TextEncoder().encode(value).byteLength}
function appendOutput(output,value){const next=String(value||"");output.textContent=(output.textContent+next).slice(0,MAX_OUTPUT_CHARS)+(output.textContent.length+next.length>MAX_OUTPUT_CHARS?"\n[ASTRA] Output truncated at 64 KB.":"")}
function requireIsolated(){if(!window.crossOriginIsolated||typeof SharedArrayBuffer==="undefined")throw new Error("This browser session is not cross-origin isolated. ASTRA needs its Workspace COOP/COEP headers before local compilation can start.")}
async function loadCompiler(){
 requireIsolated();
 if(engine)return engine;
 if(enginePromise)return enginePromise;
 enginePromise=(async()=>{
  const [browser,clang,go,rust]=await Promise.all([
   import("https://cdn.jsdelivr.net/npm/@wasm-oj/browser@0.2.6/+esm"),
   import("https://cdn.jsdelivr.net/npm/@wasm-oj/toolchain-clang@0.2.0/+esm"),
   import("https://cdn.jsdelivr.net/npm/@wasm-oj/toolchain-go@0.2.0/+esm"),
   import("https://cdn.jsdelivr.net/npm/@wasm-oj/toolchain-rust@0.2.0/+esm")
  ]);
  if(typeof browser.createBrowserEngine!=="function"||typeof clang.browserSource!=="function"||typeof go.browserSource!=="function"||typeof rust.browserSource!=="function")throw new Error("The browser compiler packages loaded without their expected APIs.");
  const instance=await browser.createBrowserEngine({
   toolchains:[
    clang.browserSource("https://cdn.jsdelivr.net/npm/@wasm-oj/toolchain-clang@0.2.0/assets/"),
    go.browserSource("https://cdn.jsdelivr.net/npm/@wasm-oj/toolchain-go@0.2.0/assets/"),
    rust.browserSource("https://cdn.jsdelivr.net/npm/@wasm-oj/toolchain-rust@0.2.0/assets/")
   ],
   artifactCache:true
  });
  engine=instance;
  return instance;
 })().catch(error=>{enginePromise=null;throw error});
 return enginePromise;
}
function diagnosticsText(build){
 const lines=(build.diagnostics||[]).map(item=>{
  const where=[item.file,item.line,item.column].filter(v=>v!==undefined&&v!==null&&v!=="").join(":");
  return (where?where+": ":"")+(item.severity?item.severity.toUpperCase()+": ":"")+(item.message||"Compilation diagnostic");
 });
 return lines.join("\n");
}
async function runCompiled(language,source,output){
 if(active){output.textContent="Another ASTRA compiler job is already running. Wait for it to finish.";return}
 if(sizeOf(source)>MAX_SOURCE_BYTES){output.textContent="This source exceeds ASTRA's 256 KB per-run limit.";return}
 const config=COMPILED[language];
 active=true;
 try{
  output.textContent="Loading the browser-local "+config.label+" toolchain. First use downloads and caches compiler assets…";
  const compiler=await loadCompiler();
  output.textContent="Compiling "+config.label+" to WebAssembly locally…";
  const build=await compiler.compile({
   language:config.language,
   target:"wasip1",
   optimization:"release",
   entry:config.entry,
   files:{[config.entry]:source}
  });
  if(!build.success||!build.artifact){
   const diagnostics=diagnosticsText(build);
   output.textContent="Compilation failed.\n"+(diagnostics||build.stderr||"The compiler did not produce an executable.")+(build.stderr&&diagnostics?"\n"+build.stderr:"");
   return;
  }
  output.textContent="Running the compiled WebAssembly program in ASTRA's browser sandbox…";
  const result=await compiler.run(build.artifact,{stdin:""});
  const stdout=String(result.stdout||"");
  const stderr=String(result.stderr||"");
  output.textContent=(stdout||"").slice(0,MAX_OUTPUT_CHARS);
  if(stderr)appendOutput(output,(output.textContent?"\n":"")+stderr);
  if(!stdout&&!stderr)output.textContent="[ASTRA] Program completed with no output.";
  appendOutput(output,"\n[ASTRA] "+config.label+" compilation and local execution completed.");
 }catch(error){
  output.textContent="ASTRA local compiler error: "+(error&&error.message?error.message:String(error))+"\nYour source was not sent to a remote compilation service.";
 }finally{active=false}
}
async function runBash(source,output){
 if(!window.crossOriginIsolated||typeof SharedArrayBuffer==="undefined"){output.textContent="Bash requires cross-origin isolation. This browser session does not currently expose the required COOP/COEP headers.";return}
 if(sizeOf(source)>MAX_SOURCE_BYTES){output.textContent="This code is larger than the 256 KB browser-run limit.";return}
 let wasmer,sandbox;
 output.textContent="Loading the browser-local WebAssembly shell…";
 try{
  const module=await import("https://esm.sh/@wasmer/sdk@0.19.1/browser?bundle");
  wasmer=new module.Wasmer();
  output.textContent="Preparing Bash sandbox (first run downloads and caches its runtime)…";
  sandbox=await wasmer.sandboxes.create({packages:["wasmer/bash"],files:{"main.sh":source}});
  const result=await sandbox.command("bash",["/workspace/main.sh"]).run();
  output.textContent=result.text()||"[ASTRA] Bash execution completed with no output.";
  appendOutput(output,"\n[ASTRA] Bash execution completed.");
 }catch(error){output.textContent="Bash runtime error: "+(error&&error.message?error.message:String(error))}
 finally{try{if(sandbox)await sandbox.close()}catch(error){}try{if(wasmer)await wasmer.close()}catch(error){}}
}

async function runPowerShell(source,frame,output){
 if(sizeOf(source)>MAX_SOURCE_BYTES){output.textContent="This source exceeds ASTRA's 256 KB per-run limit.";return}
 const safe=String(source).split("</script").join("<"+String.fromCharCode(92)+"/script");
 const token="astra-pwsh-"+Date.now()+"-"+Math.random().toString(36).slice(2);
 const listener=event=>{
  if(event.source!==frame.contentWindow||event.data?.token!==token)return;
  if(event.data.type==="output")output.textContent=String(event.data.text).slice(0,MAX_OUTPUT_CHARS);
  if(event.data.type==="error")output.textContent="PowerShell runtime error: "+String(event.data.text);
 };
 if(window.astraPowerShellListener)window.removeEventListener("message",window.astraPowerShellListener);
 window.astraPowerShellListener=listener;window.addEventListener("message",listener);
 frame.hidden=false;
 frame.srcdoc="<!doctype html><html><head><meta charset='utf-8'><meta name='referrer' content='no-referrer'></head><body><pre id='result'>Starting browser PowerShell runtime…</pre><script>const token="+JSON.stringify(token)+";const report=()=>parent.postMessage({token,type:'output',text:document.body.innerText},'*');new MutationObserver(report).observe(document.body,{childList:true,subtree:true,characterData:true});window.addEventListener('error',e=>parent.postMessage({token,type:'error',text:e.message},'*'));</script><script type='pwsh'>"+safe+"</script><script type='module' src='https://ayanmullick.github.io/PSWasm/app.js'></script></body></html>";
 output.textContent="Starting PSWasm browser runtime. It supports a browser-safe PowerShell subset; scripts stay in this tab.";
}

function run(language,source,frame,output){
 if(language==="powershell"){runPowerShell(source,frame,output);return true}
 if(language==="shell"){runBash(source,output);return true}
 if(Object.prototype.hasOwnProperty.call(COMPILED,language)){runCompiled(language,source,output);return true}
 return false;
}
window.addEventListener("pagehide",()=>{try{if(engine)engine.dispose()}catch(error){}engine=null;enginePromise=null});
window.AstraWorkspaceRuntimes=Object.freeze({run,capabilities:Object.freeze({
 shell:{status:"browser-wasm",localSource:true,networkAccess:false},
 c:{status:"browser-wasm",localSource:true,networkAccess:false},
 cpp:{status:"browser-wasm",localSource:true,networkAccess:false},
 go:{status:"browser-wasm",localSource:true,networkAccess:false},
 rust:{status:"browser-wasm",localSource:true,networkAccess:false},
 powershell:{status:"browser-subset",localSource:true,networkAccess:false,engine:"PSWasm"}
})});
})();