const FORMAT = "behavior-passport/v1";
const MAX_SOURCE_BYTES = 1_000_000;
const MAX_OBSERVATIONS = 200;
const MAX_EFFECTS = 50;
const MAX_STATE_CHANGES = 50;
const HEX_SHA256 = /^[a-f0-9]{64}$/;
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_.:-]{0,99}$/;

function isRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function text(value, label, max = 160) {
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0")) {
    throw new TypeError(label + " is invalid.");
  }
  return value.trim();
}
function compareText(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function unique(values) {
  return [...new Set(values)].sort(compareText);
}
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Passport data contains a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (!isRecord(value)) throw new TypeError("Passport data must contain only JSON values.");
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}
async function sha256(value) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || typeof subtle.digest !== "function") {
    throw new Error("Web Crypto SHA-256 is unavailable in this environment.");
  }
  const bytes = new TextEncoder().encode(value);
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function normalizeTypeMap(value) {
  if (!isRecord(value) || Object.keys(value).length > 100) {
    throw new TypeError("Observation inputTypes must be a small object.");
  }
  const result = {};
  for (const [name, type] of Object.entries(value)) {
    if (!IDENTIFIER.test(name)) throw new TypeError("Observation input name is invalid.");
    result[name] = text(type, "Observed input type", 64);
  }
  return result;
}
function normalizeEffects(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_EFFECTS) throw new TypeError("Observation effects are invalid.");
  return value.map(effect => {
    if (!isRecord(effect)) throw new TypeError("An observed side effect is invalid.");
    return {
      kind: text(effect.kind, "Side-effect kind", 48).toLowerCase(),
      target: text(effect.target, "Side-effect target", 180)
    };
  }).sort((a, b) => compareText(a.kind + ":" + a.target, b.kind + ":" + b.target));
}
function normalizeStateChanges(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_STATE_CHANGES) throw new TypeError("Observation stateChanges are invalid.");
  return value.map(change => {
    if (!isRecord(change)) throw new TypeError("An observed state change is invalid.");
    return {
      path: text(change.path, "State-change path", 180),
      fromType: text(change.fromType, "State before type", 64),
      toType: text(change.toType, "State after type", 64)
    };
  }).sort((a, b) => compareText(a.path, b.path));
}
function normalizeObservation(value) {
  if (!isRecord(value) || !IDENTIFIER.test(value.id || "") ||
      !["passed", "failed", "skipped"].includes(value.status)) {
    throw new TypeError("An observation requires a valid id and passed, failed or skipped status.");
  }
  const durationMs = value.durationMs === undefined ? null : value.durationMs;
  if (durationMs !== null && (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 120000)) {
    throw new TypeError("Observation durationMs must be between 0 and 120000.");
  }
  const evidenceDigest = value.evidenceDigest === undefined ? null : value.evidenceDigest;
  if (evidenceDigest !== null && (typeof evidenceDigest !== "string" || !HEX_SHA256.test(evidenceDigest))) {
    throw new TypeError("Observation evidenceDigest must be a SHA-256 hex digest.");
  }
  return {
    id: value.id,
    status: value.status,
    inputTypes: normalizeTypeMap(value.inputTypes || {}),
    outputType: text(value.outputType || "undefined", "Observed output type", 64),
    effects: normalizeEffects(value.effects),
    stateChanges: normalizeStateChanges(value.stateChanges),
    durationMs,
    evidenceDigest
  };
}
function aggregateContract(observations) {
  const inputs = new Map(), outputs = new Set(), effects = new Map(), state = new Map();
  for (const observation of observations) {
    for (const [name, type] of Object.entries(observation.inputTypes)) {
      if (!inputs.has(name)) inputs.set(name, new Set());
      inputs.get(name).add(type);
    }
    outputs.add(observation.outputType);
    for (const effect of observation.effects) effects.set(effect.kind + ":" + effect.target, effect);
    for (const change of observation.stateChanges) {
      state.set(change.path + ":" + change.fromType + ":" + change.toType, change);
    }
  }
  return {
    inputs: [...inputs.entries()].sort(([a], [b]) => compareText(a, b)).map(([name, types]) => ({
      name, types: unique([...types]), required: observations.every(item => Object.hasOwn(item.inputTypes, name))
    })),
    outputs: unique([...outputs]),
    sideEffects: [...effects.values()].sort((a, b) => (a.kind + ":" + a.target).localeCompare(b.kind + ":" + b.target)),
    stateTransitions: [...state.values()].sort((a, b) => a.path.localeCompare(b.path))
  };
}
function passportBody(passport) {
  const { integrity, ...body } = passport;
  return body;
}

