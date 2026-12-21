const AUTHORIZE = "https://github.com/login/oauth/authorize";
const TOKEN = "https://github.com/login/oauth/access_token";
const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const MAX_TOKEN = 8192;
function safeText(value, max=180) {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,max) : "";
}
function validToken(value) { return typeof value === "string" && value.length >= 20 && value.length <= MAX_TOKEN; }
export function buildGitHubAuthorizationUrl({clientId,redirectUri,state,codeChallenge}) {
  if (![clientId,redirectUri,state,codeChallenge].every(v=>typeof v==="string"&&v.length)) throw new Error("GitHub OAuth configuration is incomplete.");
  const url=new URL(AUTHORIZE);
  url.search=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,scope:"repo read:user user:email workflow",state,code_challenge:codeChallenge,code_challenge_method:"S256"}).toString();
  return url.toString();
}
export async function exchangeGitHubAuthorizationCode({code,verifier,clientId,clientSecret,redirectUri,fetchImpl=fetch}) {
  const response=await fetchImpl(TOKEN,{method:"POST",headers:{"Accept":"application/json","Content-Type":"application/json","User-Agent":"ASTRA/1.0 (GitHub OAuth integration)"},body:JSON.stringify({client_id:clientId,client_secret:clientSecret,code,redirect_uri:redirectUri,code_verifier:verifier})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.error) { const error=new Error("GitHub authorization token exchange failed.");error.code=typeof data.error==="string"&&/^[a-z_]{2,48}$/.test(data.error)?data.error:"token_exchange_failed";throw error; }
  if(!validToken(data.access_token)) throw new Error("GitHub did not return a valid access token.");
  const scopes=typeof data.scope==="string"?data.scope.split(/[ ,]+/).filter(Boolean):[];
  if(!scopes.includes("repo")||!scopes.includes("read:user")||!scopes.includes("workflow")) {const error=new Error("GitHub returned an insufficient scope set.");error.code="scope_mismatch";throw error;}
  return {access_token:data.access_token,token_type:"Bearer",scope:scopes.join(" "),expires_in:Number.isFinite(data.expires_in)?Math.min(Math.max(data.expires_in,60),31536000):null,refresh_token:validToken(data.refresh_token)?data.refresh_token:null,refresh_token_expires_in:Number.isFinite(data.refresh_token_expires_in)?data.refresh_token_expires_in:null};
}
function htmlDiagnostics(raw) {
  const html=typeof raw==="string"?raw.slice(0,12000):"";
  const titleMatch=html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title=titleMatch?titleMatch[1].replace(/<[^>]*>/g," "):"";
  const visible=html.replace(/<!--[\s\S]*?-->/g," ")
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ")
    .replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ")
    .replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">")
    .replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'")
    .replace(/\s+/g," ").trim();
  return {htmlTitle:safeText(title,100),htmlText:safeText(visible,200)};
}
async function githubJson(response, endpoint="unknown") {
  const rawBody=await response.text().catch(()=>"");
  let data={};
  try { data=rawBody?JSON.parse(rawBody):{}; } catch {}
  if(!response.ok) {
    const error=new Error("GitHub API request failed.");
    error.httpStatus=response.status;
    const responseMessage=typeof data.message==="string"?safeText(data.message,160):"";
    const contentType=safeText(response.headers?.get?.("content-type")||"",80);
    const isHtml=/text\/html/i.test(contentType)||/<html[\s>]/i.test(rawBody);
    let responseHost="";
    try { responseHost=new URL(response.url).hostname; } catch {}
    const html=isHtml?htmlDiagnostics(rawBody):{htmlTitle:"",htmlText:""};
    error.githubDiagnostics={
      endpoint:safeText(endpoint,180),
      resourcePath:(()=>{try{return safeText(new URL(response.url).pathname,300);}catch{return "";}})(),
      requestedRef:(()=>{try{return safeText(new URL(response.url).searchParams.get("ref")||"",240);}catch{return "";}})(),
      contentType,
      responseHost:safeText(responseHost,100),
      server:safeText(response.headers?.get?.("server")||"",100),
      via:safeText(response.headers?.get?.("via")||"",120),
      cfRay:safeText(response.headers?.get?.("cf-ray")||"",100),
      xCache:safeText(response.headers?.get?.("x-cache")||"",100),
      xServedBy:safeText(response.headers?.get?.("x-served-by")||"",100),
      requestId:safeText(response.headers?.get?.("x-github-request-id")||"",100),
      upstreamRequestId:safeText(response.headers?.get?.("x-request-id")||response.headers?.get?.("x-correlation-id")||"",100),
      rateLimitResource:safeText(response.headers?.get?.("x-ratelimit-resource")||"",40),
      rateLimitLimit:safeText(response.headers?.get?.("x-ratelimit-limit")||"",20),
      rateLimitRemaining:safeText(response.headers?.get?.("x-ratelimit-remaining")||"",20),
      rateLimitReset:safeText(response.headers?.get?.("x-ratelimit-reset")||"",20),
      retryAfter:safeText(response.headers?.get?.("retry-after")||"",40),
      ssoRequired:/required/i.test(response.headers?.get?.("x-github-sso")||""),
      bodyType:responseMessage?"json_error_message":Object.keys(data).length?"json_object":isHtml?"html":"non_json_or_empty",
      htmlTitle:html.htmlTitle,
      htmlText:html.htmlText,
      message:responseMessage
    };
    if(response.status===401) error.code="GITHUB_API_UNAUTHORIZED";
    else if(response.status===403) {
      const message=typeof data.message==="string"?data.message.toLowerCase():"";
      const sso= response.headers?.get?.("x-github-sso")||"";
      const remaining=response.headers?.get?.("x-ratelimit-remaining");
      const retryAfter=response.headers?.get?.("retry-after");
      if(/required/i.test(sso)||/saml|single sign.on/i.test(message)) error.code="GITHUB_API_FORBIDDEN_SSO_REQUIRED";
      else if(remaining==="0"||!!retryAfter) error.code="GITHUB_API_FORBIDDEN_RATE_LIMITED";
      else if(/abuse|secondary rate limit/i.test(message)) error.code="GITHUB_API_FORBIDDEN_ABUSE_LIMITED";
      else if(/ip allow.?list|ip address.*(not|denied)|organization.*(restrict|policy|access)|oauth app.*(restrict|block|deny)|application.*(not authorized|access restricted)|account.*(suspend|restrict)/i.test(message)) error.code="GITHUB_API_FORBIDDEN_ORG_POLICY";
      else if(/resource not accessible by (integration|personal access token)|must have .*scope|scope .*required|permission|insufficient.*(scope|permission)/i.test(message)) error.code="GITHUB_API_FORBIDDEN_SCOPE_OR_ACCESS";
      else error.code="GITHUB_API_FORBIDDEN_GENERIC";
    } else error.code="GITHUB_API_HTTP_"+response.status;
    throw error;
  }
  return data;
}
export async function refreshGitHubAccessToken({refreshToken,clientId,clientSecret,fetchImpl=fetch}) {
 if(!validToken(refreshToken)||typeof clientId!=="string"||!clientId||typeof clientSecret!=="string"||!clientSecret)throw new Error("GitHub refresh configuration or token is invalid.");
 const response=await fetchImpl(TOKEN,{method:"POST",headers:{"Accept":"application/json","Content-Type":"application/json"},body:JSON.stringify({client_id:clientId,client_secret:clientSecret,grant_type:"refresh_token",refresh_token:refreshToken})});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.error){const error=new Error("GitHub refresh token was rejected.");error.code=typeof data.error==="string"&&/^[a-z_]{2,48}$/.test(data.error)?data.error:"refresh_failed";throw error;}
 if(!validToken(data.access_token)||!validToken(data.refresh_token))throw new Error("GitHub returned an incomplete refreshed-token response.");
 return {access_token:data.access_token,refresh_token:data.refresh_token,token_type:"Bearer",scope:typeof data.scope==="string"?data.scope:"repo read:user user:email workflow",expires_in:Number.isFinite(data.expires_in)?Math.min(Math.max(data.expires_in,60),31536000):28800,refresh_token_expires_in:Number.isFinite(data.refresh_token_expires_in)?data.refresh_token_expires_in:null};
}
export async function fetchGitHubAccount(accessToken,fetchImpl=fetch) {
  if(!validToken(accessToken)) throw new Error("GitHub access token is invalid.");
  // The authenticated /user response is the identity authority. Email is optional
  // metadata, so an unavailable /user/emails endpoint must not block connection.
  const user=await fetchImpl(API+"/user",{headers:headers(accessToken)}).then(response=>githubJson(response,"GET /user"));
  if(!Number.isInteger(user.id)||typeof user.login!=="string") throw new Error("GitHub account identity could not be verified.");
  let emails=[];
  try {
    const result=await fetchImpl(API+"/user/emails",{headers:headers(accessToken)}).then(githubJson);
    if(Array.isArray(result)) emails=result;
  } catch {
    // Private email access may be restricted by account policy or token scope.
  }
  const email=emails.find(item=>item&&item.primary===true&&item.verified===true)?.email||null;
  return {externalAccountId:String(user.id),accountLabel:"@"+safeText(user.login,80),email:typeof email==="string"?safeText(email,160):null,login:safeText(user.login,80)};
}
function headers(token,extra={}) {return {Authorization:"Bearer "+token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":API_VERSION,"User-Agent":"ASTRA/1.0 (GitHub integration)",...extra};}
function repository(value) {const v=safeText(value,200);return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98}$/.test(v)?v:null;}
export async function listGitHubRepositories({accessToken,fetchImpl=fetch,signal,perPage=50}) {
  if(!validToken(accessToken)) throw new Error("GitHub access token is unavailable.");
  const count=Number.isInteger(perPage)?Math.min(Math.max(perPage,1),20):20;
  const url=new URL(API+"/user/repos");url.search=new URLSearchParams({visibility:"all",affiliation:"owner,collaborator,organization_member",sort:"updated",per_page:String(count),page:"1"}).toString();
  const rows=await fetchImpl(url,{headers:headers(accessToken),...(signal?{signal}:{})}).then(githubJson);
  return {repositories:(Array.isArray(rows)?rows:[]).slice(0,count).map(repo=>({id:repo.id,fullName:safeText(repo.full_name,200),name:safeText(repo.name,100),private:repo.private===true,defaultBranch:safeText(repo.default_branch,100),description:safeText(repo.description,240),htmlUrl:safeText(repo.html_url,500),permissions:repo.permissions&&typeof repo.permissions==="object"?{pull:repo.permissions.pull===true,push:repo.permissions.push===true,admin:repo.permissions.admin===true}:null}))};
}
export async function getGitHubRepository({accessToken,repositoryFullName,fetchImpl=fetch,signal,branchPage=1,ref}) {
  const repo=repository(repositoryFullName);if(!repo)throw new Error("A valid owner/repository name is required.");
  const page=Number.isInteger(branchPage)?Math.min(Math.max(branchPage,1),100):1;
  const pageSize=20;
  const endpoint=API+"/repos/"+repo.split("/").map(encodeURIComponent).join("/");
  const data=await fetchImpl(endpoint,{headers:headers(accessToken),...(signal?{signal}:{})}).then(response=>githubJson(response,"GET /repos"));
  let branches=[],hasMoreBranches=false,branchListingAvailable=true;
  try {
    const branchResponse=await fetchImpl(endpoint+"/branches?"+new URLSearchParams({per_page:String(pageSize),page:String(page)}),{headers:headers(accessToken),...(signal?{signal}:{})});
    const branchRows=await githubJson(branchResponse,"GET /branches");
    branches=Array.isArray(branchRows)?[...new Set(branchRows.map(item=>safeText(item?.name,120)).filter(Boolean))]:[];
    hasMoreBranches=/rel="next"/i.test(branchResponse.headers?.get?.("link")||"");
  } catch { branchListingAvailable=false; /* Repository metadata remains useful if branch listing is unavailable. */ }
  let refVerified=false,filePaths=[],treeAvailable=false,treeTruncated=false;
  const selectedRef=typeof ref==="string"&&ref.trim()?safeText(ref.trim(),240):"";
  if(selectedRef){
    if(!validGitRef(selectedRef))throw new Error("The requested GitHub branch name is invalid.");
    const branchInfo=await fetchImpl(endpoint+"/branches/"+encodeURIComponent(selectedRef),{headers:headers(accessToken),...(signal?{signal}:{})}).then(response=>githubJson(response,"GET /branches/{branch}"));
    const commitSha=branchInfo?.commit?.sha;
    if(typeof commitSha!=="string"||!/^[0-9a-f]{40}$/i.test(commitSha))throw new Error("GitHub did not return a valid commit SHA for the requested branch.");
    refVerified=true;
    try{
      const commit=await fetchImpl(endpoint+"/git/commits/"+commitSha,{headers:headers(accessToken),...(signal?{signal}:{})}).then(response=>githubJson(response,"GET /git/commits"));
      const treeSha=commit?.tree?.sha;
      if(typeof treeSha!=="string"||!/^[0-9a-f]{40}$/i.test(treeSha))throw new Error("GitHub did not return a valid tree SHA for the requested branch.");
      const tree=await fetchImpl(endpoint+"/git/trees/"+treeSha+"?recursive=1",{headers:headers(accessToken),...(signal?{signal}:{})}).then(response=>githubJson(response,"GET /git/trees"));
      const entries=Array.isArray(tree.tree)?tree.tree:[];
      const files=entries.filter(item=>item&&item.type==="blob"&&typeof item.path==="string");
      filePaths=files.slice(0,40).map(item=>safeText(item.path,180)).filter(Boolean);
      treeTruncated=tree.truncated===true||files.length>filePaths.length;
      treeAvailable=true;
    }catch{treeAvailable=false;}
  }
  return {fullName:safeText(data.full_name,200),private:data.private===true,description:safeText(data.description,400),defaultBranch:safeText(data.default_branch,100),branches,branchPage:page,branchPageSize:pageSize,hasMoreBranches,branchListingAvailable,ref:selectedRef||null,refVerified,filePaths,treeAvailable,treeTruncated,htmlUrl:safeText(data.html_url,500),permissions:data.permissions&&typeof data.permissions==="object"?{pull:data.permissions.pull===true,push:data.permissions.push===true,admin:data.permissions.admin===true}:null};
}
export async function readGitHubFile({accessToken,repositoryFullName,path,ref,fetchImpl=fetch,signal}) {
  const repo=repository(repositoryFullName),file=safeText(path,500);
  if(!repo||!file||file.startsWith("/")||file.split("/").some(part=>!part||part==="."||part===".."))throw new Error("Repository file path is invalid.");
  const url=new URL(API+"/repos/"+repo.split("/").map(encodeURIComponent).join("/")+"/contents/"+file.split("/").map(encodeURIComponent).join("/"));
  const selectedRef=typeof ref==="string"&&ref.trim()?safeText(ref.trim(),240):"";
  if(selectedRef&&!validGitRef(selectedRef))throw new Error("The requested GitHub file ref is invalid.");
  if(selectedRef)url.searchParams.set("ref",selectedRef);
  const data=await fetchImpl(url,{headers:headers(accessToken),...(signal?{signal}:{})})
    .then(response=>githubJson(response,"GET /contents/"+file));
  if(data.type!=="file"||typeof data.content!=="string"||data.content.length>16000)throw new Error("GitHub file is not a supported text file or exceeds the 10 KB read limit.");
  const binary=atob(data.content.replace(/\s/g,""));
  const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
  // Keep the decoded file below the agent runtime output budget while allowing
  // normal source files such as intent-router.mjs (which exceeds 5 KB).
  if(bytes.length>10000)throw new Error("GitHub file exceeds the 10 KB read limit.");
  return {repository:repo,path:file,sha:safeText(data.sha,80),size:bytes.length,content:new TextDecoder("utf-8",{fatal:false}).decode(bytes),htmlUrl:safeText(data.html_url,500)};
}
export async function searchGitHubIssues({accessToken,repositoryFullName,query,fetchImpl=fetch,signal,perPage=8}) {
  const repo=repository(repositoryFullName),q=safeText(query,160);
  if(!repo||!q)throw new Error("A repository and issue search query are required.");
  const url=new URL(API+"/search/issues");url.search=new URLSearchParams({q:"repo:"+repo+" "+q,per_page:String(Math.min(Math.max(perPage,1),10)),sort:"updated"}).toString();
  const data=await fetchImpl(url,{headers:headers(accessToken),...(signal?{signal}:{})}).then(githubJson);
  return {repository:repo,totalCount:Number.isInteger(data.total_count)?data.total_count:0,issues:(Array.isArray(data.items)?data.items:[]).slice(0,10).map(item=>({number:item.number,title:safeText(item.title,200),state:item.state,url:safeText(item.html_url,500),updatedAt:safeText(item.updated_at,40),labels:(Array.isArray(item.labels)?item.labels:[]).slice(0,8).map(label=>safeText(label.name,50))}))};
}
export async function createGitHubIssue({accessToken,repositoryFullName,title,body="",fetchImpl=fetch,signal}) {
  const repo=repository(repositoryFullName),subject=safeText(title,200),description=typeof body==="string"?body.replace(/\r\n?/g,"\n").slice(0,8000):"";
  if(!repo||!subject||/[\r\n]/.test(subject))throw new Error("GitHub issue details are invalid.");
  const data=await fetchImpl(API+"/repos/"+repo.split("/").map(encodeURIComponent).join("/")+"/issues",{method:"POST",headers:headers(accessToken,{"Content-Type":"application/json"}),body:JSON.stringify({title:subject,body:description}),...(signal?{signal}:{})}).then(githubJson);
  if(!Number.isInteger(data.number)||typeof data.html_url!=="string")throw new Error("GitHub did not confirm issue creation.");
  return {status:"issue_created",repository:repo,number:data.number,title:safeText(data.title,200),url:safeText(data.html_url,500)};
}
export async function commentGitHubIssue({accessToken,repositoryFullName,issueNumber,body,fetchImpl=fetch,signal}) {
  const repo=repository(repositoryFullName),text=typeof body==="string"?body.replace(/\r\n?/g,"\n").trim().slice(0,8000):"";
  if(!repo||!Number.isInteger(issueNumber)||issueNumber<1||!text)throw new Error("GitHub comment details are invalid.");
  const data=await fetchImpl(API+"/repos/"+repo.split("/").map(encodeURIComponent).join("/")+"/issues/"+issueNumber+"/comments",{method:"POST",headers:headers(accessToken,{"Content-Type":"application/json"}),body:JSON.stringify({body:text}),...(signal?{signal}:{})}).then(githubJson);
  if(typeof data.html_url!=="string")throw new Error("GitHub did not confirm comment creation.");
  return {status:"comment_created",repository:repo,issueNumber,url:safeText(data.html_url,500)};
}


function validGitRef(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 240 &&
    !value.startsWith("/") && !value.endsWith("/") && !value.includes("//") &&
    !value.includes("..") && !value.includes("@{") &&
    !Array.from(value).some(char => char.charCodeAt(0) <= 0x20 || char.charCodeAt(0) === 0x7f || " ~^:?*[]\\\\".includes(char));
}
function validRepositoryPath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 500 &&
    !value.startsWith("/") && !value.endsWith("/") &&
    value.split("/").every(part => part && part !== "." && part !== "..");
}
function encodeUtf8Base64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}
export async function createGitHubBranch({accessToken,repositoryFullName,branchName,baseBranch,fetchImpl=fetch,signal}) {
  const repo = repository(repositoryFullName);
  if (!repo || !validGitRef(branchName) || !validGitRef(baseBranch) || branchName === baseBranch) {
    throw new Error("GitHub repository and branch names are invalid.");
  }
  const root = API + "/repos/" + repo.split("/").map(encodeURIComponent).join("/");
  const baseRef = await fetchImpl(root + "/git/ref/heads/" + baseBranch.split("/").map(encodeURIComponent).join("/"), {
    headers: headers(accessToken), ...(signal ? {signal} : {})
  }).then(githubJson);
  const baseSha = baseRef?.object?.sha;
  if (typeof baseSha !== "string" || !/^[0-9a-f]{40}$/i.test(baseSha)) {
    throw new Error("GitHub did not return a valid base commit.");
  }
  const created = await fetchImpl(root + "/git/refs", {
    method: "POST",
    headers: headers(accessToken, {"Content-Type":"application/json"}),
    body: JSON.stringify({ref:"refs/heads/" + branchName, sha:baseSha}),
    ...(signal ? {signal} : {})
  }).then(githubJson);
  if (created?.ref !== "refs/heads/" + branchName || created?.object?.sha !== baseSha) {
    throw new Error("GitHub did not confirm branch creation.");
  }
  return {status:"branch_created",repository:repo,branch:branchName,baseBranch,commitSha:baseSha};
}
export async function createGitHubFile({accessToken,repositoryFullName,path,content,branch,fetchImpl=fetch,signal}) {
  const repo = repository(repositoryFullName), file = safeText(path,500);
  if (!repo || !validRepositoryPath(file) || typeof content !== "string" ||
      !content.length || content.length > 40000 || !validGitRef(branch)) {
    throw new Error("GitHub file creation details are invalid or exceed the safe limit.");
  }
  const endpoint = API + "/repos/" + repo.split("/").map(encodeURIComponent).join("/") +
    "/contents/" + file.split("/").map(encodeURIComponent).join("/");
  const data = await fetchImpl(endpoint, {
    method:"PUT",
    headers:headers(accessToken,{"Content-Type":"application/json"}),
    body:JSON.stringify({message:"ASTRA: create " + file,content:encodeUtf8Base64(content),branch}),
    ...(signal ? {signal} : {})
  }).then(githubJson);
  if (typeof data?.commit?.sha !== "string" || typeof data?.content?.path !== "string") {
    throw new Error("GitHub did not confirm file creation.");
  }
  return {status:"file_created",repository:repo,path:file,branch,commitSha:data.commit.sha,url:safeText(data.content.html_url,500)};
}
export async function updateGitHubFile({accessToken,repositoryFullName,path,content,branch,sha,fetchImpl=fetch,signal}) {
  const repo = repository(repositoryFullName), file = safeText(path,500);
  if (!repo || !validRepositoryPath(file) || typeof content !== "string" ||
      !content.length || content.length > 40000 || !validGitRef(branch) ||
      typeof sha !== "string" || !/^[0-9a-f]{40}$/i.test(sha)) {
    throw new Error("GitHub file update details are invalid or exceed the safe limit.");
  }
  const endpoint = API + "/repos/" + repo.split("/").map(encodeURIComponent).join("/") +
    "/contents/" + file.split("/").map(encodeURIComponent).join("/");
  const data = await fetchImpl(endpoint, {
    method:"PUT",
    headers:headers(accessToken,{"Content-Type":"application/json"}),
    body:JSON.stringify({message:"ASTRA: update " + file,content:encodeUtf8Base64(content),branch,sha}),
    ...(signal ? {signal} : {})
  }).then(githubJson);
  if (typeof data?.commit?.sha !== "string" || typeof data?.content?.path !== "string") {
    throw new Error("GitHub did not confirm file update.");
  }
  return {status:"file_updated",repository:repo,path:file,branch,commitSha:data.commit.sha,url:safeText(data.content.html_url,500)};
}


