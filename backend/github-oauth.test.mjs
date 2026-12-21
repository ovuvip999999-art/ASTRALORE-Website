import test from "node:test";
import assert from "node:assert/strict";
import {buildGitHubAuthorizationUrl,exchangeGitHubAuthorizationCode,fetchGitHubAccount,listGitHubRepositories,getGitHubRepository,readGitHubFile,searchGitHubIssues,createGitHubIssue,commentGitHubIssue} from "./github-oauth.mjs";
const token="gho_"+("x".repeat(40));
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});}
test("builds least-required GitHub OAuth URL with PKCE and explicit scopes",()=>{
 const url=new URL(buildGitHubAuthorizationUrl({clientId:"client",redirectUri:"https://worker.example/oauth/github/callback",state:"signed",codeChallenge:"challenge"}));
 assert.equal(url.origin,"https://github.com");assert.equal(url.searchParams.get("scope"),"repo read:user user:email workflow");assert.equal(url.searchParams.get("code_challenge_method"),"S256");
});
test("exchanges OAuth code and rejects missing repository scope",async()=>{
 const result=await exchangeGitHubAuthorizationCode({code:"code",verifier:"verifier",clientId:"id",clientSecret:"secret",redirectUri:"https://worker.example/cb",fetchImpl:async()=>response({access_token:token,scope:"repo read:user workflow"})});
 assert.equal(result.access_token,token);assert.ok(result.scope.includes("repo"));
 await assert.rejects(()=>exchangeGitHubAuthorizationCode({code:"code",verifier:"verifier",clientId:"id",clientSecret:"secret",redirectUri:"https://worker.example/cb",fetchImpl:async()=>response({access_token:token,scope:"read:user workflow"})}),/insufficient scope/i);\n await assert.rejects(()=>exchangeGitHubAuthorizationCode({code:"code",verifier:"verifier",clientId:"id",clientSecret:"secret",redirectUri:"https://worker.example/cb",fetchImpl:async()=>response({access_token:token,scope:"repo read:user"})}),/insufficient scope/i);
});
test("verifies GitHub identity using numeric account id and login",async()=>{
 const calls=[];const account=await fetchGitHubAccount(token,async (url,options)=>{calls.push({url:String(url),headers:options.headers});return String(url).endsWith("/emails")?response([{primary:true,verified:true,email:"dev@example.com"}]):response({id:42,login:"octocat"});});
 assert.equal(account.externalAccountId,"42");assert.equal(account.accountLabel,"@octocat");assert.equal(calls.length,2);assert.equal(calls[0].headers["User-Agent"],"ASTRA/1.0 (GitHub integration)");assert.equal(calls[1].headers["User-Agent"],"ASTRA/1.0 (GitHub integration)");
});
test("classifies GitHub 403 account lookup failures without exposing raw response details",async()=>{
 const cases=[
  [response({message:"Resource not accessible by integration"},403),"GITHUB_API_FORBIDDEN_SCOPE_OR_ACCESS"],
  [response({message:"This organization has restricted OAuth app access by policy"},403),"GITHUB_API_FORBIDDEN_ORG_POLICY"],
  [response({message:"SAML single sign-on is required"},403),"GITHUB_API_FORBIDDEN_SSO_REQUIRED"],
  [new Response(JSON.stringify({message:"Resource forbidden"}),{status:403,headers:{"X-GitHub-SSO":"required; url=https://example.invalid/secret"}}),"GITHUB_API_FORBIDDEN_SSO_REQUIRED"],
  [new Response(JSON.stringify({message:"API rate limit exceeded"}),{status:403,headers:{"X-RateLimit-Remaining":"0"}}),"GITHUB_API_FORBIDDEN_RATE_LIMITED"],
  [response({message:"You have triggered an abuse detection mechanism"},403),"GITHUB_API_FORBIDDEN_ABUSE_LIMITED"],
  [response({message:"Forbidden"},403),"GITHUB_API_FORBIDDEN_GENERIC"]
 ];
 for(const [res,code] of cases){
  await assert.rejects(()=>fetchGitHubAccount(token,async()=>res),error=>error.code===code&&error.httpStatus===403);
 }
 const diagnosticResponse=new Response("<html>edge denied</html>",{status:403,headers:{
  "Content-Type":"text/html; charset=utf-8","X-GitHub-Request-Id":"ABC123:DEF456:789",
  "X-RateLimit-Resource":"core","X-RateLimit-Limit":"5000","X-RateLimit-Remaining":"4999",
  "X-RateLimit-Reset":"1900000000","Retry-After":"0"
 }});
 await assert.rejects(()=>fetchGitHubAccount(token,async()=>diagnosticResponse),error=>{
  assert.equal(error.githubDiagnostics.contentType,"text/html; charset=utf-8");
  assert.equal(error.githubDiagnostics.requestId,"ABC123:DEF456:789");
  assert.equal(error.githubDiagnostics.rateLimitResource,"core");
  assert.equal(error.githubDiagnostics.bodyType,"html");
  assert.equal(error.githubDiagnostics.message,"");
  assert.equal(JSON.stringify(error.githubDiagnostics).includes(token),false);
  return error.code==="GITHUB_API_FORBIDDEN_RATE_LIMITED";
 });
});
test("lists private repositories and returns bounded metadata",async()=>{
 const result=await listGitHubRepositories({accessToken:token,fetchImpl:async()=>response([{id:1,full_name:"owner/private",private:true,default_branch:"main",permissions:{pull:true,push:false}}])});
 assert.equal(result.repositories[0].private,true);assert.equal(result.repositories[0].permissions.pull,true);
});
test("reads repository metadata, verified branch names, and bounded UTF-8 file contents",async()=>{
 const repoCalls=[];
 const repo=await getGitHubRepository({accessToken:token,repositoryFullName:"owner/private",fetchImpl:async url=>{repoCalls.push(String(url));const parsed=new URL(String(url));return parsed.pathname.endsWith("/branches")?response(parsed.searchParams.get("page")==="1"?[{name:"main"},{name:"feature/demo"}]:[]):response({full_name:"owner/private",private:true,default_branch:"main"});}});
 assert.equal(repo.private,true);assert.equal(repo.defaultBranch,"main");assert.deepEqual(repo.branches,["main","feature/demo"]);assert.equal(repoCalls.length,2);
 const file=await readGitHubFile({accessToken:token,repositoryFullName:"owner/private",path:"src/index.js",fetchImpl:async()=>response({type:"file",sha:"abc",size:3,content:btoa("hey"),html_url:"https://github.com/owner/private/blob/main/src/index.js"})});
 assert.equal(file.content,"hey");
 await assert.rejects(()=>readGitHubFile({accessToken:token,repositoryFullName:"owner/private",path:"../secret",fetchImpl:async()=>response({})}),/path is invalid/i);
});
test("reads source files larger than 5 KB within the bounded 10 KB limit",async()=>{
 const source="export const source = \""+("x".repeat(6000))+"\";";
 const file=await readGitHubFile({
  accessToken:token,repositoryFullName:"owner/private",path:"backend/intent-router.mjs",
  ref:"preview/astra-neural-core-integration-2026-12-20",
  fetchImpl:async url=>{
   const parsed=new URL(String(url));
   assert.equal(parsed.searchParams.get("ref"),"preview/astra-neural-core-integration-2026-12-20");
   return response({type:"file",sha:"d".repeat(40),size:source.length,content:btoa(source),html_url:"https://github.com/owner/private/blob/preview/backend/intent-router.mjs"});
  }
 });
 assert.equal(file.content,source);
 assert.ok(file.size>5000);
 assert.ok(file.size<=10000);
});

