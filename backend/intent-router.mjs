const MAX_REQUEST_LENGTH = 8000;

const ROUTES = Object.freeze({
  chat: { workflow: "direct", agents: [], capabilities: [], approval: "none" },
  research: { workflow: "research", agents: ["research"], capabilities: ["web_research"], approval: "before_external_write" },
  code_help: { workflow: "coding", agents: ["coding", "testing"], capabilities: ["code_analysis"], approval: "before_external_write" },
  file_creation: { workflow: "local_create", agents: ["creator", "validator"], capabilities: ["local_file_generation", "source_validation", "artifact_packaging"], approval: "none" },
  software_project: { workflow: "project", agents: ["architecture", "ui", "coding", "testing"], capabilities: ["workspace", "build", "test"], approval: "before_external_write" },
  android_apk: { workflow: "android_build", agents: ["architecture", "ui", "coding", "android_build", "testing", "debugging"], capabilities: ["workspace", "android_sdk", "gradle", "isolated_build_worker", "artifact_store"], approval: "before_external_write" },
  connected_app: { workflow: "connected_app", agents: ["integration"], capabilities: ["connected_apps"], approval: "explicit_per_action" },
  data_analysis: { workflow: "analysis", agents: ["analysis"], capabilities: ["document_or_data_reader"], approval: "before_external_write" },
  image_creation: { workflow: "creative", agents: ["creative"], capabilities: ["image_generation"], approval: "provider_policy" }
});

function has(text, pattern) { return pattern.test(text); }

// Generic words such as "event" or "meeting" must not turn ordinary planning
// requests into connected-app workflows. Calendar remains an explicit target.
const AGENT_ACTION_TARGET_PATTERN = /\b(github|gitlab|repository|repo|pull request|issue|gmail|e-?mail|calendar|drive|document|file|slack|notion|trello|linear|database|project|model|model card|hugging ?face|dataset|arxiv|npm|package|calculator|calculation|calculate|compute|arithmetic|math|analyze|analyse|text analysis|web|internet|online|research|workflow|connected app)\b/i;

export function hasAstraAgentActionTarget(value) {
  return typeof value === "string" && AGENT_ACTION_TARGET_PATTERN.test(value);
}

/**
 * Deterministic first-pass intent router. It selects the smallest workflow
 * matching the user's explicit request; it never executes tools or grants
 * permissions. Local artifact creation never implies a connected-app action.
 */
