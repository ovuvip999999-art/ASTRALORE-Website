const ACTION_ID = /^[a-z][a-z0-9_]{1,47}$/;
const APP_ID = /^[a-z][a-z0-9_-]{1,47}$/;
const PERMISSION = /^(network\.(read|write)|files\.(read|write)|device\.(read|control)|account\.(read|write))$/;
const MAX_STEPS = 5;
const MAX_INPUT_BYTES = 8000;
const MAX_OUTPUT_BYTES = 12000;

function isRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function boundedJson(value, maxBytes) {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === "string" && serialized.length <= maxBytes;
  } catch {
    return false;
  }
}

function validateDefinition(action) {
  if (!isRecord(action)) throw new TypeError("Agent action definition must be an object.");
  if (!ACTION_ID.test(action.id || "")) throw new TypeError("Agent action id is invalid.");
  if (!APP_ID.test(action.appId || "")) throw new TypeError("Agent action app id is invalid.");
  if (typeof action.name !== "string" || !action.name.trim() || action.name.length > 100) {
    throw new TypeError("Agent action name is invalid.");
  }
  if (typeof action.description !== "string" || !action.description.trim() || action.description.length > 600) {
    throw new TypeError("Agent action description is invalid.");
  }
  if (!Array.isArray(action.permissions) || action.permissions.length > 8 ||
      action.permissions.some(permission => typeof permission !== "string" || !PERMISSION.test(permission))) {
    throw new TypeError("Agent action permissions are invalid.");
  }
  if (typeof action.enabled !== "boolean" || typeof action.sideEffect !== "boolean" ||
      typeof action.connectionRequired !== "boolean" ||
      !["public", "private"].includes(action.outputClassification) ||
      typeof action.validateInput !== "function" || typeof action.handler !== "function") {
    throw new TypeError("Agent action execution contract is incomplete.");
  }
  if (action.sideEffect && action.permissions.length === 0) {
    throw new TypeError("Side-effecting actions must declare an explicit permission.");
  }
}