test("paginates repository branches in bounded pages",async()=>{
 const calls=[];
 const result=await getGitHubRepository({accessToken:token,repositoryFullName:"owner/project",branchPage:2,fetchImpl:async url=>{calls.push(String(url));const parsed=new URL(String(url));return parsed.pathname.endsWith("/branches")?response([{name:"feature/21"},{name:"feature/22"}]):response({full_name:"owner/project",private:false,default_branch:"main"});}});
 assert.equal(calls.length,2);assert.match(calls[1],/per_page=20/);assert.match(calls[1],/page=2/);
 assert.deepEqual(result.branches,["feature/21","feature/22"]);assert.equal(result.branchPage,2);assert.equal(result.branchPageSize,20);assert.equal(result.hasMoreBranches,false);assert.equal(result.branchListingAvailable,true);
});

test("reports whether another branch page exists using GitHub pagination headers",async()=>{
 const result=await getGitHubRepository({accessToken:token,repositoryFullName:"owner/project",fetchImpl:async url=>String(url).endsWith("/branches?per_page=20&page=1")
  ?new Response(JSON.stringify([{name:"main"}]),{status:200,headers:{"Content-Type":"application/json","Link":"<https://api.github.com/repos/owner/project/branches?per_page=20&page=2>; rel=\"next\""}})
  :response({full_name:"owner/project",private:false,default_branch:"main"})});
 assert.equal(result.hasMoreBranches,true);
});