export async function createBehaviorPassport(input = {}) {
  if (!isRecord(input) || !isRecord(input.subject) || !isRecord(input.environment) ||
      !Array.isArray(input.observations) || input.observations.length < 1 ||
      input.observations.length > MAX_OBSERVATIONS) {
    throw new TypeError("A subject, environment and 1–200 observations are required.");
  }
  const name = text(input.subject.name, "Component name", 120);
  const version = text(input.subject.version, "Component version", 80);
  const entrypoint = text(input.subject.entrypoint, "Component entrypoint", 240);
  const sourceText = input.sourceText === undefined ? "" : input.sourceText;
  if (typeof sourceText !== "string" || new TextEncoder().encode(sourceText).byteLength > MAX_SOURCE_BYTES) {
    throw new TypeError("Source text must be a string no larger than 1 MB.");
  }
  const observations = input.observations.map(normalizeObservation);
  const ids = observations.map(item => item.id);
  if (new Set(ids).size !== ids.length) throw new TypeError("Observation IDs must be unique.");
  const assumptions = input.assumptions === undefined ? [] : input.assumptions;
  if (!Array.isArray(assumptions) || assumptions.length > 100) throw new TypeError("Assumptions must be an array of at most 100 items.");
  const normalizedAssumptions = unique(assumptions.map(item => text(item, "Environment assumption", 240)));
  const sourceDigest = sourceText ? await sha256(sourceText) : null;
  const body = {
    format: FORMAT,
    subject: { name, version, entrypoint, sourceDigest },
    environment: {
      runtime: text(input.environment.runtime, "Runtime", 100),
      platform: text(input.environment.platform, "Platform", 100),
      dependencyDigest: input.environment.dependencyDigest === undefined ? null : text(input.environment.dependencyDigest, "Dependency digest", 128)
    },
    capturedAt: input.capturedAt === undefined ? new Date().toISOString() : text(input.capturedAt, "Capture timestamp", 40),
    coverage: {
      scenarios: observations.length,
      passed: observations.filter(item => item.status === "passed").length,
      failed: observations.filter(item => item.status === "failed").length,
      skipped: observations.filter(item => item.status === "skipped").length
    },
    assumptions: normalizedAssumptions,
    contract: aggregateContract(observations),
    observations
  };
  const digest = await sha256(canonical(body));
  return Object.freeze({ ...body, integrity: Object.freeze({ algorithm: "SHA-256", digest }) });
}

export async function verifyBehaviorPassport(passport) {
  if (!isRecord(passport) || passport.format !== FORMAT || !isRecord(passport.integrity) ||
      passport.integrity.algorithm !== "SHA-256" || !HEX_SHA256.test(passport.integrity.digest || "")) {
    return { valid: false, error: "Unsupported or malformed Behavior Passport." };
  }
  try {
    const actual = await sha256(canonical(passportBody(passport)));
    return actual === passport.integrity.digest
      ? { valid: true, digest: actual }
      : { valid: false, error: "Passport integrity check failed: the contents have changed." };
  } catch (error) {
    return { valid: false, error: error.message || "Passport integrity could not be verified." };
  }
}

