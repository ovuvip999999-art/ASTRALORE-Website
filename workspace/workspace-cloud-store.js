(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;root.AstraWorkspaceCloudStore=api})(typeof globalThis!=="undefined"?globalThis:this,function(){
"use strict";
const TABLE="astra_live_workspaces", RESERVATIONS="astra_workspace_upload_reservations", BUCKET="astra-live-workspaces";
const CHUNK_BYTES=5*1000*1000, FREE_QUOTA_BYTES=70*1000*1000, PREMIUM_QUOTA_BYTES=500*1000*1000, MAX_CHUNKS=100;
async function requireUser(client){const {data,error}=await client.auth.getUser();if(error)throw error;if(!data?.user)throw new Error("Sign in to use cloud workspace.");return data.user}
function quotaForPlan(plan){return plan==="premium"?PREMIUM_QUOTA_BYTES:FREE_QUOTA_BYTES}
function chunkName(index){return "chunk-"+String(index).padStart(5,"0")+".bin"}
function chunkBytes(bytes){const chunks=[];for(let offset=0;offset<bytes.length;offset+=CHUNK_BYTES)chunks.push(bytes.slice(offset,Math.min(offset+CHUNK_BYTES,bytes.length)));return chunks}
function paths(userId,snapshotId,count){return Array.from({length:count},(_,index)=>userId+"/"+snapshotId+"/"+chunkName(index))}
async function removeSnapshot(storage,userId,snapshotId,count){if(!snapshotId||!count)return;const prefix=userId+"/"+snapshotId;const {data,error:listError}=await storage.from(BUCKET).list(prefix,{limit:100});if(listError)throw listError;const list=(data||[]).map(item=>prefix+"/"+item.name);for(let offset=0;offset<list.length;offset+=100){const {error}=await storage.from(BUCKET).remove(list.slice(offset,offset+100));if(error)throw error}}
function create(client){if(!client)throw new Error("Supabase client is unavailable.");const storage=client.storage;
  async function getManifest(){const user=await requireUser(client);const {data,error}=await client.from(TABLE).select("user_id,snapshot_id,chunk_count,total_bytes,updated_at").eq("user_id",user.id).maybeSingle();if(error)throw error;return data||null}
  async function getQuota(){const user=await requireUser(client);const [{data:planRow,error:planError},{data:manifest,error:manifestError}]=await Promise.all([
    client.from("astra_user_plans").select("plan").eq("user_id",user.id).maybeSingle(),
    client.from(TABLE).select("snapshot_id,chunk_count,total_bytes,updated_at").eq("user_id",user.id).maybeSingle()
  ]);if(planError)throw planError;if(manifestError)throw manifestError;const plan=planRow?.plan==="premium"?"premium":"free";return {plan,limitBytes:quotaForPlan(plan),usedBytes:Number(manifest?.total_bytes||0),manifest:manifest||null}}
  async function load(){const user=await requireUser(client);const manifest=await getManifest();if(!manifest)return null;const blobs=[];
    for(let index=0;index<manifest.chunk_count;index++){const path=user.id+"/"+manifest.snapshot_id+"/"+chunkName(index);const {data,error}=await storage.from(BUCKET).download(path);if(error)throw error;blobs.push(data)}
    const combined=new Blob(blobs,{type:"application/json"});if(combined.size!==Number(manifest.total_bytes))throw new Error("Workspace download size did not match its manifest.");
    let state;try{state=JSON.parse(await combined.text())}catch{throw new Error("The cloud workspace snapshot is damaged and could not be decoded.")}
    return {manifest,workspace_state:state};
  }
  async function save(state,expectedUpdatedAt){const user=await requireUser(client);const serialized=JSON.stringify(state);const bytes=new TextEncoder().encode(serialized);if(!bytes.length)throw new Error("Workspace is empty.");const chunks=chunkBytes(bytes);if(chunks.length>MAX_CHUNKS)throw new Error("Workspace exceeds the maximum supported cloud snapshot size.");
    const current=await getManifest();if(expectedUpdatedAt===null){if(current)throw new Error("A cloud copy already exists. Load it before saving to avoid overwriting newer work.");}else if(!current||current.updated_at!==expectedUpdatedAt)throw new Error("The cloud copy changed since you last checked it. Load the latest copy before saving.");
    const {data:pending,error:pendingError}=await client.from(RESERVATIONS).select("snapshot_id,chunk_count,expires_at").eq("user_id",user.id).maybeSingle();if(pendingError)throw pendingError;
    if(pending){if(new Date(pending.expires_at).getTime()>Date.now())throw new Error("Another workspace upload is already in progress for this account. Wait for it to finish, then retry.");await removeSnapshot(storage,user.id,pending.snapshot_id,pending.chunk_count);const {error}=await client.from(RESERVATIONS).delete().eq("user_id",user.id);if(error)throw error;}
    const snapshotId=crypto.randomUUID(),chunkCount=chunks.length,uploaded=[];
    const reservation={user_id:user.id,snapshot_id:snapshotId,chunk_count:chunkCount,total_bytes:bytes.length};
    const {error:reserveError}=await client.from(RESERVATIONS).insert(reservation);if(reserveError)throw reserveError;
    try{
      let cursor=0;const workers=Array.from({length:Math.min(3,chunks.length)},async()=>{while(cursor<chunks.length){const index=cursor++;const path=user.id+"/"+snapshotId+"/"+chunkName(index);const {error}=await storage.from(BUCKET).upload(path,new Blob([chunks[index]],{type:"application/octet-stream"}),{contentType:"application/octet-stream",upsert:false});if(error)throw error;uploaded.push(path)}});
      const results=await Promise.allSettled(workers);const failed=results.find(result=>result.status==="rejected");if(failed)throw failed.reason;
      const payload={user_id:user.id,snapshot_id:snapshotId,chunk_count:chunkCount,total_bytes:bytes.length};
      let result;
      if(current){const {data,error}=await client.from(TABLE).update(payload).eq("user_id",user.id).eq("updated_at",expectedUpdatedAt).select("user_id,snapshot_id,chunk_count,total_bytes,updated_at").maybeSingle();if(error)throw error;if(!data)throw new Error("The cloud copy changed during save. Load the latest copy before trying again.");result=data;}
      else{const {data,error}=await client.from(TABLE).insert(payload).select("user_id,snapshot_id,chunk_count,total_bytes,updated_at").single();if(error)throw error;result=data;}
      if(current?.snapshot_id&&current.snapshot_id!==snapshotId)try{await removeSnapshot(storage,user.id,current.snapshot_id,current.chunk_count)}catch{}
      return result;
    }catch(error){try{await removeSnapshot(storage,user.id,snapshotId,uploaded.length)}catch{}try{await client.from(RESERVATIONS).delete().eq("user_id",user.id)}catch{}throw error}
  }
  return Object.freeze({read:getManifest,getManifest,getQuota,load,save,quotaForPlan});
}
return Object.freeze({create,quotaForPlan,chunkName,chunkBytes,CHUNK_BYTES,FREE_QUOTA_BYTES,PREMIUM_QUOTA_BYTES,MAX_CHUNKS});
});
