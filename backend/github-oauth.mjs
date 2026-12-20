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
      const tree=await fetchImpl(endpoint+"/git/trees/"+commitSha+"?recursive=1",{headers:headers(accessToken),...(signal?{signal}:{})}).then(response=>githubJson(response,"GET /git/trees"));
      const entries=Array.isArray(tree.tree)?tree.tree:[];
      const files=entries.filter(item=>item&&item.type==="blob"&&typeof item.path==="string");
      filePaths=files.slice(0,40).map(item=>safeText(item.path,180)).filter(Boolean);
      treeTruncated=tree.truncated===true||files.length>filePaths.length;
      treeAvailable=true;
    }catch{treeAvailable=false;}
  }
  return {fullName:safeText(data.full_name,200),private:data.private===true,description:safeText(data.description,400),defaultBranch:safeText(data.default_branch,100),branches,branchPage:page,branchPageSize:pageSize,hasMoreBranches,branchListingAvailable,ref:selectedRef||null,refVerified,filePaths,treeAvailable,treeTruncated,htmlUrl:safeText(data.html_url,500),permissions:data.permissions&&typeof data.permissions==="object"?{pull:data.permissions.pull===true,push:data.permissions.push===true,admin:data.permissions.admin===true}:null};
}