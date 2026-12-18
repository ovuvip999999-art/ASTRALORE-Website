import test from "node:test";
import assert from "node:assert/strict";
import { createAgentActionRegistry } from "./agent-runtime.mjs";
import { createToolRegistry } from "./tool-registry.mjs";
import { registerPluginToolActions } from "./agent-tool-adapter.mjs";

test("bridges registered plugin tools into provider-scoped agent actions", async()=>{
  const plugins=createToolRegistry();
  plugins.register({id:"github_repo_search",name:"Repository search",description:"Searches public repositories.",inputDescription:'{"query":"string"}',permissions:["network.read"],sideEffect:false,enabled:true,validateInput:v=>typeof v?.query==="string"?{query:v.query}:null,handler:async v=>({items:[v.query]})});
  const agent=createAgentActionRegistry();
  const added=registerPluginToolActions(agent,plugins,{github_repo_search:["network.read"]});
  assert.deepEqual(added,["github_repo_search"]);
  const action=agent.describe()[0];
  assert.equal(action.appId,"github");
  const result=await agent.execute("github_repo_search",{query:"ASTRA"},{permissions:["network.read"]});
  assert.equal(result.ok,true);
  assert.deepEqual(result.output,{items:["ASTRA"]});
});
