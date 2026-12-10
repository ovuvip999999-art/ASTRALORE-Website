const BUCKET="astra-storage-core";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function cfg(env){const base=String(env?.SUPABASE_URL||"").replace(/\/+$/,"");if(!base||!env?.SUPABASE_ANON_KEY)throw Error("ASTRA Storage provider is not configured.");return{base,key:env.SUPABASE_ANON_KEY};}
function headers(env,auth,extra={}){const c=cfg(env);if(typeof auth!=="string"||!auth.startsWith("Bearer "))throw Error("User access token required.");return{apikey:c.key,Authorization:auth,...extra};}
async function rpc(env,auth,name,args){const c=cfg(env);const r=await fetch(c.base+"/rest/v1/rpc/"+name,{method:"POST",headers:headers(env,auth,{"Content-Type":"application/json",Accept:"application/json"}),body:JSON.stringify(args)});if(!r.ok)throw Error("ASTRA Storage metadata request failed ("+r.status+").");return r.json();}
function objectUrl(env,key){const c=cfg(env);return c.base+"/storage/v1/object/"+BUCKET+"/"+key.split("/").map(encodeURIComponent).join("/");}
function validKey(key){const p=typeof key==="string"?key.split("/"):[];return p.length===3&&UUID.test(p[0])&&UUID.test(p[1])&&/^\d{4}$/.test(p[2]);}
function decode(row){if(!row)return null;return{ownerId:row.owner_id,uploadId:row.upload_id,fileName:row.file_name,mimeType:row.mime_type,sizeBytes:Number(row.size_bytes),chunkBytes:Number(row.chunk_bytes),chunkCount:Number(row.chunk_count),chunkHashes:row.chunk_hashes||{},status:row.status,manifestSha256:row.manifest_sha256||null,createdAt:row.created_at,completedAt:row.completed_at||null};}
export function createSupabaseStorageAdapters({env,authorization}){
 const metadata={
  async reserve(record,ceiling){const r=await rpc(env,authorization,"astra_storage_reserve_upload",{p_upload_id:record.uploadId,p_file_name:record.fileName,p_mime_type:record.mimeType,p_size_bytes:record.sizeBytes,p_chunk_bytes:record.chunkBytes,p_max_reserved_bytes:ceiling});return r?.allowed?decode(r.record):null;},
  async get(ownerId,uploadId){if(!UUID.test(ownerId)||!UUID.test(uploadId))return null;return decode(await rpc(env,authorization,"astra_storage_get_upload",{p_upload_id:uploadId}));},
  async recordChunk(ownerId,uploadId,index,digest){if(!UUID.test(ownerId)||!UUID.test(uploadId)||!Number.isInteger(index)||!/^[a-f0-9]{64}$/.test(digest))return false;return rpc(env,authorization,"astra_storage_record_chunk",{p_upload_id:uploadId,p_chunk_index:index,p_sha256:digest});},
  async update(ownerId,uploadId,patch){if(patch.status!=="complete"||!/^[a-f0-9]{64}$/.test(patch.manifestSha256||""))throw Error("Unsupported metadata update.");const ok=await rpc(env,authorization,"astra_storage_complete_upload",{p_upload_id:uploadId,p_manifest_sha256:patch.manifestSha256});if(ok!==true)throw Error("Completion metadata not committed.");return this.get(ownerId,uploadId);},
  async release(ownerId,uploadId){if(!UUID.test(ownerId)||!UUID.test(uploadId))return false;return rpc(env,authorization,"astra_storage_release_upload",{p_upload_id:uploadId});}
 };
 const objects={
  async put(key,bytes){if(!validKey(key)||!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>5242880)throw TypeError("Invalid storage chunk.");const r=await fetch(objectUrl(env,key),{method:"POST",headers:headers(env,authorization,{"Content-Type":"application/octet-stream","x-upsert":"false"}),body:bytes});if(r.ok)return true;if(r.status===409||r.status===400){const old=await this.get(key);if(old&&old.length===bytes.length&&old.every((v,i)=>v===bytes[i]))return true;}throw Error("Storage write failed ("+r.status+").");},
  async get(key){if(!validKey(key))return null;const r=await fetch(objectUrl(env,key),{headers:headers(env,authorization)});if(r.status===404)return null;if(!r.ok)throw Error("Storage read failed ("+r.status+").");return new Uint8Array(await r.arrayBuffer());},
  async exists(key){if(!validKey(key))return false;const r=await fetch(objectUrl(env,key),{method:"HEAD",headers:headers(env,authorization)});if(r.status===404)return false;if(!r.ok)throw Error("Storage check failed ("+r.status+").");return true;},
  async deletePrefix(prefix){const p=typeof prefix==="string"?prefix.split("/"):[];if(p.at(-1)==="")p.pop();if(p.length!==2||!UUID.test(p[0])||!UUID.test(p[1]))throw TypeError("Invalid storage prefix.");const paths=Array.from({length:96},(_,i)=>p[0]+"/"+p[1]+"/"+String(i).padStart(4,"0"));const c=cfg(env);const r=await fetch(c.base+"/storage/v1/object/"+BUCKET,{method:"DELETE",headers:headers(env,authorization,{"Content-Type":"application/json"}),body:JSON.stringify({prefixes:paths})});if(!r.ok&&r.status!==404)throw Error("Storage cleanup failed ("+r.status+").");return true;}
 };
 return{metadata,objects};
}
