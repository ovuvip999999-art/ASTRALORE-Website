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


function translateMini(language,source){
 let s=String(source).replace(/\r/g,"");
 if(language==="powershell"){
  s=s.replace(/^\s*#.*$/gm,"");
  s=s.replace(/\x22([^\x22]*)\x22/g,(_,body)=>"`"+body.replace(/\$([A-Za-z_]\w*)/g,"${$1}")+"`");
  s=s.replace(/\$true\b/gi,"true").replace(/\$false\b/gi,"false").replace(/\$null\b/gi,"null");
  s=s.replace(/^\s*\$([A-Za-z_]\w*)\s*=\s*(.+?)\s*;?\s*$/gm,"let $1 = $2;");
  s=s.replace(/\$([A-Za-z_]\w*)/g,"$1");
  s=s.replace(/^\s*(?:Write-Output|Write-Host|echo)\s+(.+?)\s*;?\s*$/gmi,"__out($1);");
 }else{
  if(language==="csharp")s=s.replace(/\$\x22([^\x22]*)\x22/g,(_,body)=>"`"+body.replace(/\{([^}]+)\}/g,"${$1}")+"`");
  if(language==="kotlin"||language==="dart")s=s.replace(/\x22([^\x22]*)\x22/g,(_,body)=>"`"+body.replace(/\$([A-Za-z_]\w*)/g,"${$1}")+"`");
  if(language==="swift")s=s.replace(/\x22([^\x22]*)\x22/g,(_,body)=>"`"+body.replace(/\\\(([^)]+)\)/g,"${$1}")+"`");
  s=s.replace(/^\s*(?:using|import)\s+[^;]+;?\s*$/gm,"");
  s=s.replace(/^\s*package\s+[\w.]+\s*;?\s*$/gm,"");
  s=s.replace(/^\s*(?:public\s+)?(?:class|struct|enum)\s+\w+[^{]*\{\s*$/gm,"");
  s=s.replace(/^\s*(?:(?:public|private|protected|static|final|override|internal)\s+)*(?:static\s+)?(?:void|fun)\s+main\s*\([^)]*\)\s*\{\s*$/gmi,"");
  s=s.replace(/^\s*}\s*$/gm,"");
  s=s.replace(/\bSystem\.out\.println\s*\(/g,"__out(").replace(/\bSystem\.out\.print\s*\(/g,"__out(");
  s=s.replace(/\bConsole\.WriteLine\s*\(/g,"__out(").replace(/\bConsole\.Write\s*\(/g,"__out(");
  s=s.replace(/\bprintln\s*\(/g,"__out(").replace(/\bprint\s*\(/g,"__out(");
  s=s.replace(/\b(?:var|val|let|final|const|int|double|float|long|short|byte|bool|boolean|String|string|char|dynamic|num)\s+([A-Za-z_]\w*)\s*(?::\s*[A-Za-z_][\w<>?]*)?\s*=/g,"let $1 =");
  s=s.replace(/\b(?:public|private|protected|static)\s+/g,"");
  s=s.replace(/;\s*$/gm,";");
 }
 if(language==="powershell"){
  s=s.replace(/(["'])(.*?)\1/g,(all,q,body)=>q+body.replace(/\$([A-Za-z_]\w*)/g,"' + ($1) + '")+q);
 }
 s=s.replace(/^\s*\/\/.*$/gm,"").trim();
 if(/\b(?:while|for|foreach|do|function|class|eval|import|require|fetch|XMLHttpRequest|WebSocket|Worker|document|localStorage|parent|top|window|globalThis|this|self|navigator|location|postMessage|setTimeout|setInterval|process|constructor|prototype)\b/i.test(s))
  throw new Error("ASTRA Mini Runtime blocks loops, function declarations and browser/network APIs in this starter runtime.");
 if(!s)throw new Error("No executable statements found.");
 return s;
}
async function runMini(language,source,frame,output){
 if(sizeOf(source)>MAX_SOURCE_BYTES){output.textContent="Source exceeds ASTRA's 256 KB per-run limit.";return}
 let program;
 try{program=translateMini(language,source)}catch(error){output.textContent="ASTRA Mini Runtime: "+error.message;return}
 const token="astra-mini-"+Date.now()+"-"+Math.random().toString(36).slice(2);
 const handler=event=>{
  if(event.source!==frame.contentWindow||event.data?.token!==token)return;
  if(event.data.type==="done"){output.textContent=String(event.data.output||"[ASTRA] Program completed with no output.").slice(0,MAX_OUTPUT_CHARS);window.removeEventListener("message",handler)}
  if(event.data.type==="error"){output.textContent="ASTRA Mini Runtime error: "+String(event.data.message||"Execution failed");window.removeEventListener("message",handler)}
 };
 if(window.astraMiniHandler)window.removeEventListener("message",window.astraMiniHandler);
 window.astraMiniHandler=handler;window.addEventListener("message",handler);
 frame.hidden=false;
 const code="(function(){const token="+JSON.stringify(token)+";let out='';const __out=(v)=>{out+=String(v===undefined?'':v)+'\\n';if(out.length>65536)out=out.slice(0,65536)};try{(function(){"+program+"})();parent.postMessage({token,type:'done',output:out},'*')}catch(e){parent.postMessage({token,type:'error',message:e&&e.message||String(e)},'*')}})();";
 const safeCode=code.replace(/<\/script/gi,"<\\/script");
 frame.srcdoc="<!doctype html><meta charset='utf-8'><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; style-src 'none'; form-action 'none'; base-uri 'none'\"><script>"+safeCode+"</script>";
 output.textContent="Running "+language+" with ASTRA Mini Runtime (local starter subset)…";
}

function run(language,source,frame,output){
 if(["csharp","java","kotlin","swift","dart","powershell"].includes(language)){runMini(language,source,frame,output);return true}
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
 csharp:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 java:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 kotlin:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 swift:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 dart:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 powershell:{status:"astra-mini-subset",localSource:true,networkAccess:false}
})});
})();