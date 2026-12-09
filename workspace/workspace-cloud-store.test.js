"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const Store=require("./workspace-cloud-store.js");

test("free accounts receive a 70 MiB workspace quota",()=>{
  assert.equal(Store.quotaForPlan("free"),70*1024*1024);
  assert.equal(Store.quotaForPlan(null),70*1024*1024);
});

test("premium accounts receive a 500 MiB workspace quota",()=>{
  assert.equal(Store.quotaForPlan("premium"),500*1024*1024);
});

test("workspace snapshots are split into chunks no larger than 5 MiB",()=>{
  const source=new Uint8Array(12*1024*1024+17);
  const chunks=Store.chunkBytes(source);
  assert.equal(chunks.length,3);
  assert.equal(chunks[0].byteLength,5*1024*1024);
  assert.equal(chunks[1].byteLength,5*1024*1024);
  assert.equal(chunks[2].byteLength,2*1024*1024+17);
  assert.equal(chunks.reduce((sum,chunk)=>sum+chunk.byteLength,0),source.byteLength);
});

test("a full 500 MiB premium snapshot fits exactly 100 chunks",()=>{
  const chunks=Store.chunkBytes(new Uint8Array(Store.PREMIUM_QUOTA_BYTES));
  assert.equal(chunks.length,100);
  assert.equal(chunks.every(chunk=>chunk.byteLength<=Store.CHUNK_BYTES),true);
});

test("chunk names are fixed-width and lexically sortable",()=>{
  assert.equal(Store.chunkName(0),"chunk-00000.bin");
  assert.equal(Store.chunkName(99),"chunk-00099.bin");
});
