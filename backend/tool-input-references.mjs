const MAX_REFERENCE_DEPTH = 6;
const MAX_REFERENCE_TEXT = 300;
const FORBIDDEN_PATH_PARTS = new Set(["__proto__", "prototype", "constructor"]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isReference(value) {
  return isPlainObject(value) &&
    Object.keys(value).length === 1 &&
    isPlainObject(value.$from) &&
    Object.keys(value.$from).length === 2 &&
    Number.isInteger(value.$from.step) &&
    typeof value.$from.path === "string";
}

function inspect(value, visit, depth = 0) {
  if (depth > MAX_REFERENCE_DEPTH) return false;
  if (isReference(value)) return visit(value.$from);
  if (Array.isArray(value)) return value.every(item => inspect(item, visit, depth + 1));
  if (isPlainObject(value)) {
    return Object.values(value).every(item => inspect(item, visit, depth + 1));
  }
  return true;
}

function readPath(value, path) {
  const parts = path.split(".");
  if (!parts.length || parts.length > MAX_REFERENCE_DEPTH ||
      parts.some(part => !/^(?:[A-Za-z][A-Za-z0-9_]{0,39}|0|[1-9][0-9]{0,2})$/.test(part) ||
        FORBIDDEN_PATH_PARTS.has(part))) return { ok: false };
  let current = value;
  for (const part of parts) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, part)) return { ok: false };
    current = current[part];
  }
  if (typeof current === "string") {
    if (!current.trim() || current.length > MAX_REFERENCE_TEXT) return { ok: false };
    return { ok: true, value: current };
  }
  if (typeof current === "number" && Number.isFinite(current)) return { ok: true, value: current };
  return { ok: false };
}

/**
 * Validate references before any tool runs. Only explicitly chainable public
 * outputs may feed a tool that explicitly accepts chained input.
 */
export function validateToolInputReferences(input, stepIndex, steps, catalog) {
  const byId = new Map(catalog.map(tool => [tool.id, tool]));
  let found = false;
  const valid = inspect(input, reference => {
    found = true;
    const sourceStep = steps[reference.step];
    const sourceTool = sourceStep && byId.get(sourceStep.tool);
    const destinationTool = byId.get(steps[stepIndex]?.tool);
    if (!Number.isInteger(reference.step) || reference.step < 0 ||
        reference.step >= stepIndex || !sourceTool?.chainableOutput ||
        !destinationTool?.acceptsChainedInput) return false;
    const parts = reference.path.split(".");
    return Array.isArray(sourceTool.chainablePaths) && sourceTool.chainablePaths.includes(reference.path) &&
      parts.length > 0 && parts.length <= MAX_REFERENCE_DEPTH &&
      parts.every(part => /^(?:[A-Za-z][A-Za-z0-9_]{0,39}|0|[1-9][0-9]{0,2})$/.test(part) &&
        !FORBIDDEN_PATH_PARTS.has(part));
  });
  return { ok: valid, hasReferences: found };
}

/** Resolve references only from successful earlier step outputs. */
export function resolveToolInputReferences(input, results) {
  function resolve(value, depth = 0) {
    if (depth > MAX_REFERENCE_DEPTH) throw new Error("Tool input reference is too deeply nested.");
    if (isReference(value)) {
      const prior = results[value.$from.step];
      if (!prior?.ok) throw new Error("A previous tool step did not produce usable output.");
      const selected = readPath(prior.output, value.$from.path);
      if (!selected.ok) throw new Error("A previous tool result did not contain the requested field.");
      return selected.value;
    }
    if (Array.isArray(value)) return value.map(item => resolve(item, depth + 1));
    if (isPlainObject(value)) {
      const output = Object.create(null);
      for (const [key, child] of Object.entries(value)) {
        if (FORBIDDEN_PATH_PARTS.has(key)) throw new Error("Unsafe tool input key.");
        output[key] = resolve(child, depth + 1);
      }
      return output;
    }
    return value;
  }
  try {
    return { ok: true, input: resolve(input) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
