(() => {
"use strict";
const $ = id => document.getElementById(id);
const authGate = $("auth-gate"), cloudContent = $("cloud-content"), dialog = $("auth-dialog");
let client = null, user = null, creating = false, busy = false, currentPlan = "free";
const fmt = bytes => { const n=Math.max(0,Number(bytes)||0); if(n>=1e9)return (n/1e9).toFixed(2).replace(/\.00$/,"")+" GB"; if(n>=1e6)return (n/1e6).toFixed(1).replace(/\.0$/,"")+" MB"; if(n>=1e3)return Math.round(n/1e3)+" KB"; return n+" B"; };
const setMessage = value => { $("upload-status").textContent=value; };
function showAuth(){ if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open",""); }
function closeAuth(){ if(dialog.open&&typeof dialog.close==="function")dialog.close();else dialog.removeAttribute("open"); }
function setSignedIn(session){
 user=session?.user||null; authGate.hidden=!!user; cloudContent.hidden=!user;
 $("account-label").textContent=user?.email||"Not signed in"; $("account-sub").textContent=user?"ASTRA account connected":"Connect your ASTRA account";
 $("signin-open").hidden=!!user; $("signout").hidden=!user;
 if(user) void refresh();
}
function opts(){return client.auth.getSession().then(({data,error})=>{if(error)throw error;const token=data?.session?.access_token;if(!token)throw new Error("Your session expired. Please sign in again.");return {apiUrl:window.ASTRA_API_URL,accessToken:token};});}
function renderFiles(files,options){
 const root=$("file-list");root.replaceChildren();
 if(!files.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="No files stored yet. Upload your first file to ASTRA Cloud.";root.append(empty);return;}
 for(const file of files){
  const row=document.createElement("div");row.className="file-row";
  const name=document.createElement("div");name.className="file-name";
  const glyph=document.createElement("span");glyph.className="file-icon";glyph.textContent="▤";
  const copy=document.createElement("div");const strong=document.createElement("strong");strong.textContent=file.fileName||"Untitled file";const small=document.createElement("small");small.textContent=file.createdAt?new Date(file.createdAt).toLocaleDateString():"ASTRA Cloud";copy.append(strong,small);name.append(glyph,copy);
  const size=document.createElement("span");size.className="file-size";size.textContent=fmt(file.sizeBytes);
  const state=document.createElement("span");state.className="file-state";state.textContent=file.status==="complete"?"STORED":"IN PROGRESS";
  const actions=document.createElement("div");actions.className="actions";
  if(file.status!=="complete"){const finish=document.createElement("button");finish.textContent="VERIFY & FINISH";finish.addEventListener("click",async()=>{finish.disabled=true;setMessage("Verifying stored chunks for "+(file.fileName||"this upload")+"…");try{const result=await window.ASTRAStorage.finalize(file.uploadId,options);if(result.status!=="complete")throw new Error("ASTRA did not confirm upload completion.");setMessage((file.fileName||"File")+" is now safely stored.");await refresh();}catch(e){setMessage("Could not finish "+(file.fileName||"upload")+": "+(e.message||"verification failed")+". Your stored chunks have not been deleted; you can retry.");finish.disabled=false;}});actions.append(finish);}
  if(file.status==="complete"){const down=document.createElement("button");down.textContent="DOWNLOAD";down.addEventListener("click",async()=>{down.disabled=true;try{const blob=await window.ASTRAStorage.download(file.uploadId,options);const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=file.fileName||"astra-file";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setMessage(e.message||"Download failed.");}finally{down.disabled=false;}});actions.append(down);}
  const del=document.createElement("button");del.className="delete";del.textContent="DELETE";del.addEventListener("click",async()=>{if(!confirm("Permanently delete "+(file.fileName||"this file")+"? This cannot be undone."))return;del.disabled=true;try{await window.ASTRAStorage.remove(file.uploadId,options);await refresh();setMessage("File deleted from your ASTRA account.");}catch(e){setMessage(e.message||"Could not delete file.");del.disabled=false;}});actions.append(del);
  row.append(name,size,state,actions);root.append(row);
 }
}
async function refresh(){
 if(!user||busy)return;busy=true;
 try{
  const options=await opts();const [usage,listing]=await Promise.all([window.ASTRAStorage.getUsage(options),window.ASTRAStorage.listFiles(options)]);
  const q=usage.quota;if(!q||!Number.isFinite(q.limitBytes)||!Array.isArray(listing.files))throw new Error("Storage service returned incomplete usage data.");
  const used=Number(q.usedBytes)||0,limit=Number(q.limitBytes)||0,remaining=Math.max(0,limit-used),pct=limit?Math.min(100,used/limit*100):0,plan=listing.plan==="premium"?"Premium":"Free";
  currentPlan=plan.toLowerCase();
  $("used-value").textContent=fmt(used);$("limit-value").textContent="of "+fmt(limit);$("remaining-value").textContent=fmt(remaining)+" available";$("percent-value").textContent=Math.floor(pct)+"%";
  $("meter-fill").style.width=pct+"%";$("plan-chip").textContent=plan.toUpperCase();$("allowance-title").textContent=plan+" storage";$("allowance-total").textContent=fmt(limit);$("file-limit").textContent=plan==="premium"?"500 MB":"70 MB";
  const panel=document.querySelector(".usage-panel");panel.dataset.alert=q.alert||"healthy";
  let alert=fmt(used)+" of "+fmt(limit)+" used. Your files are private to your ASTRA account.";
  if(q.alert==="warning")alert="Storage is getting full. Review files you no longer need.";
  if(q.alert==="critical")alert="Storage is almost full. Consider deleting files you no longer need.";
  if(q.alert==="full")alert="Storage is full. Delete files you no longer need to make room.";
  if(usage.global?.uploadAvailable===false)alert+=" Shared storage capacity is currently full; uploads are paused.";
  $("usage-alert").textContent=alert;
  renderFiles(listing.files,options);
 }catch(e){setMessage("Storage service unavailable: "+(e.message||"Please try again."));$("usage-alert").textContent="Could not load live storage usage. "+(e.message||"");}
 finally{busy=false;}
}
async function authenticate(event){
 event.preventDefault();if(busy)return;busy=true;
 const submit=$("auth-submit");submit.disabled=true;$("auth-message").textContent="";
 try{
  const email=$("email").value.trim(),password=$("password").value;
  const result=creating?await client.auth.signUp({email,password,options:{emailRedirectTo:location.origin+"/cloud/"}}):await client.auth.signInWithPassword({email,password});
  if(result.error)throw result.error;
  if(result.data.session){setSignedIn(result.data.session);closeAuth();$("password").value="";}else{$("auth-message").textContent="Account created. Check your email to confirm, then sign in.";}
 }catch(e){$("auth-message").textContent=e.message||"Authentication failed.";}
 finally{busy=false;submit.disabled=false;}
}
async function uploadFiles(files){
 if(!files.length||busy)return;busy=true;const input=$("file-input"),progress=$("upload-progress"),fill=$("progress-fill");
 try{
  const options=await opts();
  for(const file of files){
   const maxFileBytes=currentPlan==="premium"?500_000_000:70_000_000;
   if(file.size>maxFileBytes)throw new Error(file.name+" exceeds your "+(currentPlan==="premium"?"Premium 500 MB":"Free 70 MB")+" per-file limit.");
   progress.hidden=false;fill.style.width="0%";setMessage("Uploading "+file.name+"…");
   await window.ASTRAStorage.upload(file,{...options,onProgress:p=>{fill.style.width=p.percent+"%";setMessage("Uploading "+file.name+" · "+p.percent+"%");}});
   setMessage(file.name+" uploaded successfully.");
  }
  busy=false;await refresh();
 }catch(e){setMessage(e.message||"Upload failed. You can retry after checking your connection and storage quota.");}
 finally{busy=false;input.value="";setTimeout(()=>{progress.hidden=true;fill.style.width="0%";},900);}
}
function init(){
 const config=window.supabase,url=window.ASTRA_SUPABASE_URL,key=window.ASTRA_SUPABASE_ANON_KEY;
 if(!config?.createClient||!url||!key||!window.ASTRAStorage){$("auth-gate").querySelector("p").textContent="ASTRA account or storage configuration is unavailable on this page.";return;}
 client=config.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 client.auth.onAuthStateChange((_event,session)=>setTimeout(()=>setSignedIn(session),0));
 client.auth.getSession().then(({data,error})=>{if(error)throw error;setSignedIn(data.session);}).catch(e=>{setMessage(e.message||"Could not read ASTRA session.");});
 $("signin-open").addEventListener("click",showAuth);$("gate-signin").addEventListener("click",showAuth);$("auth-close").addEventListener("click",closeAuth);
 $("auth-form").addEventListener("submit",authenticate);
 $("mode-toggle").addEventListener("click",()=>{creating=!creating;$("auth-title").textContent=creating?"Create account":"Sign in";$("auth-submit").textContent=creating?"Create account":"Sign in";$("mode-toggle").textContent=creating?"Already have an account? Sign in":"Need an account? Create one";$("password").autocomplete=creating?"new-password":"current-password";});
 $("signout").addEventListener("click",async()=>{const {error}=await client.auth.signOut();if(error)setMessage(error.message);else setSignedIn(null);});
 $("file-input").addEventListener("change",event=>void uploadFiles(Array.from(event.target.files||[])));
 document.addEventListener("visibilitychange",()=>{if(!document.hidden&&user)void refresh();});
}
init();
})();