export function createAgentActionRegistry({ timeoutMs = 20000 } = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) {
    throw new TypeError("Agent action timeout must be between 100 and 120000 milliseconds.");
  }
  const actions = new Map();

  function register(definition) {
    validateDefinition(definition);
    if (actions.has(definition.id)) throw new Error("An agent action with this id is already registered.");
    const entry = Object.freeze({
      id: definition.id,
      appId: definition.appId,
      name: definition.name.trim(),
      description: definition.description.trim(),
      inputDescription: typeof definition.inputDescription === "string" ? definition.inputDescription.trim().slice(0, 1000) : "",
      permissions: Object.freeze([...new Set(definition.permissions)]),
      enabled: definition.enabled,
      sideEffect: definition.sideEffect,
      connectionRequired: definition.connectionRequired,
      outputClassification: definition.outputClassification,
      validateInput: definition.validateInput,
      handler: definition.handler
    });
    actions.set(entry.id, entry);
    return entry.id;
  }

  function describe({ includeDisabled = false } = {}) {
    return [...actions.values()].filter(action => includeDisabled || action.enabled).map(action => ({
      id: action.id,
      appId: action.appId,
      name: action.name,
      description: action.description,
      inputDescription: action.inputDescription,
      permissions: [...action.permissions],
      enabled: action.enabled,
      sideEffect: action.sideEffect,
      connectionRequired: action.connectionRequired,
      outputClassification: action.outputClassification
    }));
  }

  function setEnabled(id, enabled) {
    const action = actions.get(id);
    if (!action || typeof enabled !== "boolean") return false;
    actions.set(id, Object.freeze({ ...action, enabled }));
    return true;
  }

  function validate(id, input) {
    const action = actions.get(id);
    if (!action || !action.enabled || !isRecord(input) || !boundedJson(input, MAX_INPUT_BYTES)) {
      return { ok: false, error: "Agent action is unavailable or its input is invalid." };
    }
    try {
      const normalized = action.validateInput(input);
      if (!isRecord(normalized) || !boundedJson(normalized, MAX_INPUT_BYTES)) {
        return { ok: false, error: "Agent action input is invalid." };
      }
      return { ok: true, input: normalized };
    } catch {
      return { ok: false, error: "Agent action input is invalid." };
    }
  }

  async function execute(id, input, context = {}) {
    const action = actions.get(id);
    if (!action || !action.enabled) return { ok: false, error: "Agent action is unavailable." };
    const validation = validate(id, input);
    if (!validation.ok) return validation;
    const normalized = validation.input;
    const granted = new Set(Array.isArray(context.permissions) ? context.permissions : []);
    if (action.permissions.some(permission => !granted.has(permission))) {
      return { ok: false, error: "Required permission has not been granted." };
    }
    const connected = new Set(Array.isArray(context.connectedApps) ? context.connectedApps : []);
    if (action.connectionRequired && !connected.has(action.appId)) {
      return { ok: false, error: "The required app is not connected." };
    }

    let idempotencyKey;
    if (action.sideEffect) {
      if (typeof context.verifyApproval !== "function" ||
          typeof context.idempotencyKey !== "string" ||
          !/^[A-Za-z0-9_-]{16,128}$/.test(context.idempotencyKey)) {
        return { ok: false, error: "This action requires a verified, single-use approval and an idempotency key." };
      }
      let approved = false;
      try {
        approved = await context.verifyApproval({
          actionId: action.id,
          appId: action.appId,
          input: normalized,
          approval: context.approval || null,
          idempotencyKey: context.idempotencyKey
        }) === true;
      } catch {
        approved = false;
      }
      if (!approved) return { ok: false, error: "Explicit approval for this exact action could not be verified." };
    }

    const controller = new AbortController();
    let timeoutId;
    try {
      const output = await Promise.race([
        Promise.resolve().then(() => action.handler(normalized, {
          signal: controller.signal,
          userId: context.userId || null,
          appId: action.appId,
          actionId: action.id,
          intent: typeof context.intent === "string" ? context.intent.slice(0, 40) : "connected_app",
          workflow: typeof context.workflow === "string" ? context.workflow.slice(0, 40) : "connected_app",
          agentRoles: Array.isArray(context.agentRoles) ? context.agentRoles.filter(role => typeof role === "string").slice(0, 8) : [],
          idempotencyKey: action.sideEffect ? context.idempotencyKey : null
        })),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort();
            reject(new Error("Agent action timed out."));
          }, timeoutMs);
        })
      ]);
      if (!boundedJson(output, MAX_OUTPUT_BYTES)) {
        return { ok: false, error: "Agent action output exceeded the safe size limit or was not serializable." };
      }
      return {
        ok: true,
        action: action.id,
        appId: action.appId,
        output,
        outputClassification: action.outputClassification
      };
    } catch (error) {
      const code = typeof error?.code === "string" && /^[A-Z0-9_]{2,64}$/.test(error.code) ? error.code : "AGENT_ACTION_FAILED";
      const httpStatus = Number.isInteger(error?.httpStatus) && error.httpStatus >= 400 && error.httpStatus <= 599 ? error.httpStatus : null;
      const provider = error?.githubDiagnostics && typeof error.githubDiagnostics === "object" ? error.githubDiagnostics : null;
      const safeProvider = provider ? Object.fromEntries(["endpoint","resourcePath","requestedRef","contentType","responseHost","server","via","cfRay","xCache","xServedBy","bodyType","message","htmlTitle","htmlText","requestId","upstreamRequestId","rateLimitResource","rateLimitLimit","rateLimitRemaining","rateLimitReset","retryAfter","ssoRequired"].filter(key => (typeof provider[key] === "string" && provider[key].length > 0) || typeof provider[key] === "boolean").map(key => [key, typeof provider[key] === "string" ? provider[key].slice(0, 180) : provider[key]])) : null;
      return { ok: false, error: "Agent action failed or timed out.", diagnostic: { code, ...(httpStatus ? { httpStatus } : {}), ...(safeProvider && Object.keys(safeProvider).length ? { provider: safeProvider } : {}) } };
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }

  return Object.freeze({ register, describe, setEnabled, validate, execute });
}

function isResultReference(value) {
  return isRecord(value) && Object.keys(value).length === 1 &&
    isRecord(value.$result) && Object.keys(value.$result).length === 2 &&
    Number.isInteger(value.$result.step) &&
    Array.isArray(value.$result.path) &&
    value.$result.path.length >= 1 && value.$result.path.length <= 5 &&
    value.$result.path.every(part =>
      (typeof part === "string" && part.length > 0 && part.length <= 80 &&
        !["__proto__", "prototype", "constructor"].includes(part)) ||
      (Number.isInteger(part) && part >= 0 && part <= 20)
    );
}

