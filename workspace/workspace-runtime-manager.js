(function(){
"use strict";
const MAX_SOURCE_BYTES=256*1024;
let wasmerPromise=null;
function sourceSize(value){return new TextEncoder().encode(value).length}
function escapeScriptJson(value){return JSON.stringify(value).replace(/</g,"\\u003c").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029")}
function runBash(source,frame,output){
 if(!window.crossOriginIsolated||typeof SharedArrayBuffer==="undefined"){
  output.textContent="Bash needs the isolated browser runtime. This Workspace route must be served with COOP: same-origin and COEP: require-corp; this browser session has not confirmed that support.";
  return;
 }
 if(sourceSize(source)>MAX_SOURCE_BYTES){output.textContent="This code is larger than the 256 KB browser-run limit.";return}
 const token="astra-bash-"+Date.now()+"-"+Math.random().toString(36).slice(2);
 const sourceJSON=escapeScriptJson(source);
 const handler=function(event){
  if(event.source!==frame.contentWindow||!event.data||event.data.token!==token)return;
  if(event.data.type==="done"){window.removeEventListener("message",handler);return}
  output.textContent+=(output.textContent?"\\n":"")+String(event.data.text||"");
 };
 window.addEventListener("message",handler);
 frame.hidden=false;
 const policy="<meta http-equiv=\\"Content-Security-Policy\\" content=\\"default-src 'none'; script-src 'unsafe-inline' https://esm.sh 'wasm-unsafe-eval'; connect-src https:; worker-src blob: https:; style-src 'unsafe-inline'\\">";
 frame.srcdoc="<!doctype html><html><head>"+policy+"</head><body><script type=\\"module\\">"+
 "const token="+JSON.stringify(token)+";const send=(type,text)=>parent.postMessage({token,type,text:String(text??'')},'*');"+
 "let wasmer,sandbox;try{send('log','Loading the browser-local WebAssembly shell…');"+
 "const module=await import('https://esm.sh/@wasmer/sdk@0.19.1/browser?bundle');"+
 "wasmer=new module.Wasmer();send('log','Preparing the Bash sandbox (first run downloads and caches its runtime)…');"+
 "sandbox=await wasmer.sandboxes.create({packages:['wasmer/bash'],files:{'main.sh':"+sourceJSON+"}});"+
 "const result=await sandbox.command('bash',['/workspace/main.sh']).run();"+
 "const text=result.text();if(text)send('log',text);send('log','[ASTRA] Bash execution completed.');"+
 "}catch(error){send('error',error&&error.message?error.message:String(error));}finally{try{if(sandbox)await sandbox.close();}catch(e){}try{if(wasmer)await wasmer.close();}catch(e){}send('done','');}"+
 "<\\/script></body></html>";
 output.textContent="Starting Bash in a browser-local WebAssembly sandbox…";
}
function run(language,source,frame,output){
 if(language==="shell"){runBash(source,frame,output);return true}
 return false;
}
window.AstraWorkspaceRuntimes=Object.freeze({run,capabilities:Object.freeze({shell:{status:"browser-wasm",localSource:true,networkAccess:false}})});
})();