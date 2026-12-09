"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const Store=require("./workspace-cloud-store.js");

test("free accounts receive a 70 MB workspace quota",()=>{
  assert.equal(Store.quotaForPlan("free"),70*1000*1000);
  assert.equal(Store.quotaForPlan(null),70*1000*1000);
});

test("premium accounts receive a 500 MB workspace quota",()=>{
  assert.equal(Store.quotaForPlan("premium"),500*1000*1000);
});

test("workspace snapshots are split into chunks no larger than 5 MB",()=>{
  const source=new Uint8Array(12*1000*1000+17);
  const chunks=Store.chunkBytes(source);
  assert.equal(chunks.length,3);
  assert.equal(chunks[0].byteLength,5*1000*1000);
  assert.equal(chunks[1].byteLength,5*1000*1000);
  assert.equal(chunks[2].byteLength,2*1000*1000+17);
  assert.equal(chunks.reduce((sum,chunk)=>sum+chunk.byteLength,0),source.byteLength);
});

test("70 MB Free and 500 MB Premium quotas fit within the chunk-count ceiling",()=>{
  assert.equal(Math.ceil(Store.FREE_QUOTA_BYTES/Store.CHUNK_BYTES),14);
  assert.equal(Math.ceil(Store.PREMIUM_QUOTA_BYTES/Store.CHUNK_BYTES),100);
  assert.equal(Math.ceil(Store.PREMIUM_QUOTA_BYTES/Store.CHUNK_BYTES)<=Store.MAX_CHUNKS,true);
});

test("chunk names are fixed-width and lexically sortable",()=>{
  assert.equal(Store.chunkName(0),"chunk-00000.bin");
  assert.equal(Store.chunkName(99),"chunk-00099.bin");
});