export function classifyAstraIntent(request) {
  if (typeof request !== "string") return invalid("Request must be text.");
  const text = request.trim();
  if (!text || text.length > MAX_REQUEST_LENGTH) return invalid("Request is empty or too long.");
  const value = text.toLowerCase();
  const explanatoryQuestion = /^(?:(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:explain|describe|teach)\b|(?:can|could|would)\s+you\s+tell me\s+how\b|why\b|how\s+(?:does|do|is|are|can|could|would|to)\b|what\s+(?:is|are|does|do|happens)\b)/i.test(text);

  let intent = "chat";
  let confidence = 0.55;
  let reason = "No explicit task requiring a specialized workflow was detected.";

  if (has(value, /github[_-]read[_-]file|agent_action_failed/i) &&
      has(value, /\b(debug|fix|repair|review|inspect|investigate|trace|diagnose|troubleshoot)\b/i)) {
    intent = "code_help"; confidence = 0.99; reason = "Explicit GitHub file-action failure or connected coding-agent debugging request.";
  } else if (has(value, /\b(apk|android app|android application|installable android|build (?:me )?(?:an? )?android)\b/i) &&
      has(value, /\b(build|create|make|generate|develop|compile|package|turn into)\b/i)) {
    intent = "android_apk"; confidence = 0.99; reason = "Explicit Android application or APK creation request.";
  } else if (
      has(value, /\b(create|make|generate|write|export|prepare|build)\b/i) &&
      has(value, /\b(html file|css file|javascript file|typescript file|python file|script file|csv file|markdown file|text file|json file|xml file|svg file|sql file|yaml file|toml file|downloadable file|source file)\b/i) &&
      !has(value, /\b(in|to|inside|on)\s+(?:my\s+)?(?:github|gitlab|repository|repo|google drive|dropbox|onedrive|notion)\b/i)
    ) {
    intent = "file_creation"; confidence = 0.96; reason = "A self-contained downloadable artifact can be generated locally without external account access.";
  } else if (has(value, /\b(build|create|make|develop|generate)\b/i) &&
      has(value, /\b(website|web app|web application|full[- ]stack app|software|game|desktop app|application|saas)\b/i)) {
    intent = "software_project"; confidence = 0.94; reason = "Explicit request to create a software project.";
  } else if (has(value, /\bnode(?:\.js)?(?:\s+(?:project|app|application))?\b|\bnpm project\b|\bpackage\.json\b/i) &&
      has(value, /\b(build|compile|test|run|execute|create|make|generate|develop)\b/i)) {
    intent = "software_project"; confidence = 0.96; reason = "Explicit build or test request for a Node software project.";
  } else if (
      has(value, /\b(debug|fix|repair|refactor|review|inspect|investigate|trace|diagnose|troubleshoot)\b/i) &&
      has(value, /\b(github|gitlab|repository|pull request|codebase|source code|coding agent|connected app)\b/i) &&
      has(value, /\b(action|adapter|agent|api|bug|code|connector|dispatch|error|execution|file|function|integration|plan|runtime|schema|stack trace|test|tool)\b/i)
    ) {
    intent = "code_help"; confidence = 0.97; reason = "Explicit debugging or code investigation targets a repository, connector, or coding-agent implementation.";
  } else if (
      has(value, /\b(?:read|open|fetch|retrieve)\s+(?:the\s+)?(?:file\s+)?[`'"]?(?:[a-z0-9_.-]+\/)+[a-z0-9_.-]+[`'"]?/i) &&
      has(value, /\b(?:from|in)\s+[a-z0-9_.-]+\/[a-z0-9_.-]+\b/i)
    ) {
    intent = "code_help"; confidence = 0.98; reason = "Explicit source-file read from a named GitHub repository is part of the coding workflow.";
  } else if (!explanatoryQuestion &&
      has(value, /\b(connect|search|read|create|update|delete|send|draft|schedule|manage|access)\b/i) &&
      has(value, /\b(github|gitlab|gmail|email|calendar|google drive|notion|slack|trello|linear|supabase|cloudflare|connected app|repository|pull request)\b/i)) {
    intent = "connected_app"; confidence = 0.93; reason = "Request explicitly targets an external account, service, or connected application.";

  } else if (has(value, /\b(research|investigate|find sources|compare sources|literature review|deep search|look up|latest information|what does the research say)\b/i)) {
    intent = "research"; confidence = 0.9; reason = "Request explicitly asks for research or source discovery.";
  } else if (has(value, /\b(debug|fix|repair|refactor|explain|review|write|complete|optimize)\b/i) &&
      has(value, /\b(code|bug|error|function|class|script|program|typescript|javascript|python|sql|stack trace)\b/i)) {
    intent = "code_help"; confidence = 0.9; reason = "Request concerns a code artifact or programming problem.";
  } else if (has(value, /\b(analy[sz]e|summari[sz]e|extract|inspect|calculate|compute)\b/i) &&
      has(value, /\b(pdf|document|spreadsheet|csv|dataset|table|report|numbers|data)\b/i)) {
    intent = "data_analysis"; confidence = 0.88; reason = "Request asks to analyze a document or structured data.";
  } else if (has(value, /\b(generate|create|draw|design|render|illustrate)\b/i) &&
      has(value, /\b(image|picture|illustration|artwork|wallpaper|poster)\b/i)) {
    intent = "image_creation"; confidence = 0.9; reason = "Explicit image-generation request.";
  }

  const route = ROUTES[intent];
  const complexity = intent === "chat" ? "small" :
    ["research", "code_help", "data_analysis", "image_creation", "file_creation"].includes(intent) ? "medium" : "large";
  return Object.freeze({
    ok: true, intent, workflow: route.workflow, complexity, confidence, reason,
    agents: [...route.agents], capabilities: [...route.capabilities],
    approval: route.approval, requiresClarification: false, execution: "plan_only"
  });
}

function invalid(error) {
  return Object.freeze({
    ok: false, intent: "chat", workflow: "direct", complexity: "small",
    confidence: 1, reason: error, agents: [], capabilities: [],
    approval: "none", requiresClarification: true, execution: "blocked"
  });
}

export function getAstraIntentRoute(intent) {
  const route = ROUTES[intent];
  if (!route) return null;
  return { workflow: route.workflow, agents: [...route.agents], capabilities: [...route.capabilities], approval: route.approval };
}
