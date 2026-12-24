import { Script } from "node:vm";
import { posix as path } from "node:path";
function fileMap(files) {
  return new Map((Array.isArray(files) ? files : []).filter(file =>
    file && typeof file.path === "string" && typeof file.content === "string"
  ).map(file => [file.path.split(String.fromCharCode(92)).join("/").replace(/^[.][/]/, ""), file.content]));
}
function hasAny(text, patterns) { return patterns.some(pattern => pattern.test(text)); }
function declaresOperation(js, verbs) {
  return verbs.some(verb => {
    const name = "[\\w$]*" + verb + "[\\w$]*";
    return new RegExp("\\bfunction\\s+" + name + "\\s*\\(", "i").test(js) ||
      new RegExp("\\b(?:const|let|var)\\s+" + name + "\\s*=", "i").test(js) ||
      new RegExp("\\b" + name + "\\s*\\(", "i").test(js);
  });
}

function buttonHasClickHandler(js, id) {
  const escaped = String(id).replace(/[^\w-]/g, character => String.fromCharCode(92) + character);
  const selector = "(?:getElementById\\s*\\(\\s*['\"]" + escaped + "['\"]\\s*\\)|querySelector\\s*\\(\\s*['\"]#" + escaped + "['\"]\\s*\\))";
  const direct = new RegExp(selector + "\\s*\\.\\s*(?:addEventListener\\s*\\(\\s*['\"]click['\"]|onclick\\s*=)", "i");
  if (direct.test(js)) return true;
  const assignment = new RegExp("(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:document\\s*\\.\\s*)?" + selector, "i").exec(js);
  if (!assignment) return false;
  const variable = assignment[1].replace(/[^\w-]/g, character => String.fromCharCode(92) + character);
  return new RegExp("\\b" + variable + "\\s*\\.\\s*(?:addEventListener\\s*\\(\\s*['\"]click['\"]|onclick\\s*=)", "i").test(js);
}

/** Static source review only: this module never executes generated project code. */
export function auditStaticProjectFunctionality(files, request = "") {
  const map = fileMap(files);
  const htmlEntries = [...map.entries()].filter(([path]) => /\.html?$/i.test(path));
  const jsEntries = [...map.entries()].filter(([path]) => /\.(?:m?js)$/i.test(path));
  const html = htmlEntries.map(([, content]) => content).join("\n");
  const js = jsEntries.map(([, content]) => content).join("\n");
  const prompt = String(request || "").toLowerCase();
  const requested = {
    add: /\b(add|insert|enroll)\b|\bcreate\s+(?:a\s+)?(?:new\s+)?(?:record|student|item|entry)\b/.test(prompt),
    edit: /\b(edit|update|modify)\b/.test(prompt),
    delete: /\b(delete|remove)\b/.test(prompt),
    search: /\b(search|filter)\b/.test(prompt),
    average: /\b(average|avg|mean|calculate|calculation|marks|scores?)\b/.test(prompt),
    total: /\b(total|count)\b/.test(prompt),
    chart: /\b(chart|graph|plot|visuali[sz]ation)\b/.test(prompt)
  };
  const interactive = /\\b(interactive|dashboard|web app|application|manage|management)\\b/.test(prompt) ||
    Object.values(requested).some(Boolean);

  const checks = [];
  const check = (id, label, passed) => checks.push({ id, label, passed: Boolean(passed) });
  const resolveLocal = (owner, raw) => {
    const value = String(raw || "").trim().split(/[?#]/, 1)[0];
    if (!value || /^(?:[a-z]+:|https?:|\/\/|#|data:|blob:)/i.test(value)) return null;
    let decoded = value;
    try { decoded = decodeURIComponent(value); } catch {}
    const base = path.dirname(owner);
    const resolved = path.normalize(path.join(base === "." ? "" : base, decoded)).replace(/^\\.\\//, "");
    return resolved.startsWith("../") || resolved === ".." ? null : resolved;
  };
  const missingAssets = [];
  for (const [owner, content] of htmlEntries) {
    for (const match of content.matchAll(/<(?:script|link)\\b[^>]*?(?:src|href)\\s*=\\s*["']([^"']+)["'][^>]*>/gi)) {
      const tag = match[0];
      if (/^<link\\b/i.test(tag) && !/\\bstylesheet\\b/i.test(tag) && !/\\bicon\\b/i.test(tag)) continue;
      const resolved = resolveLocal(owner, match[1]);
      if (resolved && !map.has(resolved)) missingAssets.push(owner + " -> " + match[1]);
    }
  }
  check("local-asset-references", "Every local HTML stylesheet and script reference resolves to a generated file", missingAssets.length === 0);
  const syntaxErrors = [];
  for (const [filePath, source] of jsEntries) {
    try { new Script(source, { filename: filePath }); }
    catch (error) { syntaxErrors.push(filePath + ": " + String(error?.message || error)); }
  }
  check("javascript-syntax", "All generated JavaScript files parse without syntax errors", syntaxErrors.length === 0);
  const declaredIds = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]));
  const missingDomIds = [];
  for (const match of js.matchAll(/(?:getElementById\s*\(\s*["']([^"']+)["']\s*\)|querySelector(?:All)?\s*\(\s*["']#([\w-]+)["']\s*\))/g)) {
    const id = match[1] || match[2];
    if (!declaredIds.has(id)) missingDomIds.push(id);
  }
  check("dom-targets-exist", "Static DOM selectors target IDs present in the HTML", missingDomIds.length === 0);
  const constDeclarations = [...js.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=/g)];
  const reassignedConst = constDeclarations.filter(match =>
    new RegExp("\\b" + match[1] + "\\s*=(?!=|>)").test(js.slice(match.index + match[0].length))
  );
  const selfReferentialDefaults = [...js.matchAll(/function\s+[\w$]+\s*\(\s*([\w$]+)\s*=\s*\1\b|(?:const|let|var)\s+[\w$]+\s*=\s*\([^)]*?([\w$]+)\s*=\s*\2\b/g)];
  check("obvious-runtime-defects", "No obvious const reassignment or self-referential parameter defaults", reassignedConst.length === 0 && selfReferentialDefaults.length === 0);
  if (!interactive) {
    const failed = checks.filter(item => !item.passed);
  const integrityDetails = [
    missingAssets.length ? "Missing local assets: " + missingAssets.join(", ") : "",
    syntaxErrors.length ? "JavaScript parse errors: " + syntaxErrors.join("; ") : "",
    missingDomIds.length ? "Missing HTML IDs: " + [...new Set(missingDomIds)].join(", ") : "",
    reassignedConst.length ? "Reassigned const declarations: " + reassignedConst.map(match => match[1]).join(", ") : "",
    selfReferentialDefaults.length ? "Self-referential parameter defaults detected." : ""
  ].filter(Boolean).join(" | ");
  const feedback = failed.length ? "The generated project failed ASTRA's source-level functionality gate: " +
    failed.map(item => item.label).join("; ") + (integrityDetails ? ". " + integrityDetails : "") +
    ". Implement real event handlers and data mutations, compute derived values from the current dataset, render requested charts from live data, remove placeholder actions, include every referenced local stylesheet/script file, fix JavaScript syntax errors and obvious runtime defects, and ensure DOM selectors target elements present in the HTML. Do not claim behavior that is not implemented." : "";
  return Object.freeze({ ok: failed.length === 0, skipped: false, checks, feedback,
    note: "Static source review only; generated code was not executed." });
}
