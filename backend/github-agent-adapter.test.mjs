import test from "node:test";
import assert from "node:assert/strict";
import {createAgentActionRegistry} from "./agent-runtime.mjs";
import {registerGitHubAgentActions} from "./github-agent-adapter.mjs";
import {createDeterministicGitHubIssuePlan} from "./agent-runtime.mjs";
function handlers(){const calls=[];const fn=name=>async(input)=>{calls.push({name,input});return{name};};return{calls,listRepositories:fn("list"),getRepository:fn("repo"),readFile:fn("file"),searchIssues:fn("search"),createIssue:fn("create"),commentIssue:fn("comment"),createBranch:fn("branch"),createFile:fn("createFile"),updateFile:fn("updateFile"),dispatchBuild:fn("dispatchBuild"),listBuildRuns:fn("listBuildRuns"),listBuildArtifacts:fn("listBuildArtifacts")};}
test("registers nine GitHub actions under the GitHub provider namespace",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_list_repositories"])});
 const actions=registry.describe({includeDisabled:true});
 assert.equal(actions.length,12);assert.ok(actions.every(a=>a.appId==="github"&&a.connectionRequired));
 assert.equal(actions.find(a=>a.id==="github_list_repositories").enabled,true);
 assert.equal(actions.find(a=>a.id==="github_create_issue").sideEffect,true);
});
test("validates repository names, file paths and bounded issue input",()=>{
 const registry=createAgentActionRegistry(),h=handlers();registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_read_file","github_create_issue","github_comment_issue"])});
 assert.equal(registry.validate("github_read_file",{repositoryFullName:"owner/repo",path:"src/index.js"}).ok,true);
 assert.equal(registry.validate("github_read_file",{repositoryFullName:"owner/repo",path:"../secret"}).ok,false);
 assert.equal(registry.validate("github_create_issue",{repositoryFullName:"owner/repo",title:"Fix",body:"Details"}).ok,true);
 assert.equal(registry.validate("github_create_issue",{repositoryFullName:"owner/repo",title:"bad\ntitle"}).ok,false);
 assert.equal(registry.validate("github_comment_issue",{repositoryFullName:"owner/repo",issueNumber:0,body:"hello"}).ok,false);
});
test("bounds repository detail branch pages to twenty entries",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_get_repository"])});
 assert.equal(registry.validate("github_get_repository",{repositoryFullName:"owner/repo"}).ok,true);
 assert.equal(registry.validate("github_get_repository",{repositoryFullName:"owner/repo",branchPage:2}).ok,true);
 assert.equal(registry.validate("github_get_repository",{repositoryFullName:"owner/repo",branchPage:101}).ok,false);
 assert.equal(registry.validate("github_get_repository",{repositoryFullName:"owner/repo",branchPage:1.5}).ok,false);
});

test("accepts a specific branch ref for verified repository inventory",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_get_repository"])});
 assert.equal(registry.validate("github_get_repository",{repositoryFullName:"owner/repo",ref:"feature/astra-core"}).ok,true);
 assert.equal(registry.validate("github_get_repository",{repositoryFullName:"owner/repo",ref:"bad ref"}).ok,false);
 assert.equal(registry.validate("github_get_repository",{repositoryFullName:"owner/repo",ref:"../main"}).ok,false);
});
test("requires declared write permissions for GitHub mutations",()=>{
 const registry=createAgentActionRegistry(),h=handlers();registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_create_issue"])});
 const action=registry.describe({includeDisabled:true}).find(x=>x.id==="github_create_issue");
 assert.deepEqual(action.permissions,["account.write","network.write"]);
});


