import test from "node:test";
import assert from "node:assert/strict";
import { createMultiNodeObjectAdapter } from "./multi-node-adapters.mjs";
const owner="11111111-1111-4111-8111-111111111111", upload="22222222-2222-4222-8222-222222222222", key=owner+"/"+upload+"/0000";
function memoryObjects(){
 const values=new Map();
 return {values, async put(k,b){if(values.has(k)){const old=values.get(k);if(old.length!==b.length||old.some((v,i)=>v!==b[i]))throw Error("Object conflict");return true;}values.set(k,new Uint8Array(b));return true;},
 async get(k){return values.has(k)?new Uint8Array(values.get(k)):null;}, async exists(k){return values.has(k);},
 async deletePrefix(p){const base=p.endsWith("/")?p:p+"/";for(const k of values.keys())if(k.startsWith(base))values.delete(k);return true;}};
}
test("writes each file to exactly one deterministic primary node",async()=>{const a=memoryObjects(),b=memoryObjects(),c=memoryObjects();const x=createMultiNodeObjectAdapter({nodes:[{id:"node-a",objects:a},{id:"node-b",objects:b},{id:"node-c",objects:c}]});await x.put(key,new Uint8Array([1,2,3]));assert.equal([a,b,c].filter(n=>n.values.has(key)).length,1);assert.deepEqual(await x.get(key),new Uint8Array([1,2,3]));assert.equal(await x.exists(key),true);});
test("reads from a non-primary node during node changes",async()=>{const a=memoryObjects(),b=memoryObjects();b.values.set(key,new Uint8Array([4,5,6]));const x=createMultiNodeObjectAdapter({nodes:[{id:"node-a",objects:a},{id:"node-b",objects:b}]});assert.deepEqual(await x.get(key),new Uint8Array([4,5,6]));});
test("falls back to legacy storage for existing files",async()=>{const a=memoryObjects(),legacy=memoryObjects();legacy.values.set(key,new Uint8Array([7,8]));const x=createMultiNodeObjectAdapter({nodes:[{id:"node-a",objects:a}],legacy});assert.deepEqual(await x.get(key),new Uint8Array([7,8]));assert.equal(await x.exists(key),true);});
test("deletes the file prefix from every node and legacy storage",async()=>{const a=memoryObjects(),b=memoryObjects(),legacy=memoryObjects();for(const s of [a,b,legacy])s.values.set(key,new Uint8Array([9]));const x=createMultiNodeObjectAdapter({nodes:[{id:"node-a",objects:a},{id:"node-b",objects:b}],legacy});assert.equal(await x.deletePrefix(owner+"/"+upload+"/"),true);assert.equal(await x.exists(key),false);});
test("rejects invalid nodes and unsafe keys",async()=>{assert.throws(()=>createMultiNodeObjectAdapter({nodes:[]}),/at least one/i);assert.throws(()=>createMultiNodeObjectAdapter({nodes:[{id:"bad/id",objects:memoryObjects()}]}),/node/i);const x=createMultiNodeObjectAdapter({nodes:[{id:"node-a",objects:memoryObjects()}]});await assert.rejects(x.get("../../private"),/object key/i);await assert.rejects(x.put(key,new Uint8Array(5*1024*1024+1)),/chunk/i);});