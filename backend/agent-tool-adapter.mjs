const GOOGLE_TOOL_IDS = new Set(["gmail_search","calendar_events","gmail_create_draft","calendar_create_event"]);
const APP_BY_TOOL = Object.freeze({
  web_search:"astra", calculator:"astra", text_analyze:"astra",
  github_repo_search:"github", github_repo_details:"github",
  npm_package_search:"npm", gitlab_project_search:"gitlab",
  arxiv_paper_search:"arxiv", huggingface_model_search:"huggingface",
  huggingface_dataset_search:"huggingface", huggingface_model_card_analyze:"huggingface"
});
export function registerPluginToolActions(agentRegistry, pluginRegistry, grantsByTool = {}) {
  if (!agentRegistry || typeof agentRegistry.register !== "function" ||
      !pluginRegistry || typeof pluginRegistry.describe !== "function" ||
      typeof pluginRegistry.validate !== "function" || typeof pluginRegistry.execute !== "function") {
    throw new TypeError("Agent and plugin registries are required.");
  }
  const registered=[];
  for (const tool of pluginRegistry.describe({includeDisabled:true})) {
    if (GOOGLE_TOOL_IDS.has(tool.id)) continue;
    const appId=APP_BY_TOOL[tool.id] || "astra";
    agentRegistry.register({
      id:tool.id, appId, name:tool.name, description:tool.description,
      inputDescription:tool.inputDescription || "Use the exact input fields accepted by this registered plugin.",
      permissions:tool.permissions, enabled:tool.enabled, sideEffect:tool.sideEffect,
      connectionRequired:false,
      outputClassification:tool.id==="text_analyze" ? "private" : "public",
      validateInput(input) {
        const result=pluginRegistry.validate(tool.id,input);
        return result.ok ? result.input : null;
      },
      async handler(input,context) {
        const result=await pluginRegistry.execute(tool.id,input,{
          permissions:Array.isArray(grantsByTool[tool.id]) ? grantsByTool[tool.id] : [], signal:context.signal, userId:context.userId
        });
        if(!result.ok) throw new Error(result.error || "Registered plugin action failed.");
        return result.output;
      }
    });
    registered.push(tool.id);
  }
  return Object.freeze(registered);
}
