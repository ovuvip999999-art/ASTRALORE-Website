const MAX_PLAN_STEPS = 3;
const MAX_INPUT_BYTES = 4000;

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function boundedJsonObject(value) {
  if (!isPlainObject(value)) return false;
  try {
    return JSON.stringify(value).length <= MAX_INPUT_BYTES;
  } catch {
    return false;
  }
}

/**
 * Parse a planner response as strict JSON. Deliberately does not recover JSON
 * from prose or markdown: malformed model output must fail closed.
 */
export function parseToolPlan(raw) {
  if (typeof raw !== "string" || raw.length > 12000) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.steps) ||
      parsed.steps.length > MAX_PLAN_STEPS) return null;
  return parsed;
}

export function validateToolPlan(plan, registry) {
  if (!isPlainObject(plan) || !Array.isArray(plan.steps) ||
      plan.steps.length > MAX_PLAN_STEPS || !registry ||
      typeof registry.describe !== "function") {
    return { ok: false, error: "Plan is invalid." };
  }

  const available = new Map(registry.describe().map(tool => [tool.id, tool]));
  const steps = [];
  for (const step of plan.steps) {
    if (!isPlainObject(step) || typeof step.tool !== "string" ||
        !available.has(step.tool) || !boundedJsonObject(step.input)) {
      return { ok: false, error: "Plan contains an unknown tool or invalid input." };
    }
    const tool = available.get(step.tool);
    if (tool.sideEffect) {
      return { ok: false, error: "Plans cannot automatically execute side-effecting tools." };
    }
    steps.push({ tool: tool.id, input: step.input });
  }
  return { ok: true, steps };
}

/**
 * Execute only validated read-only steps. Permissions are supplied by trusted
 * server code, never by the model or browser. Results are returned as data.
 */
export async function executeToolPlan(plan, registry, { permissions = [] } = {}) {
  const validated = validateToolPlan(plan, registry);
  if (!validated.ok) return validated;

  const results = [];
  for (const step of validated.steps) {
    const result = await registry.execute(step.tool, step.input, { permissions });
    results.push({ tool: step.tool, ...result });
    if (!result.ok) break;
  }
  return { ok: results.every(result => result.ok), results };
}

export function createDeterministicToolPlan({ searchRequested, query }) {
  if (typeof query !== "string") return { steps: [] };
  const steps = [];
  const trimmed = query.trim();
  const calculation = trimmed.match(/(?:calculate|compute|what is|solve)\s+([0-9\s()+\\-*/^]{1,120})[?!.]?$/i);
  const bareExpression = trimmed.match(/^([0-9\s()+\\-*/^]{1,120})[?!.]?$/);
  const expression = calculation?.[1] || bareExpression?.[1];
  if (expression && /\d/.test(expression) && /[+*/^()-]/.test(expression)) {
    steps.push({ tool: "calculator", input: { expression: expression.trim() } });
  }
  const textRequest = trimmed.match(/(?:count|analyze|analyse)\\s+(?:the\\s+)?(?:words|characters|sentences|text)\\s+(?:in|of)\\s*[:]?\\s*(.{1,5000})$/i);
  if (textRequest?.[1]) {
    steps.push({ tool: "text_analyze", input: { text: textRequest[1] } });
  }
  if (searchRequested && trimmed.length >= 4) {
    steps.push({ tool: "web_search", input: { query: trimmed.slice(0, 800) } });
  }
  return { steps: steps.slice(0, MAX_PLAN_STEPS) };
}
