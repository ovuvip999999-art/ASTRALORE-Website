(function(){
"use strict";
const MAX_SOURCE_BYTES=256*1024;
function sourceSize(value){return new TextEncoder().encode(value).length}
async function runBash(source,output){
 if(!window.crossOriginIsolated||typeof SharedArrayBuffer==="undefined"){
  output.textContent="Bash requires cross-origin isolation. This browser session does not currently expose the required COOP/COEP headers.";
  return;
 }
 if(sourceSize(source)>MAX_SOURCE_BYTES){output.textContent="This code is larger than the 256 KB browser-run limit.";return}
 let wasmer,sandbox;
 output.textContent="Loading the browser-local WebAssembly shell…";
 try{
  const module=await import("https://esm.sh/@wasmer/sdk@0.19.1/browser?bundle");
  wasmer=new module.Wasmer();
  output.textContent="Preparing Bash sandbox (first run downloads and caches its runtime)…";
  sandbox=await wasmer.sandboxes.create({packages:["wasmer/bash"],files:{"main.sh":source}});
  const result=await sandbox.command("bash",["/workspace/main.sh"]).run();
  output.textContent=result.text()||"[ASTRA] Bash execution completed with no output.";
  output.textContent+="\n[ASTRA] Bash execution completed.";
 }catch(error){
  output.textContent="Bash runtime error: "+(error&&error.message?error.message:String(error));
 }finally{
  try{if(sandbox)await sandbox.close()}catch(error){}
  try{if(wasmer)await wasmer.close()}catch(error){}
 }
}
function run(language,source,frame,output){
 if(language==="shell"){runBash(source,output);return true}
 return false;
}
window.AstraWorkspaceRuntimes=Object.freeze({run,capabilities:Object.freeze({shell:{status:"browser-wasm",localSource:true,networkAccess:false}})});
})();