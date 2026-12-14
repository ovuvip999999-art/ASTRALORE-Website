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
let csharpCompilerPromise=null,csharpCompiler=null,csharpActive=false;
const runtimeBaseUrl=(()=>{const current=document.currentScript&&document.currentScript.src;return new URL('.',current||window.location.href)})();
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
async function loadCSharpCompiler(output){
 if(csharpCompiler)return csharpCompiler;
 if(csharpCompilerPromise)return csharpCompilerPromise;
 csharpCompilerPromise=(async()=>{
  const moduleUrl=new URL("./compilers/csharp/src/browser.js",runtimeBaseUrl).href;
  const baseUrl=new URL("./compilers/csharp/dist/",runtimeBaseUrl).href;
  output.textContent="Loading ASTRA's bundled Roslyn C# compiler and .NET WebAssembly runtime…";
  const module=await import(moduleUrl);
  if(typeof module.createRoslyn!=="function")throw new Error("The bundled Roslyn compiler module is missing createRoslyn().");
  const compiler=await module.createRoslyn({baseUrl,worker:true,startupTimeoutMs:300000,timeoutMs:30000,
   onEvent:event=>{if(!event)return;if(event.type==="progress"&&event.message)output.textContent="[ASTRA C#] "+event.message}
  });
  csharpCompiler=compiler;return compiler;
 })().catch(error=>{csharpCompilerPromise=null;throw error});
 return csharpCompilerPromise;
}
function csharpDiagnostics(result){
 const list=result&&Array.isArray(result.diagnostics)?result.diagnostics:[];
 return list.map(item=>{const path=item.path||item.file||"Program.cs",line=item.startLine||item.line||1,column=item.startColumn||item.column||1;return path+":"+line+":"+column+" "+String(item.severity||"error").toUpperCase()+" "+(item.id?item.id+" ":"")+(item.message||"Compilation diagnostic")}).join("\n");
}
async function runCSharpRoslyn(source,output){
 if(csharpActive){output.textContent="An ASTRA C# compiler job is already running.";return}
 if(sizeOf(source)>MAX_SOURCE_BYTES){output.textContent="This C# source exceeds ASTRA's 256 KB per-run limit.";return}
 csharpActive=true;
 try{
  const compiler=await loadCSharpCompiler(output);
  output.textContent="Compiling C# with Microsoft Roslyn locally to real managed IL, then WebAssembly…";
  const build=await compiler.compileToWasm(source,{outputKind:"console",optimization:"release",emitPdb:false,deterministic:true});
  if(!build||!build.success||!build.artifact){
   const diagnostics=csharpDiagnostics(build&&build.assembly||build),detail=build&&build.error&&build.error.message;
   output.textContent="C# compilation did not produce a runnable WebAssembly artifact.\n"+(diagnostics||detail||"The compiler returned no executable artifact.")+
    (build&&build.stage==="wasm"?"\nThe C# source compiled, but this program uses features not yet supported by ASTRA's browser-local WebAssembly backend.":"");
   return;
  }
  output.textContent="Running the compiled C# WebAssembly program inside ASTRA's local compiler worker…";
  const result=await compiler.run(build.artifact,{backend:"native-wasm",timeoutMs:30000,maxInstructions:10000000,args:[]});
  const stdout=String(result&&result.stdout||""),stderr=String(result&&result.stderr||"");
  output.textContent=stdout.slice(0,MAX_OUTPUT_CHARS);
  if(stderr)appendOutput(output,(output.textContent?"\n":"")+stderr);
  if(result&&!result.success&&result.error&&result.error.message)appendOutput(output,"\n[ASTRA C#] "+result.error.message);
  if(!stdout&&!stderr&&(!result||result.success))output.textContent="[ASTRA] C# program completed with no output.";
  appendOutput(output,"\n[ASTRA] Compiled with Microsoft Roslyn and executed locally using WebAssembly.");
 }catch(error){
  output.textContent="ASTRA C# compiler unavailable or failed: "+(error&&error.message?error.message:String(error))+
   "\nThe source was not sent to a remote compiler. The Mini interpreter remains available as a separate fallback.";
 }finally{csharpActive=false}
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
 const env=Object.create(null),functions=Object.create(null),classes=Object.create(null),lines=String(source).replace(/\r/g,"").split("\n");let wrappers=0;const kept=[];
 for(const line of lines){const t=line.trim();if(!t||/^(\/\/|#)/.test(t)||/^(using|import)\s+/.test(t)||/^package\s+[\w.]+;?$/.test(t))continue;
 if(/^(?:(?:public|private|protected|static|final|override|internal)\\s+)*(?:static\\s+)?(?:void|fun)\\s+main\\s*\\([^)]*\\)\\s*\\{$/i.test(t)||/^(?:void\\s+)?main\\s*\\(\\s*\\)\\s*\\{$/i.test(t)){wrappers++;continue}kept.push(line)}
 for(let n=0;n<wrappers;n++){for(let i=kept.length-1;i>=0;i--)if(kept[i].trim()==="}"){kept.splice(i,1);break}}
 const psFunctionNames=language==="powershell"?kept.map(line=>{const m=line.match(/^\s*function\s+([A-Za-z_]\w*(?:-[A-Za-z_]\w*)+)\s*\(/i);return m&&m[1]}).filter(Boolean):[];const psLines=kept.map(line=>psFunctionNames.reduce((value,name)=>value.replace(new RegExp(name,"gi"),name.replace(/-/g,"_")),line)); const normalized=psLines.map(line=>{const t=line.trim();let m;
  if((m=t.match(/^(?:public|private|protected|internal)?\s*(?:static\s+)?(?:fun|func)\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?::\s*[A-Za-z_][\w<>.?\[\]]*|->\s*[A-Za-z_][\w<>.?\[\]]*)?\s*\{$/)))return "function "+m[1]+"("+m[2].split(",").map(x=>x.trim().replace(/^_\s*/,"").replace(/\s*:\s*[A-Za-z_][\w<>.?\[\]]*$/,"").replace(/^[A-Za-z_][\w<>.?\[\]]*\s+/,"").replace(/^\$/,"")).join(",")+") {";
  if((m=t.match(/^(?:public|private|protected|internal)?\s*(?:static\s+)?(?:[A-Za-z_][\w<>.?\[\]]*\s+)+([A-Za-z_]\w*)\s*\((.*)\)\s*\{$/)))return "function "+m[1]+"("+m[2].split(",").map(x=>x.trim().replace(/^[A-Za-z_][\w<>.?\[\]]*\s+/,"").replace(/^\$/,"")).join(",")+") {";
  if((m=t.match(/^function\s+([A-Za-z_]\w*)\s*\((.*)\)\s*\{$/i)))return "function "+m[1]+"("+m[2].split(",").map(x=>x.trim().replace(/^\$/,"")).join(",")+") {";
  return line;});
 let text=normalized.join("\n");
text=text.replace(/\bself\./g,"this.").replace(/\bSystem\.out\.println\b/g,"print").replace(/\bSystem\.out\.print\b/g,"print").replace(/\bConsole\.WriteLine\b/g,"print").replace(/\bConsole\.Write\b/g,"print");
 text=text.replace(/\bWrite-Output\b/gi,"print").replace(/\bWrite-Host\b/gi,"print").replace(/\bprintln\b/g,"print");
  text=text.replace(/\b(?:listOf|arrayOf)\s*\(([^()]*)\)/g,"[$1]");
 text=text.replace(/@\(([^()]*)\)/g,"[$1]").replace(/\bnew\s+/g,"");
 text=text.replace(/\$"([^"\n]*)"/g,(_,v)=>'"'+v.replace(/\{([^}]+)\}/g,(_,e)=>"$"+e)+'"');
 text=text.replace(/"([^"\n]*)"/g,(_,v)=>'"'+v.replace(/\\\(([^)]+)\)/g,(_,e)=>"$"+e)+'"');
 if(language==="csharp")text=text.replace(/\$"([^"\n]*)"/g,(_,v)=>'"'+v.replace(/\{([^}]+)\}/g,"$"+ "$1")+'"');
 if(language==="kotlin"||language==="dart")text=text.replace(/"([^"\n]*)"/g,(_,v)=>'"'+v+'"');
 if(language==="swift")text=text.replace(/"([^"\n]*)"/g,(_,v)=>'"'+v.replace(/\\\(([^)]+)\)/g,"$"+ "$1")+'"');
 if(language==="powershell")text=text.replace(/\$true\b/gi,"true").replace(/\$false\b/gi,"false").replace(/\$null\b/gi,"null").replace(/(["'])(.*?)\1/g,(a,q,v)=>'"'+v.replace(/\$([A-Za-z_]\w*)/g,(_,name)=>"$"+name)+'"');
 let ts=[];let i=0;
 while(i<text.length){const c=text[i];if(/\s/.test(c)){if(c==="\n"||c===";")ts.push({t:";"});i++;continue}
 if(c==="/"&&text[i+1]==="/"){while(i<text.length&&text[i]!=="\n")i++;continue}
 if(c==="/"&&text[i+1]==="*"){i+=2;while(i<text.length&&!(text[i]==="*"&&text[i+1]==="/"))i++;i+=2;continue}
 if(c==='"'||c==="'"){const q=c;i++;let v="";while(i<text.length&&text[i]!==q){if(text[i]==="\\"&&i+1<text.length){const z=text[i+1];v+=z==="n"?"\n":z==="t"?"\t":z;i+=2}else v+=text[i++]}if(text[i]!==q)throw Error("Unclosed string");i++;ts.push({t:"str",v});continue}
 if(/[0-9]/.test(c)){let j=i+1;while(j<text.length&&/[0-9.]/.test(text[j]))j++;ts.push({t:"num",v:Number(text.slice(i,j))});i=j;continue}
 if(c==="$"&&/[A-Za-z_]/.test(text[i+1]||""))i++;
 if(/[A-Za-z_]/.test(text[i])){let j=i+1;while(j<text.length&&/[A-Za-z0-9_]/.test(text[j]))j++;const word=text.slice(i,j);ts.push({t:["if","else","while","for","in","foreach","function","return","class","try","catch","finally","throw"].includes(word)?word:"id",v:word});i=j;continue}
 const two=text.slice(i,i+2);if(["==","!=","<=",">=","&&","||","++","--","+=","-=","->"].includes(two)){ts.push({t:two});i+=2;continue}
 if("+-*/%(){}[]=<>!,.:;".includes(c)){ts.push({t:c});i++;continue}throw Error("Unsupported character "+c)}
 ts.push({t:"eof"});let p=0,steps=0,out="",callDepth=0;
 const peek=()=>ts[p],eat=t=>peek().t===t?(p++,true):false,need=t=>{if(!eat(t))throw Error("Expected "+t+" near token "+p)};
 const str=v=>v.replace(/\$([A-Za-z_]\w*)/g,(_,k)=>env[k]===undefined?"":String(env[k])).replace(/\{([A-Za-z_]\w*)\}/g,(_,k)=>env[k]===undefined?"":String(env[k]));
 const callFunction=(name,args)=>{
  if(name==="len"||name==="length")return args[0]?.length??0;
  if(name==="range"){const n=Math.max(0,Math.min(1000,Number(args[0])||0));return Array.from({length:n},(_,i)=>i)}
  if(name==="str"||name==="toString")return String(args[0]??"null");
  if(name==="int"||name==="float"||name==="double"||name==="Number")return Number(args[0]);
  if(name==="bool"||name==="Boolean")return !!args[0];
  if(name==="abs")return Math.abs(Number(args[0]));
  if(name==="sqrt")return Math.sqrt(Number(args[0]));
  if(name==="pow")return Math.pow(Number(args[0]),Number(args[1]));
  if(name==="round")return Math.round(Number(args[0]));
  if(name==="floor")return Math.floor(Number(args[0]));
  if(name==="ceil")return Math.ceil(Number(args[0]));
  if(name==="log")return Math.log(Number(args[0]));
  if(name==="exp")return Math.exp(Number(args[0]));
  if(name==="sin")return Math.sin(Number(args[0]));
  if(name==="cos")return Math.cos(Number(args[0]));
  if(name==="tan")return Math.tan(Number(args[0]));
  if(name==="clamp")return Math.min(Number(args[2]),Math.max(Number(args[1]),Number(args[0])));
  if(name==="isArray")return Array.isArray(args[0]);
  if(name==="isString")return typeof args[0]==="string";
  if(name==="isNumber")return typeof args[0]==="number"&&!Number.isNaN(args[0]);
  if(name==="isBoolean")return typeof args[0]==="boolean";
  if(name==="isNull")return args[0]===null||args[0]===undefined;
  if(name==="typeOf")return args[0]===null?"null":Array.isArray(args[0])?"array":typeof args[0];
  if(name==="parseInt")return Number.parseInt(args[0],args[1]||10);
  if(name==="parseFloat")return Number.parseFloat(args[0]);
  if(name==="min")return Math.min(...args.map(Number));
  if(name==="max")return Math.max(...args.map(Number));
  if(name==="sum")return (args[0]||[]).reduce((a,b)=>a+Number(b),0);
  if(name==="Unknown")throw Error("Unknown function");
  const fn=functions[name];if(!fn)throw Error("Unknown function: "+name);
  if(args.length!==fn.params.length)throw Error("Function "+name+" expects "+fn.params.length+" argument(s), received "+args.length+".");
  if(fn.depth>=50)throw Error("Function call depth limit reached (50).");
  const saved=Object.assign(Object.create(null),env);for(const k of Object.keys(env))delete env[k];fn.params.forEach((key,i)=>env[key]=args[i]);
  const oldTs=ts,oldP=p;let result=null;fn.depth++;try{ts=fn.body;p=0;while(peek().t!=="eof")stmt()}catch(e){if(e&&e.astraReturn)result=e.value;else throw e}finally{for(const k of Object.keys(env))delete env[k];Object.assign(env,saved);ts=oldTs;p=oldP;fn.depth--}return result
 };
 const primary=()=>{
  let value;const x=ts[p++];
  if(x.t==="["){value=[];while(peek().t!=="]"&&peek().t!=="eof"){value.push(expr());if(!eat(","))break}need("]")}
  else if(x.t==="{"){value=Object.create(null);while(peek().t!=="}"&&peek().t!=="eof"){const key=ts[p++];if(key.t!=="id"&&key.t!=="str")throw Error("Object keys must be names or strings");need(":");value[key.v]=expr();if(!eat(","))break}need("}")}
  else if(x.t==="num")value=x.v;
  else if(x.t==="str")value=str(x.v);
  else if(x.t==="("){value=expr();need(")")}
  else if(x.t==="-"||x.t==="!"){const v=primary();return x.t==="-"?-Number(v):!v}
  else if(x.t==="id"){
   if(x.v==="PI")value=Math.PI;
   else if(x.v==="E")value=Math.E;
   else if(x.v==="true"||x.v==="True")value=true;
   else if(x.v==="false"||x.v==="False")value=false;
   else if(x.v==="null"||x.v==="nil"||x.v==="None")value=null;
   else if(classes[x.v]){const args=[];if(eat("(")){while(peek().t!==")"&&peek().t!=="eof"){args.push(expr());if(!eat(","))break}need(")")}const spec=classes[x.v],instance=Object.create(null);instance.__class=x.v;{const chain=[];let current=spec,guard=0;while(current&&guard++<20){chain.unshift(current);current=current.parent?classes[current.parent]:null}for(const item of chain)for(const [k,v] of item.fields)instance[k]=v}const ctor=resolveConstructor(x.v);if(ctor)invokeBody(ctor.body,ctor.params,args,instance);else if(spec.primaryParams.length){if(args.length!==spec.primaryParams.length)throw Error("Class "+x.v+" expects "+spec.primaryParams.length+" constructor argument(s)");spec.primaryParams.forEach((key,i)=>instance[key]=args[i])}else if(args.length)throw Error("Class "+x.v+" has no constructor accepting arguments");value=instance}
   else if(eat("(")){const args=[];while(peek().t!==")"&&peek().t!=="eof"){args.push(expr());if(!eat(","))break}need(")");value=callFunction(x.v,args)}
   else {if(!(x.v in env))throw Error("Undefined variable: "+x.v);value=env[x.v]}
  }else throw Error("Expected expression near token "+(p-1));
  while(true){
   if(eat("[")){const index=expr();need("]");if(value==null)throw Error("Cannot index null");value=value[index];continue}
   if(eat(".")){const prop=ts[p++];if(prop.t!=="id")throw Error("Expected property name");if(eat("(")){const args=[];while(peek().t!==")"&&peek().t!=="eof"){args.push(expr());if(!eat(","))break}need(")");const receiver=value;
    if(receiver&&receiver.__class&&resolveMethod(receiver.__class,prop.v)){const method=resolveMethod(receiver.__class,prop.v);value=invokeBody(method.body,method.params,args,receiver)}
    else if(prop.v==="push"||prop.v==="add"||prop.v==="append"){if(!Array.isArray(receiver))throw Error(prop.v+" requires a list");receiver.push(...args);value=receiver.length}
    else if(prop.v==="pop"){if(!Array.isArray(receiver))throw Error("pop requires a list");value=receiver.pop()}
    else if(prop.v==="join"){value=Array.isArray(receiver)?receiver.join(args[0]??","):String(receiver)}
    else if(prop.v==="reverse"){if(!Array.isArray(receiver))throw Error("reverse requires a list");receiver.reverse();value=receiver}
    else if(prop.v==="sort"){if(!Array.isArray(receiver))throw Error("sort requires a list");receiver.sort((a,b)=>typeof a==="number"&&typeof b==="number"?a-b:String(a).localeCompare(String(b)));value=receiver}
    else if(prop.v==="slice"){value=receiver==null?[]:receiver.slice(Number(args[0])||0,args.length>1?Number(args[1]):undefined)}
    else if(prop.v==="concat"){value=Array.isArray(receiver)?receiver.concat(...args):String(receiver)+args.map(String).join("")}
    else if(prop.v==="sum"){if(!Array.isArray(receiver))throw Error("sum requires a list");value=receiver.reduce((a,b)=>a+Number(b),0)}
    else if(prop.v==="keys"){if(receiver==null||typeof receiver!=="object")throw Error("keys requires an object");value=Object.keys(receiver).filter(k=>k!=="__class")}
    else if(prop.v==="values"){if(receiver==null||typeof receiver!=="object")throw Error("values requires an object");value=Object.keys(receiver).filter(k=>k!=="__class").map(k=>receiver[k])}
    else if(prop.v==="entries"){if(receiver==null||typeof receiver!=="object")throw Error("entries requires an object");value=Object.keys(receiver).filter(k=>k!=="__class").map(k=>[k,receiver[k]])}
    else if(prop.v==="get"){if(receiver==null||typeof receiver!=="object")throw Error("get requires an object");value=Object.prototype.hasOwnProperty.call(receiver,String(args[0]))?receiver[String(args[0])]:(args.length>1?args[1]:null)}
    else if(prop.v==="set"){if(receiver==null||typeof receiver!=="object")throw Error("set requires an object");receiver[String(args[0])]=args[1];value=receiver}
    else if(prop.v==="remove"){if(receiver==null||typeof receiver!=="object")throw Error("remove requires an object");value=Object.prototype.hasOwnProperty.call(receiver,String(args[0]));delete receiver[String(args[0])]}
    else if(prop.v==="clear"){if(receiver==null||typeof receiver!=="object")throw Error("clear requires an object");for(const key of Object.keys(receiver))if(key!=="__class")delete receiver[key];value=receiver}
    else if(prop.v==="hasKey"){value=receiver!=null&&typeof receiver==="object"&&Object.prototype.hasOwnProperty.call(receiver,String(args[0]))}
    else if(prop.v==="average"){if(!Array.isArray(receiver)||!receiver.length)throw Error("average requires a non-empty list");value=receiver.reduce((a,b)=>a+Number(b),0)/receiver.length}
    else if(prop.v==="contains"||prop.v==="includes"){value=Array.isArray(receiver)||typeof receiver==="string"?receiver.includes(args[0]):receiver!=null&&Object.prototype.hasOwnProperty.call(receiver,String(args[0]))}
    else if(prop.v==="indexOf"){value=receiver==null?-1:receiver.indexOf(args[0])}
    else if(prop.v==="toUpperCase"){value=String(receiver).toUpperCase()}
    else if(prop.v==="toLowerCase"){value=String(receiver).toLowerCase()}
    else if(prop.v==="trim"){value=String(receiver).trim()}
    else if(prop.v==="split"){value=String(receiver).split(args[0]??"")}
    else if(prop.v==="replace"){value=String(receiver).split(String(args[0]??"")).join(String(args[1]??""))}
    else if(prop.v==="substring"){value=String(receiver).substring(Number(args[0])||0,args.length>1?Number(args[1]):undefined)}
    else if(prop.v==="charAt"){value=String(receiver).charAt(Number(args[0])||0)}
    else if(prop.v==="startsWith"){value=String(receiver).startsWith(String(args[0]??""))}
    else if(prop.v==="endsWith"){value=String(receiver).endsWith(String(args[0]??""))}
    else throw Error("Unsupported method: "+prop.v);
   }else{if(value==null)throw Error("Cannot read property from null");value=Object.prototype.hasOwnProperty.call(value,prop.v)?value[prop.v]:(prop.v==="length"||prop.v==="size"?(value.length??Object.keys(value).length):value[prop.v])}
   continue
  }
   break
  }
  return value
 }
 const prec={"||":1,"&&":2,"==":3,"!=":3,"<":4,">":4,"<=":4,">=":4,"+":5,"-":5,"*":6,"/":6,"%":6};
 function expr(min=0){let a=primary();while((prec[peek().t]||0)>min){const op=ts[p++].t,b=expr(prec[op]);if(op==="+")a=typeof a==="string"||typeof b==="string"?String(a)+String(b):Number(a)+Number(b);else if(op==="-")a=Number(a)-Number(b);else if(op==="*")a=Number(a)*Number(b);else if(op==="/")a=Number(a)/Number(b);else if(op==="%")a=Number(a)%Number(b);else if(op==="==")a=a===b;else if(op==="!=")a=a!==b;else if(op==="<")a=a<b;else if(op===">")a=a>b;else if(op==="<=")a=a<=b;else if(op===">=")a=a>=b;else if(op==="&&")a=a&&b;else if(op==="||")a=a||b}return a}
 function skipBlock(){need("{");let d=1;while(d&&peek().t!=="eof"){const t=ts[p++].t;if(t==="{")d++;if(t==="}")d--}}
 function block(){need("{");while(peek().t!=="}"&&peek().t!=="eof")stmt();need("}")}
 function captureBody(){if(peek().t!=="{")throw Error("Expected a braced body");const begin=++p;let depth=1,finish=begin;for(;finish<ts.length&&depth;finish++){if(ts[finish].t==="{")depth++;if(ts[finish].t==="}")depth--}if(depth)throw Error("Unclosed body");const body=ts.slice(begin,finish-1).concat([{t:"eof"}]);p=finish;return body}
 function resolveMethod(className,methodName){let current=classes[className],guard=0;while(current&&guard++<20){if(current.methods[methodName])return current.methods[methodName];current=current.parent?classes[current.parent]:null}return null}
 function resolveConstructor(className){let currentName=className,guard=0;while(currentName&&guard++<20){const current=classes[currentName];if(!current)return null;const found=current.methods[currentName]||current.methods.constructor||current.methods.init;if(found)return found;currentName=current.parent}return null}
 function invokeBody(body,params,args,thisObject){if(args.length!==params.length)throw Error("Expected "+params.length+" argument(s), received "+args.length);if(callDepth>=50)throw Error("Function call depth limit reached (50).");const saved=Object.assign(Object.create(null),env);for(const k of Object.keys(env))delete env[k];params.forEach((key,i)=>env[key]=args[i]);if(thisObject)env.this=thisObject;const oldTs=ts,oldP=p;let result=null;callDepth++;try{ts=body;p=0;while(peek().t!=="eof")stmt()}catch(e){if(e&&e.astraReturn)result=e.value;else throw e}finally{for(const k of Object.keys(env))delete env[k];Object.assign(env,saved);ts=oldTs;p=oldP;callDepth--}return result}
 function parseClass(){need("class");const name=ts[p++];if(name.t!=="id")throw Error("Expected class name");let parent=null,primaryParams=[];if(eat("(")){while(peek().t!==")"&&peek().t!=="eof"){let first=null,last=null,hasColon=false;while(peek().t!==","&&peek().t!==")"&&peek().t!=="eof"){const part=ts[p++];if(part.t===":")hasColon=true;if(part.t==="id"&&part.v!=="val"&&part.v!=="var"){if(first===null)first=part.v;last=part.v}}const chosen=hasColon?first:last;if(chosen)primaryParams.push(chosen);if(!eat(","))break}need(")")}if(peek().t==="id"&&peek().v==="extends"){p++;const par=ts[p++];parent=par.v}while(peek().t==="id"&&peek().v==="implements"){p++;while(peek().t==="id"||peek().t===",")p++}need("{");const spec={parent,primaryParams,fields:[],methods:Object.create(null)};
  while(peek().t!=="}"&&peek().t!=="eof"){while(eat(";")){}if(peek().t==="}")break;
   while(peek().t==="id"&&["public","private","protected","static","final","override","internal","open","var","val"].includes(peek().v))p++;
   if(peek().t==="function")p++;
   if(peek().t!=="id")throw Error("Unsupported class member near token "+p);
   let member=ts[p++].v;if(member==="function")member=ts[p++].v;else if(peek().t==="id"&&ts[p+1]?.t==="(")member=ts[p++].v;
   if(eat("(")){const params=[];while(peek().t!==")"&&peek().t!=="eof"){let first=null,last=null,hasColon=false;while(peek().t!==","&&peek().t!==")"&&peek().t!=="eof"){const part=ts[p++];if(part.t===":")hasColon=true;if(part.t==="id"){if(first===null)first=part.v;last=part.v}}const chosen=hasColon?first:last;if(chosen)params.push(chosen);if(!eat(","))break}need(")");if(peek().t===":"||peek().t==="->"){p++;while(peek().t!=="{"&&peek().t!=="eof")p++}const body=captureBody();spec.methods[member]={params,body};continue}
   if(peek().t==="id"&&ts[p+1]?.t==="="){const field=ts[p++].v;need("=");const value=expr();spec.fields.push([field,value]);eat(";");continue}
   if(eat("=")){const value=expr();spec.fields.push([member,value]);eat(";");continue}
   while(peek().t!==";"&&peek().t!=="}"&&peek().t!=="eof")p++;eat(";")
  }
  need("}");classes[name.v]=spec;
 }
 function executeBodyTokens(body){const oldTs=ts,oldP=p;try{ts=body;p=0;while(peek().t!=="eof")stmt()}finally{ts=oldTs;p=oldP}}
 function stmt(){if(++steps>10000)throw Error("Execution limit reached (10,000 statements).");while(eat(";")){}if(peek().t==="class"){parseClass();return}if(eat("function")){const name=ts[p++];if(name.t!=="id")throw Error("Expected function name");need("(");const params=[];while(peek().t!==")"&&peek().t!=="eof"){const param=ts[p++];if(param.t!=="id")throw Error("Expected function parameter");params.push(param.v);if(!eat(","))break}need(")");if(peek().t!=="{")throw Error("Function body must use braces");const begin=p+1;let finish=begin,depth=1;for(;finish<ts.length&&depth;finish++){if(ts[finish].t==="{")depth++;if(ts[finish].t==="}")depth--}if(depth)throw Error("Unclosed function body");functions[name.v]={params,body:ts.slice(begin,finish-1).concat([{t:"eof"}]),depth:0};p=finish;return}if(eat("return")){const value=peek().t===";"||peek().t==="}"||peek().t==="eof"?null:expr();eat(";");throw {astraReturn:true,value}}if(eat("{")){p--;block();return}if(peek().t==="eof"||peek().t==="}")return;
 if(eat("throw")){const value=expr();eat(";");throw new Error(String(value))}
 if(eat("try")){const tryBody=captureBody();while(eat(";")){}let catchBody=null,catchName="error",finallyBody=null;if(eat("catch")){if(eat("(")){const n=ts[p++];if(n.t==="id")catchName=n.v;need(")")}catchBody=captureBody()}while(eat(";")){}if(eat("finally"))finallyBody=captureBody();let failure=null;try{executeBodyTokens(tryBody)}catch(error){failure=error;if(catchBody){const prior=env[catchName];env[catchName]=error&&error.message||String(error);try{executeBodyTokens(catchBody)}finally{if(prior===undefined)delete env[catchName];else env[catchName]=prior}failure=null}}finally{if(finallyBody)executeBodyTokens(finallyBody)}if(failure)throw failure;return}
  if(eat("if")){need("(");const cond=expr();need(")");if(cond)block();else skipBlock();if(eat("else")){if(cond)skipBlock();else if(peek().t==="if")stmt();else block()}return}
 if(eat("for")||eat("foreach")){
 need("(");
 if(peek().t==="id"&&ts[p+1]?.t==="id"&&ts[p+2]?.t==="in")p++;
 if(peek().t==="id"&&ts[p+1]?.t==="in"){
  const name=ts[p++].v;need("in");const values=expr();need(")");if(!Array.isArray(values))throw Error("For-in loops require an array/list literal in this ASTRA Mini Interpreter.");if(peek().t!=="{")throw Error("For-in loop body must use braces");const outer=ts,bs=p;let be=bs+1,d=1;for(;be<outer.length&&d;be++){if(outer[be].t==="{")d++;if(outer[be].t==="}")d--}if(d)throw Error("Unclosed for-in loop body");const body=outer.slice(bs+1,be-1).concat([{t:"eof"}]);p=be;if(values.length>1000)throw Error("Loop limit reached (1,000 iterations).");for(const value of values){env[name]=value;ts=body;p=0;while(peek().t!=="eof")stmt()}ts=outer;p=be;return
 }
 if(peek().t==="id"&&["var","val","let","const"].includes(peek().v))p++;
 else if(peek().t==="id"&&ts[p+1]?.t==="id"&&["int","String","string","double","dynamic","num"].includes(peek().v))p++;
 stmt();const outer=ts;let sep=p;while(sep<outer.length&&outer[sep].t!==";")sep++;if(sep>=outer.length)throw Error("For loop is missing its condition separator");
 const condition=outer.slice(p,sep).concat([{t:"eof"}]);let close=sep+1;while(close<outer.length&&outer[close].t!==")")close++;if(close>=outer.length)throw Error("For loop header is not closed");
 const increment=outer.slice(sep+1,close).concat([{t:"eof"}]),bs=close+1;if(outer[bs]?.t!=="{")throw Error("For loop body must use braces");
 let be=bs+1,d=1;for(;be<outer.length&&d;be++){if(outer[be].t==="{")d++;if(outer[be].t==="}")d--}if(d)throw Error("Unclosed for loop body");
 const body=outer.slice(bs+1,be-1).concat([{t:"eof"}]);p=be;let iterations=0;
 while(true){ts=condition;p=0;const yes=expr();ts=outer;p=be;if(!yes)break;if(++iterations>1000)throw Error("Loop limit reached (1,000 iterations).");ts=body;p=0;while(peek().t!=="eof")stmt();ts=increment;p=0;while(peek().t!=="eof")stmt();ts=outer;p=be}
 return
 }
 if(eat("while")){
 need("(");const outer=ts;let close=p,depth=0;
 for(;close<outer.length;close++){if(outer[close].t==="(")depth++;if(outer[close].t===")"){if(depth===0)break;depth--}}
 if(close>=outer.length)throw Error("Unclosed while condition");
 const condition=outer.slice(p,close).concat([{t:"eof"}]),bs=close+1;
 if(outer[bs]?.t!=="{")throw Error("While body must use braces");
 let be=bs+1,d=1;for(;be<outer.length&&d;be++){if(outer[be].t==="{")d++;if(outer[be].t==="}")d--}
 if(d)throw Error("Unclosed while body");
 const body=outer.slice(bs+1,be-1).concat([{t:"eof"}]);p=be;
 let iterations=0;
 while(true){ts=condition;p=0;const yes=expr();ts=outer;p=be;if(!yes)break;if(++iterations>1000)throw Error("Loop limit reached (1,000 iterations).");ts=body;p=0;while(peek().t!=="eof")stmt();ts=outer;p=be}
 return
 }
 if(["let","var","val","const","final"].includes(peek().v)){p++;const name=ts[p++];if(name.t!=="id")throw Error("Expected variable name");if(eat(":")){if(peek().t==="id")p++;if(eat("<")){while(peek().t!==">"&&peek().t!=="eof")p++;eat(">")}eat("?")}need("=");env[name.v]=expr();eat(";");return}
 if(peek().t==="id"&&ts[p+1]?.t==="id"&&ts[p+2]?.t==="="&&!["if","while","for","return"].includes(peek().v)){p++;const name=ts[p++];need("=");env[name.v]=expr();eat(";");return}
 if(peek().t==="id"&&ts[p+1]?.t==="id"&&["int","double","float","long","short","byte","bool","boolean","String","string","char","dynamic","num"].includes(peek().v)){p++;const name=ts[p++];need("=");env[name.v]=expr();eat(";");return}
 if(peek().t==="id"&&["int","double","float","long","short","byte","String"].includes(peek().v)&&ts[p+1]?.t==="["&&ts[p+2]?.t==="]"&&ts[p+3]?.t==="id"){p+=3;const name=ts[p++];need("=");env[name.v]=expr();eat(";");return}
 if(peek().t==="id"&&ts[p+1]?.t==="["){const name=ts[p++].v;if(!(name in env))throw Error("Undefined variable: "+name);need("[");const index=expr();need("]");if(!eat("="))throw Error("Expected = for indexed assignment");const value=expr();if(env[name]==null)throw Error("Cannot assign through null");env[name][index]=value;eat(";");return}
 if(peek().t==="id"&&ts[p+1]?.t==="."&&["=","+=","-="].includes(ts[p+3]?.t)){const name=ts[p++].v;p++;const prop=ts[p++].v,op=ts[p++].t;if(!(name in env)||env[name]==null)throw Error("Undefined object: "+name);const value=expr();env[name][prop]=op==="="?value:op==="+="?Number(env[name][prop])+Number(value):Number(env[name][prop])-Number(value);eat(";");return}
  if(peek().t==="id"&&ts[p+1]?.t==="="){const name=ts[p++].v;p++;env[name]=expr();eat(";");return}
 if(peek().t==="id"&&["++","--"].includes(ts[p+1]?.t)){const name=ts[p++].v,op=ts[p++].t;if(!(name in env))throw Error("Undefined variable: "+name);env[name]=Number(env[name])+(op==="++"?1:-1);eat(";");return}
 if(peek().t==="id"&&["+=","-="].includes(ts[p+1]?.t)){const name=ts[p++].v,op=ts[p++].t;if(!(name in env))throw Error("Undefined variable: "+name);const value=expr();env[name]=op==="+="?Number(env[name])+Number(value):Number(env[name])-Number(value);eat(";");return}
 if(peek().t==="id"&&["print","println","__out","WriteLine","Write","Write-Output","Write-Host","echo"].includes(peek().v)){p++;eat(".");if(eat("(")){const v=expr();need(")");out+=String(v??"null")+"\n"}else out+=String(expr()??"null")+"\n";eat(";");return}
 if(peek().t==="id"&&(ts[p+1]?.t==="("||ts[p+1]?.t===".")){expr();eat(";");return}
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
function run(language,source,frame,output){
 if(language==="csharp"){runCSharpRoslyn(source,output);return true}
 if(["java","kotlin","swift","dart","powershell"].includes(language)){runMini(language,source,frame,output);return true}
 if(language==="shell"){runBash(source,output);return true}
 if(Object.prototype.hasOwnProperty.call(COMPILED,language)){runCompiled(language,source,output);return true}
 return false;
}
window.addEventListener("pagehide",()=>{try{if(engine)engine.dispose()}catch(error){}try{if(csharpCompiler)csharpCompiler.dispose()}catch(error){}engine=null;enginePromise=null;csharpCompiler=null;csharpCompilerPromise=null});
function runMiniFallback(language,source,frame,output){if(!["csharp","java","kotlin","swift","dart","powershell"].includes(language))return false;runMini(language,source,frame,output);return true}
window.AstraWorkspaceRuntimes=Object.freeze({run,runMiniFallback,capabilities:Object.freeze({
 shell:{status:"browser-wasm",localSource:true,networkAccess:false},
 c:{status:"browser-wasm",localSource:true,networkAccess:false},
 cpp:{status:"browser-wasm",localSource:true,networkAccess:false},
 go:{status:"browser-wasm",localSource:true,networkAccess:false},
 rust:{status:"browser-wasm",localSource:true,networkAccess:false},
 csharp:{status:"official-compiler-wasm",compiler:"Microsoft Roslyn 5.0",runtime:".NET 10 WebAssembly",localSource:true,networkAccess:false,fallback:"astra-interpreter-subset"},
 java:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 kotlin:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 swift:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 dart:{status:"astra-mini-subset",localSource:true,networkAccess:false},
 powershell:{status:"astra-mini-subset",localSource:true,networkAccess:false}
})});
})();