test("verifies an explicitly selected branch and returns a bounded recursive file inventory",async()=>{
 const calls=[];
 const result=await getGitHubRepository({accessToken:token,repositoryFullName:"owner/project",ref:"feature/demo",fetchImpl:async(url)=>{
  const value=String(url);calls.push(value);const parsed=new URL(value);
  if(parsed.pathname.endsWith("/branches/feature%2Fdemo"))return response({name:"feature/demo",commit:{sha:"a".repeat(40)}});
  if(parsed.pathname.endsWith("/git/commits/"+"a".repeat(40)))return response({tree:{sha:"b".repeat(40)}}); if(parsed.pathname.endsWith("/git/trees/"+"b".repeat(40)))return response({tree:[{type:"tree",path:"src"},{type:"blob",path:"src/index.js"},{type:"blob",path:"package.json"}]});
  if(parsed.pathname.endsWith("/branches"))return response([{name:"main"}]);
  return response({full_name:"owner/project",private:false,default_branch:"main"});
 }});
 assert.equal(result.ref,"feature/demo");assert.equal(result.refVerified,true);assert.equal(result.treeAvailable,true);
 assert.deepEqual(result.filePaths,["src/index.js","package.json"]);assert.equal(result.treeTruncated,false);
 assert.ok(calls.some(url=>url.includes("/branches/feature%2Fdemo")));
 assert.ok(calls.some(url=>url.includes("/git/commits/"+"a".repeat(40)))); assert.ok(calls.some(url=>url.includes("/git/trees/"+"b".repeat(40)+"?recursive=1")));
 await assert.rejects(()=>getGitHubRepository({accessToken:token,repositoryFullName:"owner/project",ref:"bad ref",fetchImpl:async()=>response({})}),/branch name is invalid/i);
});
test("searches issues in a fixed repository scope",async()=>{
 let requested="";const result=await searchGitHubIssues({accessToken:token,repositoryFullName:"owner/private",query:"bug",fetchImpl:async url=>{requested=String(url);return response({total_count:1,items:[{number:3,title:"Bug",state:"open",html_url:"https://github.com/owner/private/issues/3"}]});}});
 assert.match(requested,/repo%3Aowner%2Fprivate/);assert.equal(result.issues[0].number,3);
});
test("creates issues and comments only through validated repository-scoped endpoints",async()=>{
 const calls=[];const issue=await createGitHubIssue({accessToken:token,repositoryFullName:"owner/private",title:"Bug",body:"Details",fetchImpl:async(url,init)=>{calls.push({url:String(url),init});return response({number:4,title:"Bug",html_url:"https://github.com/owner/private/issues/4"});}});
 const comment=await commentGitHubIssue({accessToken:token,repositoryFullName:"owner/private",issueNumber:4,body:"Repro confirmed",fetchImpl:async(url,init)=>{calls.push({url:String(url),init});return response({html_url:"https://github.com/owner/private/issues/4#issuecomment-1"});}});
 assert.equal(issue.status,"issue_created");assert.equal(comment.status,"comment_created");assert.equal(calls.length,2);assert.ok(calls.every(call=>call.init.method==="POST"));
});