test("registers branch and file creation actions as approval-gated writes",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_create_branch","github_create_file","github_update_file"])});
 const actions=registry.describe({includeDisabled:true});
 for(const id of ["github_create_branch","github_create_file","github_update_file"]){
  const action=actions.find(item=>item.id===id);
  assert.ok(action);assert.equal(action.appId,"github");assert.equal(action.sideEffect,true);
  assert.deepEqual(action.permissions,["account.write","network.write"]);
 }
 assert.equal(registry.validate("github_create_branch",{repositoryFullName:"owner/repo",branchName:"feature/new",baseBranch:"main"}).ok,true);
 assert.equal(registry.validate("github_create_file",{repositoryFullName:"owner/repo",path:"src/new.js",branch:"feature/new",content:"export default 1;"}).ok,true);
 assert.equal(registry.validate("github_update_file",{repositoryFullName:"owner/repo",path:"src/new.js",branch:"feature/new",sha:"a".repeat(40),content:"export default 2;"}).ok,true);
 assert.equal(registry.validate("github_create_file",{repositoryFullName:"owner/repo",path:"../secret",branch:"feature/new",content:"bad"}).ok,false);
 assert.equal(registry.validate("github_update_file",{repositoryFullName:"owner/repo",path:"src/new.js",branch:"feature/new",sha:"stale",content:"bad"}).ok,false);
 for(const protectedBranch of ["main","master","production","prod"]){
  assert.equal(registry.validate("github_create_file",{repositoryFullName:"owner/repo",path:"src/new.js",branch:protectedBranch,content:"bad"}).ok,false);
  assert.equal(registry.validate("github_update_file",{repositoryFullName:"owner/repo",path:"src/new.js",branch:protectedBranch,sha:"a".repeat(40),content:"bad"}).ok,false);
  assert.equal(registry.validate("github_create_branch",{repositoryFullName:"owner/repo",branchName:protectedBranch,baseBranch:"main"}).ok,false);
 }
});

test("builds a deterministic approval proposal from explicit GitHub issue fields",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_create_issue"])});
 const message="Create exactly one GitHub issue in \novuvip999999-art/ASTRALORE-Website.\n\nTitle: Test: ASTRA approval-gated GitHub actions\n\nBody: Temporary test issue for verifying ASTRA's GitHub approval flow.\n\nShow one approval request. Do not execute until I explicitly approve.";
 const plan=createDeterministicGitHubIssuePlan(message,registry);
 assert.deepEqual(plan,{steps:[{action:"github_create_issue",input:{
  repositoryFullName:"ovuvip999999-art/ASTRALORE-Website",
  title:"Test: ASTRA approval-gated GitHub actions",
  body:"Temporary test issue for verifying ASTRA's GitHub approval flow."
 }}]});
 assert.equal(createDeterministicGitHubIssuePlan("Create exactly one GitHub issue in owner/repo.",registry),null);
 const disabled=createAgentActionRegistry();
 registerGitHubAgentActions(disabled,{handlers:h,enabledActions:new Set()});
 assert.equal(createDeterministicGitHubIssuePlan(message,disabled),null);
});

test("registers build dispatch as an approval-gated write and run/artifact lookup as read-only",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_dispatch_build","github_list_build_runs","github_list_build_artifacts"])});
 const actions=registry.describe({includeDisabled:true});
 const dispatch=actions.find(a=>a.id==="github_dispatch_build");
 assert.equal(dispatch.sideEffect,true);assert.deepEqual(dispatch.permissions,["account.write","network.write"]);
 assert.equal(registry.validate("github_dispatch_build",{repositoryFullName:"owner/repo",target:"android",ref:"feature/app",projectPath:"android"}).ok,true);
 assert.equal(registry.validate("github_dispatch_build",{repositoryFullName:"owner/repo",target:"android",ref:"main",projectPath:"android"}).ok,false);
 assert.equal(registry.validate("github_dispatch_build",{repositoryFullName:"owner/repo",target:"node",ref:"feature/app",projectPath:"../oops"}).ok,false);
 assert.equal(actions.find(a=>a.id==="github_list_build_runs").sideEffect,false);
 assert.equal(registry.validate("github_list_build_artifacts",{repositoryFullName:"owner/repo",runId:42}).ok,true);
});

test("dispatching a build cannot execute without exact single-use approval",async()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_dispatch_build"])});
 const input={repositoryFullName:"owner/repo",target:"node",ref:"feature/app",projectPath:"web"};
 const context={permissions:["account.write","network.write"],connectedApps:["github"],userId:"user-1",idempotencyKey:"build-key-1234567890"};
 const denied=await registry.execute("github_dispatch_build",input,context);
 assert.equal(denied.ok,false);
 const approved=await registry.execute("github_dispatch_build",input,{...context,verifyApproval:async()=>true});
 assert.equal(approved.ok,true);
 assert.equal(approved.output.name,"dispatchBuild");
});