function resolveInput(value, prior, currentIndex) {
  if (isResultReference(value)) {
    const sourceIndex = value.$result.step;
    if (sourceIndex < 0 || sourceIndex >= currentIndex) return { ok: false };
    const source = prior[sourceIndex];
    if (!source?.ok) return { ok: false };
    let selected = source.output;
    for (const part of value.$result.path) {
      if (!selected || typeof selected !== "object" ||
          ["__proto__", "prototype", "constructor"].includes(String(part)) ||
          !Object.hasOwn(selected, part)) return { ok: false };
      selected = selected[part];
    }
    if (typeof selected !== "string" && typeof selected !== "number" && typeof selected !== "boolean") {
      return { ok: false };
    }
    if (typeof selected === "string" && (!selected.trim() || selected.length > 500)) return { ok: false };
    if (typeof selected === "number" && !Number.isFinite(selected)) return { ok: false };
    return { ok: true, value: selected, sources: [source] };
  }
  if (Array.isArray(value)) {
    const output = [];
    const sources = [];
    for (const item of value) {
      const resolved = resolveInput(item, prior, currentIndex);
      if (!resolved.ok) return resolved;
      output.push(resolved.value);
      sources.push(...(resolved.sources || []));
    }
    return { ok: true, value: output, sources };
  }
  if (isRecord(value)) {
    const output = {};
    const sources = [];
    for (const [key, item] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) return { ok: false };
      const resolved = resolveInput(item, prior, currentIndex);
      if (!resolved.ok) return resolved;
      output[key] = resolved.value;
      sources.push(...(resolved.sources || []));
    }
    return { ok: true, value: output, sources };
  }
  return { ok: true, value, sources: [] };
}

export function validateAgentPlan(plan, registry) {
  if (!isRecord(plan) || Object.keys(plan).length !== 1 ||
      !Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > MAX_STEPS ||
      !registry || typeof registry.describe !== "function" || typeof registry.validate !== "function") {
    return { ok: false, error: "Agent plan is invalid or exceeds the step limit." };
  }
  const available = new Map(registry.describe().map(action => [action.id, action]));
  const steps = [];
  for (let index = 0; index < plan.steps.length; index++) {
    const step = plan.steps[index];
    // Model planners may attach harmless explanatory metadata to a step.
    // Consume only the two execution fields; action identity and input remain
    // strictly checked against the enabled registry and its input validator.
    if (!isRecord(step) || !Object.hasOwn(step, "action") || !Object.hasOwn(step, "input") ||
        typeof step.action !== "string" || !available.has(step.action) ||
        !isRecord(step.input) || !boundedJson(step.input, MAX_INPUT_BYTES)) {
      return { ok: false, error: "Agent plan contains an unknown action or invalid input." };
    }
    const action = available.get(step.action);
    // References are structurally checked here and fully resolved immediately before execution.
    const normalizedForValidation = replaceReferences(step.input, index);
    if (!normalizedForValidation.ok ||
        (!containsResultReference(step.input) &&
          !registry.validate(action.id, normalizedForValidation.value).ok)) {
      return { ok: false, error: "Agent plan contains invalid input or an unsafe result reference." };
    }
    steps.push({ action: action.id, input: step.input });
  }
  return { ok: true, steps };
}

function containsResultReference(value) {
  if (isResultReference(value)) return true;
  if (Array.isArray(value)) return value.some(containsResultReference);
  if (isRecord(value)) return Object.values(value).some(containsResultReference);
  return false;
}

function replaceReferences(value, currentIndex) {
  if (isResultReference(value)) {
    if (value.$result.step < 0 || value.$result.step >= currentIndex) return { ok: false };
    return { ok: true, value: "ASTRA_RESULT_REFERENCE" };
  }
  if (Array.isArray(value)) {
    const output = [];
    for (const item of value) {
      const result = replaceReferences(item, currentIndex);
      if (!result.ok) return result;
      output.push(result.value);
    }
    return { ok: true, value: output };
  }
  if (isRecord(value)) {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) return { ok: false };
      const result = replaceReferences(item, currentIndex);
      if (!result.ok) return result;
      output[key] = result.value;
    }
    return { ok: true, value: output };
  }
  return { ok: true, value };
}


/**
 * Build a fully specified, single-step GitHub issue proposal without relying
 * on the language model to translate labeled fields into the adapter schema.
 * This only prepares a plan; normal approval and execution gates remain intact.
 */
