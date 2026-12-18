import test from "node:test";
import assert from "node:assert/strict";
import {createAgentActionRegistry} from "./agent-runtime.mjs";
import {registerGitHubAgentActions} from "./github-agent-adapter.mjs";
import {createDeterministicGitHubIssuePlan} from "./agent-runtime.mjs";
function handlers(){const calls=[];const fn=name=>async(input)=>{calls.push({name,input});return{name};};return{calls,listRepositories:fn("list"),getRepository:fn("repo"),readFile:fn("file"),searchIssues:fn("search"),createIssue:fn("create"),commentIssue:fn("comment")};}
test("registers six GitHub actions under the GitHub provider namespace",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_list_repositories"])});
 const actions=registry.describe({includeDisabled:true});
 assert.equal(actions.length,6);assert.ok(actions.every(a=>a.appId==="github"&&a.connectionRequired));
 assert.equal(actions.find(a=>a.id==="github_list_repositories").enabled,true);
 assert.equal(actions.find(a=>a.id==="github_create_issue").sideEffect,true);
});
test("validates repository names, file paths and bounded issue input",()=>{
 const registry=createAgentActionRegistry(),h=handlers();registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_read_file","github_create_issue","github_comment_issue"])});
 assert.equal(registry.validate("github_read_file",{repositoryFullName:"owner/repo",path:"src/index.js"}).ok,true);
 assert.equal(registry.validate("github_read_file",{repositoryFullName:"owner/repo",path:"../secret"}).ok,false);
 assert.equal(registry.validate("github_create_issue",{repositoryFullName:"owner/repo",title:"Fix",body:"Details"}).ok,true);
 assert.equal(registry.validate("github_create_issue",{repositoryFullName:"owner/repo",title:"bad\\ntitle"}).ok,false);
 assert.equal(registry.validate("github_comment_issue",{repositoryFullName:"owner/repo",issueNumber:0,body:"hello"}).ok,false);
});
test("requires declared write permissions for GitHub mutations",()=>{
 const registry=createAgentActionRegistry(),h=handlers();registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_create_issue"])});
 const action=registry.describe({includeDisabled:true}).find(x=>x.id==="github_create_issue");
 assert.deepEqual(action.permissions,["account.write","network.write"]);
});

test("builds a deterministic approval proposal from explicit GitHub issue fields",()=>{
 const registry=createAgentActionRegistry(),h=handlers();
 registerGitHubAgentActions(registry,{handlers:h,enabledActions:new Set(["github_create_issue"])});
 const message="Create exactly one GitHub issue in \\novuvip999999-art/ASTRALORE-Website.\\n\\nTitle: Test: ASTRA approval-gated GitHub actions\\n\\nBody: Temporary test issue for verifying ASTRA's GitHub approval flow.\\n\\nShow one approval request. Do not execute until I explicitly approve.";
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