const BUILD_WORKFLOWS = Object.freeze({
  node: "astra-node-build.yml",
  android: "astra-android-build.yml",
  windows: "astra-windows-desktop-build.yml"
});
function validBuildRef(value) {
  return typeof value==="string" && value.length<=240 &&
    /^[A-Za-z0-9._/-]+$/.test(value) && !["main","master"].includes(value) &&
    !value.startsWith("/") && !value.endsWith("/") && !value.includes("..") && !value.includes("//");
}
function validBuildPath(value) {
  return typeof value==="string" && value.length>0 && value.length<=300 &&
    /^[A-Za-z0-9._/-]+$/.test(value) && !value.startsWith("/") &&
    !value.endsWith("/") && !value.includes("..") && !value.includes("//");
}
export async function dispatchGitHubBuild({accessToken,repositoryFullName,target,ref,projectPath,fetchImpl=fetch,signal}) {
  const repo=repository(repositoryFullName), workflow=BUILD_WORKFLOWS[target];
  if(!validToken(accessToken)||!repo||!workflow||!validBuildRef(ref)||!validBuildPath(projectPath))
    throw new Error("Build dispatch details are invalid. Use a feature branch and a safe project path.");
  const endpoint=API+"/repos/"+repo+"/actions/workflows/"+workflow+"/dispatches";
  const response=await fetchImpl(endpoint,{method:"POST",headers:headers(accessToken,{"Content-Type":"application/json"}),body:JSON.stringify({ref,inputs:{ref,project_path:projectPath}}),...(signal?{signal}:{})});
  if(response.status!==204) {
    const raw=await response.text().catch(()=>"");
    const error=new Error("GitHub did not accept the build workflow dispatch.");
    error.httpStatus=response.status;
    error.code=response.status===403||response.status===404?"GITHUB_ACTIONS_PERMISSION_REQUIRED":"GITHUB_BUILD_DISPATCH_FAILED";
    error.detail=safeText(raw,240);
    throw error;
  }
  return {status:"build_dispatched",repository:repo,target,workflow,ref,projectPath,runLookupUrl:"https://github.com/"+repo+"/actions/workflows/"+workflow};
}
export async function listGitHubBuildRuns({accessToken,repositoryFullName,target,ref,fetchImpl=fetch,signal,perPage=5}) {
  const repo=repository(repositoryFullName),workflow=BUILD_WORKFLOWS[target];
  if(!validToken(accessToken)||!repo||!workflow||!validBuildRef(ref)) throw new Error("Build run lookup details are invalid.");
  const url=API+"/repos/"+repo+"/actions/workflows/"+workflow+"/runs?"+new URLSearchParams({branch:ref,event:"workflow_dispatch",per_page:String(Math.min(Math.max(perPage||5,1),10))});
  const data=await fetchImpl(url,{headers:headers(accessToken),...(signal?{signal}:{})}).then(githubJson);
  return {repository:repo,target,workflow,runs:(Array.isArray(data.workflow_runs)?data.workflow_runs:[]).map(run=>({
    id:run.id,status:safeText(run.status,30),conclusion:safeText(run.conclusion,30),name:safeText(run.name,120),
    headBranch:safeText(run.head_branch,240),createdAt:safeText(run.created_at,40),updatedAt:safeText(run.updated_at,40),
    htmlUrl:safeText(run.html_url,500),runNumber:run.run_number
  }))};
}
export async function listGitHubBuildArtifacts({accessToken,repositoryFullName,runId,fetchImpl=fetch,signal}) {
  const repo=repository(repositoryFullName);
  if(!validToken(accessToken)||!repo||!Number.isSafeInteger(runId)||runId<1) throw new Error("Build artifact lookup details are invalid.");
  const data=await fetchImpl(API+"/repos/"+repo+"/actions/runs/"+runId+"/artifacts?per_page=20",{headers:headers(accessToken),...(signal?{signal}:{})}).then(githubJson);
  return {repository:repo,runId,artifacts:(Array.isArray(data.artifacts)?data.artifacts:[]).map(item=>({
    id:item.id,name:safeText(item.name,120),sizeInBytes:Number.isSafeInteger(item.size_in_bytes)?item.size_in_bytes:0,
    expired:item.expired===true,expiresAt:safeText(item.expires_at,40),
    downloadPageUrl:"https://github.com/"+repo+"/actions/runs/"+runId,downloadPath:"/agent/build-artifacts/"+runId+"/"+item.id+"/download?repository="+encodeURIComponent(repo)
  }))};
}

export async function revokeGitHubToken({clientId,clientSecret,accessToken,fetchImpl=fetch}) {
 if(typeof clientId!=="string"||!clientId||typeof clientSecret!=="string"||!clientSecret||!validToken(accessToken))throw new Error("GitHub revocation configuration or token is invalid.");
 const basic=btoa(clientId+":"+clientSecret);
 const response=await fetchImpl("https://api.github.com/applications/"+encodeURIComponent(clientId)+"/grant",{method:"DELETE",headers:{Authorization:"Basic "+basic,Accept:"application/vnd.github+json","Content-Type":"application/json","X-GitHub-Api-Version":API_VERSION,"User-Agent":"ASTRA/1.0 (GitHub integration)"},body:JSON.stringify({access_token:accessToken})});
 if(!response.ok&&response.status!==404)throw new Error("GitHub token revocation could not be confirmed.");
 return true;
}
