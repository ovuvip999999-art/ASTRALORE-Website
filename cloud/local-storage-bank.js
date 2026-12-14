/* ASTRA Cloud Dashboard: read-only view of local Storage Bank.
   This dashboard origin needs its own explicit folder permission. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const quota = 2_000_000_000;
  const connect=$("local-bank-connect"), refresh=$("local-bank-refresh");
  const status=$("local-bank-status"), list=$("local-bank-files");
  const usedNode=$("local-bank-used"), remainingNode=$("local-bank-remaining");
  const meter=$("local-bank-meter-fill"), percentNode=$("local-bank-percent");
  if(!connect||!refresh||!list)return;
  let bank=null;
  const fmt=n=>n<1e6?(n/1e3).toFixed(1)+" KB":n<1e9?(n/1e6).toFixed(2)+" MB":(n/1e9).toFixed(2)+" GB";
  async function walk(dir,prefix,out){
    for await(const [name,handle] of dir.entries()){
      const path=prefix?prefix+"/"+name:name;
      if(handle.kind==="directory") await walk(handle,path,out);
      else if(handle.kind==="file"){const f=await handle.getFile();out.push({name,path,size:f.size});}
      if(out.length>1000)throw new Error("More than 1,000 files found; listing paused for safety.");
    }
  }
  async function render(){
    if(!bank)return;
    list.textContent="Reading files from your device…";
    try{
      const rows=[];await walk(bank,"",rows);rows.sort((a,b)=>a.path.localeCompare(b.path));
      const used=rows.reduce((s,r)=>s+r.size,0),remaining=Math.max(0,quota-used),pct=Math.min(100,used/quota*100);
      usedNode.textContent=fmt(used);remainingNode.textContent=fmt(remaining)+" remaining";
      meter.style.width=pct.toFixed(1)+"%";percentNode.textContent=Math.floor(pct)+"%";
      list.replaceChildren();
      if(!rows.length){const e=document.createElement("div");e.className="empty";e.textContent="No files saved in ASTRA Storage Bank yet.";list.append(e);}
      for(const row of rows){
        const line=document.createElement("div");line.className="local-bank-row";
        const name=document.createElement("strong");name.className="local-bank-name";name.textContent=row.name;
        const size=document.createElement("span");size.className="local-bank-size";size.textContent=fmt(row.size);
        const path=document.createElement("span");path.className="local-bank-path";path.textContent=row.path;
        line.append(name,size,path);list.append(line);
      }
      status.textContent=rows.length+" file(s) found in ASTRA Storage Bank. Backup folder is separate.";
    }catch(e){
      list.replaceChildren();const empty=document.createElement("div");empty.className="empty";empty.textContent=e.message||"Could not read local files.";list.append(empty);
      status.textContent="Local file listing unavailable: "+(e.message||"Check folder permission.");
      usedNode.textContent="—";remainingNode.textContent="Usage unavailable";meter.style.width="0%";percentNode.textContent="—";
    }
  }
  connect.addEventListener("click",async()=>{
    if(!window.showDirectoryPicker){status.textContent="Folder access is not supported in this browser. Use Chrome or Edge on HTTPS.";return;}
    connect.disabled=true;
    try{
      const parent=await window.showDirectoryPicker({mode:"read",id:"astra-cloud-local-bank"});
      let permission=await parent.queryPermission({mode:"read"});
      if(permission!=="granted")permission=await parent.requestPermission({mode:"read"});
      if(permission!=="granted")throw new Error("Folder permission was not granted.");
      bank=await parent.getDirectoryHandle("ASTRA Storage Bank",{create:false});
      refresh.disabled=false;connect.textContent="Folder connected";
      status.textContent="Connected. Loading your saved files…";await render();
    }catch(e){
      bank=null;refresh.disabled=true;connect.textContent="Connect device folder";
      status.textContent=e.name==="AbortError"?"Folder selection cancelled.":(e.message||"Could not connect folder.");
    }finally{connect.disabled=false;}
  });
  refresh.addEventListener("click",()=>void render());
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&bank)void render();});
})();