test("creates a feature branch from a verified base ref",async()=>{
 const calls=[];
 const result=await (await import("./github-oauth.mjs")).createGitHubBranch({
  accessToken:token,repositoryFullName:"owner/private",branchName:"feature/astra-create",baseBranch:"main",
  fetchImpl:async(url,init={})=>{calls.push({url:String(url),init});return calls.length===1
   ?response({object:{sha:"a".repeat(40)}})
   :response({ref:"refs/heads/feature/astra-create",object:{sha:"a".repeat(40)}});}
 });
 assert.equal(result.status,"branch_created");assert.equal(result.commitSha,"a".repeat(40));
 assert.equal(calls.length,2);assert.equal(calls[1].init.method,"POST");
});
test("creates and updates bounded UTF-8 files only on an explicit branch",async()=>{
 const calls=[];
 const api=async(url,init)=>{calls.push({url:String(url),init});return response({content:{path:"src/hello.txt",html_url:"https://github.com/owner/private/blob/feature/test/src/hello.txt"},commit:{sha:"b".repeat(40)}});};
 const {createGitHubFile,updateGitHubFile}=await import("./github-oauth.mjs");
 const created=await createGitHubFile({accessToken:token,repositoryFullName:"owner/private",path:"src/hello.txt",branch:"feature/test",content:"hello 🌟",fetchImpl:api});
 const updated=await updateGitHubFile({accessToken:token,repositoryFullName:"owner/private",path:"src/hello.txt",branch:"feature/test",sha:"c".repeat(40),content:"updated ✓",fetchImpl:api});
 assert.equal(created.status,"file_created");assert.equal(updated.status,"file_updated");
 assert.equal(calls.length,2);assert.equal(calls[0].init.method,"PUT");
 const payload=JSON.parse(calls[0].init.body);
 assert.equal(new TextDecoder().decode(Uint8Array.from(atob(payload.content),ch=>ch.charCodeAt(0))),"hello 🌟");
 assert.equal(JSON.parse(calls[1].init.body).sha,"c".repeat(40));
 await assert.rejects(()=>createGitHubFile({accessToken:token,repositoryFullName:"owner/private",path:"../secret",branch:"feature/test",content:"bad",fetchImpl:api}),/invalid/i);
});

test("captures sanitized HTML 403 edge diagnostics without scripts or secrets",async()=>{
 const html='<!doctype html><html><head><title>Access denied</title><script>const token="do-not-log-this";</script></head><body><h1>Request blocked</h1><p>Reference ID: edge-123</p></body></html>';
 const res=new Response(html,{status:403,headers:{
  "Content-Type":"text/html; charset=utf-8","Server":"edge-gateway","Via":"1.1 proxy",
  "CF-Ray":"ray-123","X-Request-Id":"upstream-456"
 }});
 await assert.rejects(()=>fetchGitHubAccount(token,async()=>res),error=>{
  const d=error.githubDiagnostics;
  assert.equal(d.endpoint,"GET /user");
  assert.equal(d.bodyType,"html");
  assert.equal(d.htmlTitle,"Access denied");
  assert.match(d.htmlText,/Request blocked/);
  assert.match(d.htmlText,/edge-123/);
  assert.equal(d.server,"edge-gateway");
  assert.equal(d.via,"1.1 proxy");
  assert.equal(d.cfRay,"ray-123");
  assert.equal(d.upstreamRequestId,"upstream-456");
  assert.equal(d.htmlText.includes("do-not-log-this"),false);
  assert.equal(JSON.stringify(d).includes(token),false);
  return error.code==="GITHUB_API_FORBIDDEN_GENERIC";
 });
});

