"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const Store=require("./workspace-cloud-store.js");

function fakeClient(initialRow=null){
  let row=initialRow?structuredClone(initialRow):null;
  let writes=0;
  const client={
    auth:{getUser:async()=>({data:{user:{id:"user-1"}},error:null})},
    from(table){
      assert.equal(table,"astra_live_workspaces");
      let action="select",filters={},payload=null;
      const query={
        select(){return this;},
        eq(key,value){filters[key]=value;return this;},
        insert(value){action="insert";payload=value;return this;},
        update(value){action="update";payload=value;return this;},
        maybeSingle:async()=>{
          if(action==="select")return {data:row?structuredClone(row):null,error:null};
          if(action==="update"){
            if(!row||row.user_id!==filters.user_id||row.updated_at!==filters.updated_at)return {data:null,error:null};
            writes++;
            row={...row,...payload,updated_at:"2026-12-10T00:01:00.000Z"};
            return {data:{updated_at:row.updated_at},error:null};
          }
          throw new Error("Unexpected maybeSingle operation: "+action);
        },
        single:async()=>{
          if(action!=="insert")throw new Error("Unexpected single operation: "+action);
          if(row)return {data:null,error:{message:"duplicate row"}};
          writes++;
          row={...payload,updated_at:"2026-12-10T00:00:00.000Z"};
          return {data:{updated_at:row.updated_at},error:null};
        }
      };
      return query;
    }
  };
  return {client,getRow:()=>row,getWrites:()=>writes};
}

test("read returns only the signed-in user's workspace row",async()=>{
  const mock=fakeClient({user_id:"user-1",workspace_state:{projects:[],tasks:[],notes:[]},updated_at:"2026-12-10T00:00:00.000Z"});
  const store=Store.create(mock.client);
  const row=await store.read();
  assert.equal(row.user_id,"user-1");
  assert.equal(row.workspace_state.projects.length,0);
});

test("save creates the first cloud copy when none exists",async()=>{
  const mock=fakeClient();
  const store=Store.create(mock.client);
  const row=await store.save({version:1,projects:[],tasks:[],notes:[]},null);
  assert.equal(row.updated_at,"2026-12-10T00:00:00.000Z");
  assert.equal(mock.getWrites(),1);
});

test("save refuses to overwrite a cloud copy when no baseline was loaded",async()=>{
  const mock=fakeClient({user_id:"user-1",workspace_state:{projects:[],tasks:[],notes:[]},updated_at:"2026-12-10T00:00:00.000Z"});
  const store=Store.create(mock.client);
  await assert.rejects(()=>store.save({projects:[],tasks:[],notes:[]},null),/cloud copy already exists/i);
  assert.equal(mock.getWrites(),0);
});

test("save refuses a stale cloud version without writing",async()=>{
  const mock=fakeClient({user_id:"user-1",workspace_state:{projects:[],tasks:[],notes:[]},updated_at:"2026-12-10T00:00:00.000Z"});
  const store=Store.create(mock.client);
  await assert.rejects(()=>store.save({projects:[],tasks:[],notes:[]},"2026-12-09T00:00:00.000Z"),/changed since you last checked/i);
  assert.equal(mock.getWrites(),0);
});

test("save updates only when the loaded cloud version still matches",async()=>{
  const mock=fakeClient({user_id:"user-1",workspace_state:{projects:[],tasks:[],notes:[]},updated_at:"2026-12-10T00:00:00.000Z"});
  const store=Store.create(mock.client);
  const row=await store.save({version:1,projects:[{id:"p1"}],tasks:[],notes:[]},"2026-12-10T00:00:00.000Z");
  assert.equal(row.updated_at,"2026-12-10T00:01:00.000Z");
  assert.equal(mock.getWrites(),1);
});

test("save rejects oversized workspace payloads before network access",async()=>{
  const mock=fakeClient();
  const store=Store.create(mock.client);
  await assert.rejects(()=>store.save({projects:[],tasks:[],notes:[],extra:"x".repeat(1800001)},null),/1.8 MB cloud save limit/i);
  assert.equal(mock.getWrites(),0);
});
