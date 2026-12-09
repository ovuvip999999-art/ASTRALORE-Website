(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;root.AstraWorkspaceCore=api})(typeof globalThis!=="undefined"?globalThis:this,function(){
  "use strict";
  const VERSION=1,MAX_ITEMS=2000;
  const id=()=>typeof crypto!=="undefined"&&crypto.randomUUID?crypto.randomUUID():"item-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,9);
  const clean=(v,max=4000)=>String(v??"").trim().slice(0,max);
  const stamp=()=>new Date().toISOString();
  function emptyState(){return {version:VERSION,projects:[],tasks:[],notes:[],updatedAt:stamp()}}
  function normalizeState(input){
    if(!input||typeof input!=="object"||Array.isArray(input))throw new Error("Backup must contain a workspace object.");
    const s=emptyState();
    for(const key of ["projects","tasks","notes"]){if(!Array.isArray(input[key]))throw new Error("Backup is missing "+key+".");if(input[key].length>MAX_ITEMS)throw new Error("Backup contains too many "+key+".");if(input[key].some(item=>!item||typeof item!=="object"||Array.isArray(item)))throw new Error("Backup contains an invalid "+key+" item.");}
    s.projects=input.projects.map(x=>({id:clean(x.id,100)||id(),name:clean(x.name,100),description:clean(x.description,1000),color:clean(x.color,20)||"violet",createdAt:clean(x.createdAt,40)||stamp()})).filter(x=>x.name);
    const projectIds=new Set(s.projects.map(x=>x.id));
    s.tasks=input.tasks.map(x=>({id:clean(x.id,100)||id(),title:clean(x.title,180),description:clean(x.description,1200),projectId:projectIds.has(x.projectId)?x.projectId:"",dueDate:/^\d{4}-\d{2}-\d{2}$/.test(x.dueDate||"")?x.dueDate:"",priority:["low","normal","high"].includes(x.priority)?x.priority:"normal",done:Boolean(x.done),createdAt:clean(x.createdAt,40)||stamp()})).filter(x=>x.title);
    s.notes=input.notes.map(x=>({id:clean(x.id,100)||id(),title:clean(x.title,140)||"Untitled note",body:clean(x.body,12000),projectId:projectIds.has(x.projectId)?x.projectId:"",updatedAt:clean(x.updatedAt,40)||stamp()}));
    s.updatedAt=stamp();return s;
  }
  function progress(state,projectId){const list=state.tasks.filter(t=>t.projectId===projectId);return list.length?Math.round(list.filter(t=>t.done).length/list.length*100):0}
  function search(state,query){const q=clean(query,200).toLowerCase();if(!q)return {projects:state.projects,tasks:state.tasks,notes:state.notes};const has=x=>[x.name,x.title,x.description,x.body].some(v=>String(v||"").toLowerCase().includes(q));return {projects:state.projects.filter(has),tasks:state.tasks.filter(has),notes:state.notes.filter(has)}}
  return {VERSION,emptyState,normalizeState,progress,search,id,stamp,clean};
});