test("dispatches only allowlisted GitHub Actions workflows from feature branches",async()=>{
 const {dispatchGitHubBuild}=await import("./github-oauth.mjs");
 let call;
 const result=await dispatchGitHubBuild({accessToken:token,repositoryFullName:"owner/private",target:"android",ref:"feature/demo",projectPath:"android",fetchImpl:async(url,init)=>{call={url:String(url),init};return new Response(null,{status:204});}});
 assert.equal(result.status,"build_dispatched");assert.match(call.url,/astra-android-build.yml\/dispatches$/);
 assert.equal(call.init.method,"POST");assert.deepEqual(JSON.parse(call.init.body),{ref:"feature/demo",inputs:{ref:"feature/demo",project_path:"android"}});
 await assert.rejects(()=>dispatchGitHubBuild({accessToken:token,repositoryFullName:"owner/private",target:"android",ref:"main",projectPath:"android",fetchImpl:async()=>new Response(null,{status:204})}),/invalid/i);
});
test("lists build runs and exposes artifact metadata without leaking signed download URLs",async()=>{
 const {listGitHubBuildRuns,listGitHubBuildArtifacts}=await import("./github-oauth.mjs");
 const runs=await listGitHubBuildRuns({accessToken:token,repositoryFullName:"owner/private",target:"node",ref:"feature/demo",fetchImpl:async url=>{assert.match(String(url),/astra-node-build.yml\/runs/);return response({workflow_runs:[{id:22,status:"completed",conclusion:"success",head_branch:"feature/demo",html_url:"https://github.com/owner/private/actions/runs/22"}]});}});
 assert.equal(runs.runs[0].id,22);assert.equal(runs.runs[0].conclusion,"success");
 const artifacts=await listGitHubBuildArtifacts({accessToken:token,repositoryFullName:"owner/private",runId:22,fetchImpl:async url=>{assert.match(String(url),/actions\/runs\/22\/artifacts/);return response({artifacts:[{id:9,name:"astra-node-build",size_in_bytes:100,expired:false,expires_at:"2026-12-22T00:00:00Z"}]});}});
 assert.equal(artifacts.artifacts[0].id,9);assert.match(artifacts.artifacts[0].downloadPageUrl,/actions\/runs\/22$/);
});

test("preserves slash-containing branch refs and reports the exact file-read 404 target",async()=>{
 const expectedRef="preview/astra-neural-core-integration-2026-12-20";
 let requestedUrl="";
 const notFound={
  ok:false,status:404,
  url:"https://api.github.com/repos/owner/project/contents/backend/worker.js?ref=preview%2Fastra-neural-core-integration-2026-12-20",
  headers:new Headers({"Content-Type":"application/json","X-GitHub-Request-Id":"READ404:TRACE"}),
  text:async()=>JSON.stringify({message:"Not Found"})
 };
 await assert.rejects(()=>readGitHubFile({
  accessToken:token,repositoryFullName:"owner/project",path:"backend/worker.js",ref:expectedRef,
  fetchImpl:async url=>{requestedUrl=String(url);return notFound;}
 }),error=>{
  const parsed=new URL(requestedUrl);
  assert.equal(parsed.searchParams.get("ref"),expectedRef);
  assert.equal(error.code,"GITHUB_API_HTTP_404");
  assert.equal(error.httpStatus,404);
  assert.equal(error.githubDiagnostics.endpoint,"GET /contents/backend/worker.js");
  assert.ok(error.githubDiagnostics.resourcePath.endsWith("/contents/backend/worker.js"));
  assert.equal(error.githubDiagnostics.requestedRef,expectedRef);
  assert.equal(error.githubDiagnostics.requestId,"READ404:TRACE");
  return true;
 });
});
