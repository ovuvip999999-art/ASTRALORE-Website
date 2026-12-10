"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),Core=require("./workspace-core.js");
test("empty workspace has all collections and version",()=>{const s=Core.emptyState();assert.equal(s.version,1);assert.deepEqual([s.projects,s.tasks,s.notes],[[],[],[]])});
test("normalizes projects, tasks and notes while retaining valid links",()=>{const s=Core.normalizeState({projects:[{id:"p1",name:"Study"}],tasks:[{id:"t1",title:"Revise",projectId:"p1",priority:"high"}],notes:[{id:"n1",title:"Plan",body:"Week one",projectId:"p1"}]});assert.equal(s.tasks[0].projectId,"p1");assert.equal(s.notes[0].projectId,"p1");assert.equal(s.tasks[0].priority,"high")});
test("orphaned project references become unassigned",()=>{const s=Core.normalizeState({projects:[],tasks:[{title:"Task",projectId:"missing"}],notes:[{title:"Note",projectId:"missing"}]});assert.equal(s.tasks[0].projectId,"");assert.equal(s.notes[0].projectId,"")});
test("rejects malformed and oversized backups",()=>{assert.throws(()=>Core.normalizeState(null));assert.throws(()=>Core.normalizeState({projects:[],tasks:[],notes:[...Array(2001)].map(()=>({title:"x"}))}))});
test("progress counts only completed project tasks",()=>{const s={tasks:[{projectId:"p",done:true},{projectId:"p",done:false},{projectId:"q",done:true}]};assert.equal(Core.progress(s,"p"),50);assert.equal(Core.progress(s,"missing"),0)});
test("search is case-insensitive across content types",()=>{const s={projects:[{name:"Biology"}],tasks:[{title:"Read NCERT"}],notes:[{title:"Idea",body:"Artemis"}]};assert.equal(Core.search(s,"biology").projects.length,1);assert.equal(Core.search(s,"ncert").tasks.length,1);assert.equal(Core.search(s,"ARTEMIS").notes.length,1)});

test("rejects null and non-object collection entries",()=>{assert.throws(()=>Core.normalizeState({projects:[null],tasks:[],notes:[]}));assert.throws(()=>Core.normalizeState({projects:[],tasks:[[]],notes:[]}));});
