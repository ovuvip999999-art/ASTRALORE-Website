(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;root.AstraWorkspaceCloudStore=api})(typeof globalThis!=="undefined"?globalThis:this,function(){
"use strict";
const TABLE="astra_live_workspaces";
async function requireUser(client){const {data,error}=await client.auth.getUser();if(error)throw error;if(!data?.user)throw new Error("Sign in to use cloud workspace.");return data.user}
function create(client){if(!client)throw new Error("Supabase client is unavailable.");
  async function read(){const user=await requireUser(client);const {data,error}=await client.from(TABLE).select("workspace_state,updated_at").eq("user_id",user.id).maybeSingle();if(error)throw error;return data||null}
  async function save(state,expectedUpdatedAt){const bytes=new TextEncoder().encode(JSON.stringify(state)).byteLength;if(bytes>1800000)throw new Error("Workspace exceeds the 1.8 MB cloud save limit. Export a backup and remove older items before saving.");const user=await requireUser(client);const current=await read();
    if(expectedUpdatedAt===null){if(current)throw new Error("A cloud copy already exists. Load it before saving to avoid overwriting newer work.");const {data,error}=await client.from(TABLE).insert({user_id:user.id,workspace_state:state}).select("updated_at").single();if(error)throw error;return data}
    if(!current||current.updated_at!==expectedUpdatedAt)throw new Error("The cloud copy changed since you last checked it. Load the latest copy before saving.");
    const {data,error}=await client.from(TABLE).update({workspace_state:state}).eq("user_id",user.id).eq("updated_at",expectedUpdatedAt).select("updated_at").maybeSingle();if(error)throw error;if(!data)throw new Error("The cloud copy changed during save. Load the latest copy before trying again.");return data;
  }
  return Object.freeze({read,save});
}
return Object.freeze({create,TABLE});
});
