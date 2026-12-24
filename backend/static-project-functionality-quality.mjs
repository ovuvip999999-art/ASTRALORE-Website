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
    if (!value || /^(?:[a-z]+:|\\/\\/|#|data:|blob:)/i.test(value)) return null;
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
  const constNames = [...js.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=/g)].map(match => match[1]);
  const reassignedConst = constNames.filter(name =>
    new RegExp("\\b" + name + "\\s*=(?!=|>)").test(js.slice(js.indexOf(name) + name.length))
  );
  const selfReferentialDefaults = [...js.matchAll(/function\s+[\w$]+\s*\(\s*([\w$]+)\s*=\s*\1\b|(?:const|let|var)\s+[\w$]+\s*=\s*\([^)]*?([\w$]+)\s*=\s*\2\b/g)];
  check("obvious-runtime-defects", "No obvious const reassignment or self-referential parameter defaults", reassignedConst.length === 0 && selfReferentialDefaults.length === 0);
  if (!interactive) {
    const failed = checks.filter(item => !item.passed);
    const feedback = failed.length ? "Generated project integrity validation failed: " +
      failed.map(item => item.label).join("; ") +
      ". Include every referenced local file, correct broken paths, and fix JavaScript syntax errors." : "";
    return Object.freeze({ ok: failed.length === 0, skipped: true, checks, feedback });
  }

  check("html-entry", "HTML entry point exists", htmlEntries.length > 0);
  check("javascript-source", "Local JavaScript implementation exists", jsEntries.length > 0);
  const refs = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)]
    .map(match => match[1].split(/[?#]/, 1)[0].replace(/^[.][/]/, ""));
  check("javascript-linked", "HTML loads a generated local JavaScript file",
    jsEntries.length > 0 && refs.some(ref => map.has(ref) || [...map.keys()].some(path => path.endsWith("/" + ref))));

  const placeholder = /\b(?:would open here|coming soon|not implemented|implement this|todo:|placeholder action|demo only)\b/i.test(html + "\n" + js);
  check("no-placeholder-actions", "No placeholder or non-implemented actions remain", !placeholder);

  const ids = [...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]);
  const listenerPresent = /addEventListener\s*\(/.test(js);
  const referencedIds = ids.filter(id =>
    js.includes('getElementById("' + id + '")') ||
    js.includes("getElementById('" + id + "')") ||
    js.includes('querySelector("#' + id + '")') ||
    js.includes("querySelector('#" + id + "')")
  );
  const buttonIds = [...html.matchAll(/<button\b([^>]*)>/gi)]
    .map(match => match[1].match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1]).filter(Boolean);
  const delegatedClickHandler = /(?:document|window|document\s*\.\s*body)\s*\.\s*addEventListener\s*\(\s*["']click["']/i.test(js);
  check("button-event-wiring", "Each identified button has a direct or delegated click handler",
    buttonIds.length === 0 || (listenerPresent && (delegatedClickHandler || buttonIds.every(id => buttonHasClickHandler(js, id)))));
  const interactiveControls = /<(?:button|input\b[^>]*\btype\s*=\s*["']?(?:button|submit|reset)|[^>]+\brole\s*=\s*["']button["'])/i.test(html);
  const controlEventBinding = /addEventListener\s*\(\s*["'](?:click|submit|change|input|keydown)["']/i.test(js) ||
    /\bon(?:click|submit|change)\s*=/i.test(html + "\n" + js);
  check("interactive-control-events", "Visible buttons and button-like controls have an event-handling path",
    !interactiveControls || controlEventBinding);

  if (requested.add) check("add-operation", "Add operation mutates application data",
    declaresOperation(js, ["add", "create", "insert", "enroll"]) && hasAny(js, [
      /\.(?:push|unshift|concat)\s*\(/,
      /\bset[A-Z]\w*\s*\(/,
      /\b[A-Za-z_$][\w$]*\s*=\s*\[[\s\S]{0,240}?\.\.\s*[A-Za-z_$]/
    ]));
  if (requested.edit) check("edit-operation", "Edit operation updates an existing record",
    declaresOperation(js, ["edit", "update", "modify", "save"]) && hasAny(js, [
      /\.findIndex\s*\(/, /\.map\s*\(/, /\[[^\]]+\]\s*=/, /\.find\s*\([^)]*\)\s*;?\s*\w+\s*=/
    ]));
  if (requested.delete) check("delete-operation", "Delete operation removes a record",
    declaresOperation(js, ["delete", "remove"]) && hasAny(js, [/\.splice\s*\(/, /\.filter\s*\(/]));
  if (requested.search) check("search-operation", "Search/filter uses input events and data filtering",
    /addEventListener\s*\(\s*['"]input['"]/.test(js) && /\.filter\s*\(/.test(js) && /\b(search|filter)\b/i.test(html + js));
  if (requested.average) check("calculation-operation", "Average is computed from record values",
    /\.(?:reduce|map)\s*\(/.test(js) &&
    /\b(?:average|avg|mean)[\w$]*/i.test(html + js) &&
    /\b(?:marks?|scores?)[\w$]*/i.test(html + js));
  if (requested.total) check("total-count-operation", "Displayed total is derived from the current collection",
    /\.length\b/.test(js) && /\b(total|count|students|records)\b/i.test(html + js));
  if (requested.chart) {
    // Accept safe local Canvas, SVG, and DOM renderers, but require the renderer
    // to iterate over data so a decorative/static chart cannot pass.
    const chartSurface = /<(?:canvas|svg)\b/i.test(html) ||
      /<(?:div|section)\b[^>]*(?:id|class)\s*=\s*["'][^"']*(?:chart|graph|plot|performance)[^"']*["']/i.test(html) ||
      /document\s*\.\s*createElement\s*\(\s*["']canvas["']\s*\)/i.test(js) ||
      /document\s*\.\s*createElementNS\s*\(/i.test(js);
    const iteratesData = /\.(?:map|forEach|reduce)\s*\(/i.test(js) || /\bfor\s*\([^)]*\bof\b/i.test(js);
    const canvasDataDrawing = /\b(?:forEach|map)\s*\(\s*\([^)]*\)\s*=>[\s\S]{0,240}?\.(?:fillRect|strokeRect|arc|lineTo|moveTo)\s*\(/i.test(js) ||
      /\bfor\s*\([^)]*\bof\s+[^)]*\)[\s\S]{0,240}?\.(?:fillRect|strokeRect|arc|lineTo|moveTo)\s*\(/i.test(js);
    const canvasRenderer = /getContext\s*\(\s*["']2d["']\s*\)/i.test(js) &&
      /\.(?:fillRect|strokeRect|clearRect|arc|lineTo|moveTo|beginPath|stroke|fill)\s*\(/i.test(js) && canvasDataDrawing;
    const svgRenderer = /createElementNS\s*\(/i.test(js) &&
      /(?:appendChild|replaceChildren|setAttribute|innerHTML)/i.test(js) && iteratesData;
    const domChartRenderer = /(?:render|draw|update|build)\w*(?:chart|graph|plot)|(?:chart|graph|plot)\w*(?:render|draw|update|build)/i.test(js) &&
      /(?:innerHTML|insertAdjacentHTML|appendChild|replaceChildren|createElement)\s*(?:=|\()/i.test(js) && iteratesData;
    check("chart-implementation", "Chart has a rendering surface and JavaScript implementation",
      chartSurface && (canvasRenderer || svgRenderer || domChartRenderer));
  }

  const failed = checks.filter(item => !item.passed);
  const feedback = failed.length ? "The generated project failed ASTRA's source-level functionality gate: " +
    failed.map(item => item.label).join("; ") +
    ". Implement real event handlers and data mutations, compute derived values from the current dataset, render requested charts from live data, remove placeholder actions, include every referenced local stylesheet/script file, fix JavaScript syntax errors, and ensure DOM selectors target elements present in the HTML. Do not claim behavior that is not implemented." : "";
  return Object.freeze({ ok: failed.length === 0, skipped: false, checks, feedback,
    note: "Static source review only; generated code was not executed." });
}