export async function compareBehaviorPassports(before, after) {
  const [oldCheck, newCheck] = await Promise.all([
    verifyBehaviorPassport(before), verifyBehaviorPassport(after)
  ]);
  if (!oldCheck.valid || !newCheck.valid) {
    throw new TypeError("Both passports must pass integrity verification before comparison.");
  }
  const findings = [];
  const add = (severity, code, message, detail = {}) => findings.push({ severity, code, message, ...detail });
  const oldScenarios = new Map(before.observations.map(item => [item.id, item]));
  const newScenarios = new Map(after.observations.map(item => [item.id, item]));
  for (const [id, oldItem] of oldScenarios) {
    const next = newScenarios.get(id);
    if (!next) {
      add("info", "scenario_missing", "A previously observed scenario is missing from the new passport.", { scenario: id });
    } else if (oldItem.status === "passed" && next.status !== "passed") {
      add("breaking", "scenario_regression", "A previously passing scenario no longer passes.", { scenario: id, newStatus: next.status });
    }
  }
  for (const id of newScenarios.keys()) {
    if (!oldScenarios.has(id)) add("info", "scenario_added", "A new behavior scenario was observed.", { scenario: id });
  }

  const oldInputs = new Map(before.contract.inputs.map(item => [item.name, item]));
  const newInputs = new Map(after.contract.inputs.map(item => [item.name, item]));
  for (const [name, oldInput] of oldInputs) {
    const next = newInputs.get(name);
    if (!next && oldInput.required) {
      add("breaking", "required_input_removed", "A previously observed required input is no longer present.", { input: name });
    } else if (next && canonical(oldInput.types) !== canonical(next.types)) {
      add("breaking", "input_type_changed", "The observed type set for an input changed.", { input: name, before: oldInput.types, after: next.types });
    }
  }
  for (const [name, next] of newInputs) {
    if (!oldInputs.has(name) && next.required) {
      add("breaking", "required_input_added", "A new input appears in every observed scenario and may be required.", { input: name });
    }
  }
  for (const type of before.contract.outputs) {
    if (!after.contract.outputs.includes(type)) {
      add("breaking", "output_type_removed", "A previously observed output type is no longer present.", { outputType: type });
    }
  }
  for (const type of after.contract.outputs) {
    if (!before.contract.outputs.includes(type)) {
      add("warning", "output_type_added", "A new output type was observed and may affect consumers.", { outputType: type });
    }
  }

  const oldEffects = new Set(before.contract.sideEffects.map(item => item.kind + ":" + item.target));
  const newEffects = new Set(after.contract.sideEffects.map(item => item.kind + ":" + item.target));
  for (const effect of newEffects) if (!oldEffects.has(effect)) {
    add("warning", "side_effect_added", "A new side effect was observed; review its impact.", { effect });
  }
  for (const effect of oldEffects) if (!newEffects.has(effect)) {
    add("info", "side_effect_removed", "A previously observed side effect is no longer present.", { effect });
  }

  const oldState = new Set(before.contract.stateTransitions.map(item => canonical(item)));
  const newState = new Set(after.contract.stateTransitions.map(item => canonical(item)));
  if ([...oldState].some(item => !newState.has(item)) || [...newState].some(item => !oldState.has(item))) {
    add("warning", "state_transition_changed", "Observed state transitions changed.");
  }
  if (canonical(before.assumptions) !== canonical(after.assumptions)) {
    add("warning", "environment_assumptions_changed", "Environment assumptions changed; compatibility needs review.");
  }
  if (before.environment.runtime !== after.environment.runtime ||
      before.environment.platform !== after.environment.platform ||
      before.environment.dependencyDigest !== after.environment.dependencyDigest) {
    add("warning", "environment_changed", "The execution environment or dependency fingerprint changed.");
  }
  const coverageGap = findings.some(item => item.code === "scenario_missing");
  const breaking = findings.some(item => item.severity === "breaking");
  const review = findings.some(item => item.severity === "warning");
  const status = breaking ? "breaking" : review ? "review_required" : coverageGap ? "inconclusive" : "compatible";
  return Object.freeze({
    format: "behavior-passport-comparison/v1",
    status,
    before: { name: before.subject.name, version: before.subject.version, digest: oldCheck.digest },
    after: { name: after.subject.name, version: after.subject.version, digest: newCheck.digest },
    findings: Object.freeze(findings),
    summary: findings.length ? findings.length + " behavior difference(s) require attention." : "No observed contract differences were found."
  });
}
