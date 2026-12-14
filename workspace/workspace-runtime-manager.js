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


function astraInterpret(source,language){
 const env=Object.create(null),lines=String(source).replace(/\r/g,"").split("\n");let wrappers=0;const kept=[];
 for(const line of lines){const t=line.trim();if(!t||/^(\/\/|#)/.test(t)||/^(using|import)\s+/.test(t)||/^package\s+[\w.]+;?$/.test(t))continue;
 if(/^(public\s+)?(abstract\s+)?class\s+\w+.*\{$/.test(t)||/^(public\s+)?struct\s+\w+.*\{$/.test(t)||/^enum\s+\w+.*\{$/.test(t)||/^(?:(?:public|private|protected|static|final|override|internal)\s+)*(?:static\s+)?(?:void|fun)\s+main\s*\([^)]*\)\s*\{$/i.test(t)||/^(?:void\s+)?main\s*\(\s*\)\s*\{$/i.test(t)){wrappers++;continue}kept.push(line)}
 for(let n=0;n<wrappers;n++){for(let i=kept.length-1;i>=0;i--)if(kept[i].trim()==="}"){kept.splice(i,1);break}}
 let text=kept.join("\n");
 if(language==="csharp")text=text.replace(/\$"([^"\n]*)"/g,(_,v)=>'"'+v.replace(/\{([^}]+)\}/g,"$"+ "$1")+'"');
 if(language==="kotlin"||language==="dart")text=text.replace(/"([^"\n]*)"/g,(_,v)=>'"'+v+'"');
 if(language==="swift")text=text.replace(/"([^"\n]*)"/g,(_,v)=>'"'+v.replace(/\\\(([^)]+)\)/g,"$"+ "$1")+'"');
 if(language==="powershell")text=text.replace(/\$true\b/gi,"true").replace(/\$false\b/gi,"false").replace(/\$null\b/gi,"null").replace(/(["'])(.*?)\1/g,(a,q,v)=>'"'+v.replace(/\$([A-Za-z_]\w*)/g,"$"+ "$1")+'"');
 const ts=[];let i=0;
 while(i<text.length){const c=text[i];if(/\s/.test(c)){if(c==="\n"||c===";")ts.push({t:";"});i++;continue}
 if(c==="/"&&text[i+1]==="/"){while(i<text.length&&text[i]!=="\n")i++;continue}
 if(c==="/"&&text[i+1]==="*"){i+=2;while(i<text.length&&!(text[i]==="*"&&text[i+1]==="/"))i++;i+=2;continue}
 if(c==='"'||c==="'"){const q=c;i++;let v="";while(i<text.length&&text[i]!==q){if(text[i]==="\\"&&i+1<text.length){const z=text[i+1];v+=z==="n"?"\n":z==="t"?"\t":z;i+=2}else v+=text[i++]}if(text[i]!==q)throw Error("Unclosed string");i++;ts.push({t:"str",v});continue}
 if(/[0-9]/.test(c)){let j=i+1;while(j<text.length&&/[0-9.]/.test(text[j]))j++;ts.push({t:"num",v:Number(text.slice(i,j))});i=j;continue}
 if(c==="$"&&/[A-Za-z_]/.test(text[i+1]||""))i++;
 if(/[A-Za-z_]/.test(text[i])){let j=i+1;while(j<text.length&&/[A-Za-z0-9_]/.test(text[j]))j++;ts.push({t:"id",v:text.slice(i,j)});i=j;continue}
 const two=text.slice(i,i+2);if(["==","!=","<=",">=","&&","||"].includes(two)){ts.push({t:two});i+=2;continue}
 if("+-*/%(){}=<>!,.:".includes(c)){ts.push({t:c});i++;continue}throw Error("Unsupported character "+c)}
 ts.push({t:"eof"});let p=0,steps=0,out="";
 const peek=()=>ts[p],eat=t=>peek().t===t?(p++,true):false,need=t=>{if(!eat(t))throw Error("Expected "+t+" near token "+p)};
 const str=v=>v.replace(/\$([A-Za-z_]\w*)/g,(_,k)=>env[k]===undefined?"":String(env[k])).replace(/\{([A-Za-z_]\w*)\}/g,(_,k)=>env[k]===undefined?"":String(env[k]));
 const primary=()=>{const x=ts[p++];if(x.t==="num")return x.v;if(x.t==="str")return str(x.v);if(x.t==="("){const v=expr();need(")");return v}if(x.t==="-"||x.t==="!"){const v=primary();return x.t==="-"?-Number(v):!v}if(x.t==="id"){if(x.v==="true"||x.v==="True")return true;if(x.v==="false"||x.v==="False")return false;if(x.v==="null"||x.v==="nil"||x.v==="None")return null;if(!(x.v in env))throw Error("Undefined variable: "+x.v);return env[x.v]}throw Error("Expected expression near token "+(p-1))};
 const prec={"||":1,"&&":2,"==":3,"!=":3,"<":4,">":4,"<=":4,">=":4,"+":5,"-":5,"*":6,"/":6,"%":6};
 function expr(min=0){let a=primary();while((prec[peek().t]||0)>min){const op=ts[p++].t,b=expr(prec[op]);if(op==="+")a=typeof a==="string"||typeof b==="string"?String(a)+String(b):Number(a)+Number(b);else if(op==="-")a=Number(a)-Number(b);else if(op==="*")a=Number(a)*Number(b);else if(op==="/")a=Number(a)/Number(b);else if(op==="%")a=Number(a)%Number(b);else if(op==="==")a=a===b;else if(op==="!=")a=a!==b;else if(op==="<")a=a<b;else if(op===">")a=a>b;else if(op==="<=")a=a<=b;else if(op===">=")a=a>=b;else if(op==="&&")a=a&&b;else if(op==="||")a=a||b}return a}
 function skipBlock(){need("{");let d=1;while(d&&peek().t!=="eof"){const t=ts[p++].t;if(t==="{")d++;if(t==="}")d--}}
 function block(){need("{");while(peek().t!=="}"&&peek().t!=="eof")stmt();need("}")}
 function stmt(){if(++steps>10000)throw Error("Execution limit reached (10,000 statements).");while(eat(";")){}if(eat("{")){p--;block();return}if(peek().t==="eof"||peek().t==="}")return;
 if(eat("if")){need("(");const cond=expr();need(")");if(cond)block();else skipBlock();if(eat("else")){if(cond)skipBlock();else if(peek().t==="if")stmt();else block()}return}
 if(eat("while")){need("(");expr();need(")");skipBlock();throw Error("Loops are not supported in this Mini Runtime yet; use a full compiler for loops.")}
 if(["let","var","val","const","final"].includes(peek().v)){p++;const name=ts[p++];if(name.t!=="id")throw Error("Expected variable name");if(eat(":")){if(peek().t==="id")p++;if(eat("<")){while(peek().t!==">"&&peek().t!=="eof")p++;eat(">")}eat("?")}need("=");env[name.v]=expr();eat(";");return}
 if(peek().t==="id"&&ts[p+1]?.t==="id"&&["int","double","float","long","short","byte","bool","boolean","String","string","char","dynamic","num"].includes(peek().v)){p++;const name=ts[p++];need("=");env[name.v]=expr();eat(";");return}
 if(peek().t==="id"&&ts[p+1]?.t==="="){const name=ts[p++].v;p++;env[name]=expr();eat(";");return}
 if(peek().t==="id"&&["print","println","__out","WriteLine","Write","Write-Output","Write-Host","echo"].includes(peek().v)){p++;eat(".");if(eat("(")){const v=expr();need(")");out+=String(v??"null")+"\n"}else out+=String(expr()??"null")+"\n";eat(";");return}
 throw Error("Unsupported statement near token "+p+". Supported: variables, arithmetic, output, and if/else.")}
 while(peek().t!=="eof")stmt();return out.slice(0,65536)
}
async function runMini(language,source,frame,output){
 if(sizeOf(source)>MAX_SOURCE_BYTES){output.textContent="Source exceeds ASTRA's 256 KB per-run limit.";return}
 const token="astra-mini-"+Date.now()+"-"+Math.random().toString(36).slice(2);
 const handler=event=>{if(event.source!==frame.contentWindow||event.data?.token!==token)return;if(event.data.type==="done"){output.textContent=String(event.data.output||"[ASTRA] Program completed with no output.").slice(0,MAX_OUTPUT_CHARS);window.removeEventListener("message",handler)}if(event.data.type==="error"){output.textContent="ASTRA Mini Runtime: "+String(event.data.message||"Execution failed");window.removeEventListener("message",handler)}};
 if(window.astraMiniHandler)window.removeEventListener("message",window.astraMiniHandler);window.astraMiniHandler=handler;window.addEventListener("message",handler);frame.hidden=false;
 const code="(function(){const token="+JSON.stringify(token)+";try{const output=("+astraInterpret.toString()+")("+JSON.stringify(String(source))+","+JSON.stringify(language)+");parent.postMessage({token,type:'done',output},'*')}catch(e){parent.postMessage({token,type:'error',message:e&&e.message||String(e)},'*')}})();";
 frame.srcdoc="<!doctype html><meta charset='utf-8'><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; style-src 'none'; form-action 'none'; base-uri 'none'\"><script>"+code.replace(/<\/script/gi,"<\\/script")+"</script>";
 output.textContent="Running "+language+" in ASTRA's AST-based local Mini Interpreter…";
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