export function createDeterministicGitHubIssuePlan(message, registry) {
  if (typeof message !== "string" ||
      !/^\s*create exactly one github issue\b/i.test(message)) return null;
  const repositoryMatch = message.match(/\b(?:in|for)\s+([A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98})(?=[\s.,;:]|$)/i);
  const titleMatches = [...message.matchAll(/^\s*Title:\s*(.+?)\s*$/gim)];
  const bodyMatches = [...message.matchAll(/^\s*Body:\s*(.+?)\s*$/gim)];
  if (!repositoryMatch || titleMatches.length !== 1 || bodyMatches.length !== 1) return null;
  const action = registry?.describe?.().find(item =>
    item.id === "github_create_issue" && item.appId === "github" && item.sideEffect === true
  );
  if (!action) return null;
  const input = {
    repositoryFullName: repositoryMatch[1].replace(/[.,;:]$/, ""),
    title: titleMatches[0][1].trim(),
    body: bodyMatches[0][1].trim()
  };
  const validation = registry.validate(action.id, input);
  if (!validation.ok) return null;
  return { steps: [{ action: action.id, input: validation.input }] };
}

export async function executeAgentPlan(plan, registry, {
  permissionsForAction,
  connectedApps = [],
  approvalForStep,
  verifyApproval,
  idempotencyKeyForStep,
  verifyDataHandoff,
  userId = null,
  intent = "connected_app",
  workflow = "connected_app",
  agentRoles = ["integration"],
  onStep = null
} = {}) {
  const validated = validateAgentPlan(plan, registry);
  if (!validated.ok) return validated;
  const results = [];

  for (let index = 0; index < validated.steps.length; index++) {
    const step = validated.steps[index];
    const resolved = resolveInput(step.input, results, index);
    if (!resolved.ok || !isRecord(resolved.value) || !registry.validate(step.action, resolved.value).ok) {
      results.push({ action: step.action, ok: false, error: "A previous action result could not be safely passed to this step." });
      break;
    }
    let handoffDenied = false;
    for (const source of resolved.sources || []) {
      if (source.outputClassification !== "private") continue;
      let allowed = false;
      try {
        allowed = typeof verifyDataHandoff === "function" &&
          await verifyDataHandoff({
            fromAppId: source.appId,
            toActionId: step.action,
            input: resolved.value,
            sourceStep: source.stepIndex,
            destinationStep: index
          }) === true;
      } catch {
        allowed = false;
      }
      if (!allowed) { handoffDenied = true; break; }
    }
    if (handoffDenied) {
      results.push({ action: step.action, ok: false, error: "Private data cannot be shared with another app without explicit user approval." });
      break;
    }

    const actionInfo = registry.describe().find(action => action.id === step.action);
    if (typeof onStep === "function") {
      try { await onStep({ stepIndex: index, totalSteps: validated.steps.length, action: step.action, appId: actionInfo?.appId || null, status: "started" }); } catch {}
    }
    const permissions = typeof permissionsForAction === "function"
      ? permissionsForAction(step.action)
      : [];
    const result = await registry.execute(step.action, resolved.value, {
      permissions: Array.isArray(permissions) ? permissions : [],
      connectedApps,
      userId,
      intent,
      workflow,
      agentRoles: Array.isArray(agentRoles) ? agentRoles.slice(0, 8) : [],
      approval: typeof approvalForStep === "function" ? approvalForStep(index, step.action, resolved.value) : null,
      verifyApproval: actionInfo?.sideEffect ? verifyApproval : undefined,
      idempotencyKey: actionInfo?.sideEffect && typeof idempotencyKeyForStep === "function"
        ? idempotencyKeyForStep(index, step.action)
        : undefined
    });
    results.push({
      stepIndex: index,
      action: step.action,
      appId: actionInfo?.appId || null,
      ok: result.ok,
      ...(result.ok
        ? { output: result.output, outputClassification: result.outputClassification }
        : {
          error: result.error,
          ...(result.diagnostic ? { diagnostic: result.diagnostic } : {})
        })
    });
    results[index].stepIndex = index;
    if (typeof onStep === "function") {
      try { await onStep({ stepIndex: index, totalSteps: validated.steps.length, action: step.action, appId: actionInfo?.appId || null, status: result.ok ? "succeeded" : "failed" }); } catch {}
    }
    if (!result.ok) break;
  }
  return {
    ok: results.length === validated.steps.length && results.every(result => result.ok),
    intentRoute: { intent, workflow, agentRoles: Array.isArray(agentRoles) ? agentRoles.slice(0, 8) : [] },
    results
  };
}
