function fileMap(files) {
  return new Map((Array.isArray(files) ? files : []).filter(file =>
    file && typeof file.path === "string" && typeof file.content === "string"
  ).map(file => [file.path.split(String.fromCharCode(92)).join("/").replace(/^[.][/]/, ""), file.content]));
}
function hasAny(text, patterns) { return patterns.some(pattern => pattern.test(text)); }
function declaresOperation(js, verbs) {
  // Expand camelCase and inspect declarations, avoiding false matches such as
  // addEventListener itself being mistaken for an Add operation.
  const expanded = String(js || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const declarations = [...expanded.matchAll(/(?:function\s+|(?:const|let|var)\s+)([A-Za-z_$][\w$]*(?:\s+[A-Za-z_$][\w$]*){0,4})\s*(?=\(|=)/gi)]
    .map(match => match[1].toLowerCase().split(/\s+/));
  return declarations.some(tokens => verbs.some(verb => tokens.includes(verb.toLowerCase())));
}

function buttonHasClickHandler(js, id) {
  const escaped = String(id).replace(/[^\w-]/g, character => String.fromCharCode(92) + character);
  const selector = "(?:getElementById\\s*\\(\\s*['\"]" + escaped + "['\"]\\s*\\)|querySelector\\s*\\(\\s*['\"]#" + escaped + "['\"]\\s*\\))";
  const listener = "\\s*(?:\\.\\s*|\\?\\.\\s*)(?:addEventListener\\s*\\(\\s*['\"]click['\"]|onclick\\s*=)";
  if (new RegExp(selector + listener, "i").test(js)) return true;
  const assignment = new RegExp("(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:document\\s*\\.\\s*)?" + selector, "i").exec(js);
  if (assignment) {
    const variable = assignment[1].replace(/[^\w-]/g, character => String.fromCharCode(92) + character);
    if (new RegExp("\\b" + variable + listener, "i").test(js)) return true;
  }
  return false;
}

function hasDelegatedClickHandler(js) {
  const source = String(js || "");
  const clickListener = /\b[A-Za-z_$][\w$]*(?:\s*\?\s*\.\s*|\s*\.\s*)addEventListener\s*\(\s*['"]click['"]/i.test(source);
  if (!clickListener) return false;
  const targetRouting = /\.\s*(?:closest|matches)\s*\(\s*['"][^'"]*(?:button|data-action|role)/i.test(source) ||
    /\bdataset\s*\.\s*(?:action|role)\b/i.test(source) ||
    /\bgetAttribute\s*\(\s*['"]data-action['"]/i.test(source);
  const collectionBinding = /querySelectorAll\s*\(\s*['"][^'"]*(?:button|data-action|role)/i.test(source) &&
    /\.\s*forEach\s*\(/i.test(source);
  return targetRouting || collectionBinding;
}

function hasBalancedJavaScriptDelimiters(source) {
  const stack = [];
  let quote = 0, escaped = false, lineComment = false, blockComment = false;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i), next = source.charCodeAt(i + 1);
    if (lineComment) { if (code === 10) lineComment = false; continue; }
    if (blockComment) { if (code === 42 && next === 47) { blockComment = false; i++; } continue; }
    if (quote) { if (escaped) { escaped = false; continue; } if (code === 92) { escaped = true; continue; } if (code === quote) quote = 0; continue; }
    if (code === 47 && next === 47) { lineComment = true; i++; continue; }
    if (code === 47 && next === 42) { blockComment = true; i++; continue; }
    if (code === 34 || code === 39 || code === 96) { quote = code; continue; }
    if (code === 40 || code === 91 || code === 123) stack.push(code);
    else if (code === 41 || code === 93 || code === 125) {
      const expected = code === 41 ? 40 : code === 93 ? 91 : 123;
      if (stack.pop() !== expected) return false;
    }
  }
  return quote === 0 && !blockComment && stack.length === 0;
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
  const interactive = /\b(interactive|dashboard|web app|application|manage|management)\b/.test(prompt) ||
    Object.values(requested).some(Boolean);
  const requiresJavaScript = interactive || /<script\b[^>]*\bsrc\s*=/i.test(html) || jsEntries.length > 0;

  const checks = [];
  const check = (id, label, passed) => checks.push({ id, label, passed: Boolean(passed) });
  check("html-entry", "HTML entry point exists", htmlEntries.length > 0);
  check("javascript-source", "Local JavaScript implementation exists when required", !requiresJavaScript || jsEntries.length > 0);
  const refs = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)]
    .map(match => match[1].split(/[?#]/, 1)[0].replace(/^[.][/]/, ""));
  const linkedJavaScript = refs.some(ref => {
    const owner = htmlEntries.find(([path]) => /\.html?$/i.test(path))?.[0] || "";
    const base = owner.includes("/") ? owner.slice(0, owner.lastIndexOf("/")) : "";
    const normalized = [];
    for (const part of ((base ? base + "/" : "") + ref).split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") normalized.pop(); else normalized.push(part);
    }
    return jsEntries.some(([path]) => path === normalized.join("/"));
  });
  check("javascript-linked", "HTML loads a generated local JavaScript file when required",
    !requiresJavaScript || (jsEntries.length > 0 && linkedJavaScript));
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
  const delegatedClickHandler = /(?:document|window|document\s*\.\s*(?:body|documentElement))\s*\.\s*addEventListener\s*\(\s*["']click["']/i.test(js) || hasDelegatedClickHandler(js);
  check("button-event-wiring", "Each identified button has a direct or delegated click handler",
    buttonIds.length === 0 || (listenerPresent && (delegatedClickHandler || buttonIds.every(id => buttonHasClickHandler(js, id)))));
  const interactiveControls = /<(?:button|input\b[^>]*\btype\s*=\s*["']?(?:button|submit|reset)|[^>]+\brole\s*=\s*["']button["'])/i.test(html);
  const controlEventBinding = /addEventListener\s*\(\s*["'](?:click|submit|change|input|keydown)["']/i.test(js) ||
    /\bon(?:click|submit|change)\s*=/i.test(html + "\n" + js);
  check("interactive-control-events", "Visible buttons and button-like controls have an event-handling path",
    !interactiveControls || controlEventBinding);

  if (requested.add) check("add-operation", "Add operation mutates application data",
    declaresOperation(js, ["add", "create", "insert", "enroll"]) &&
    hasAny(js, [/\.(?:push|unshift)\s*\(/, /\bset[A-Z]\w*\s*\(/, /\b[A-Za-z_$][\w$]*\s*=\s*\[\s*\.\.\.\s*[A-Za-z_$][\w$]*\s*,/]));
  if (requested.edit) check("edit-operation", "Edit operation updates an existing record",
    declaresOperation(js, ["edit", "update", "modify", "save"]) &&
    hasAny(js, [/\.findIndex\s*\(/, /\.find\s*\(/, /\.map\s*\(/, /\[[^\]]+\]\s*=/, /Object\.assign\s*\(/]));
  if (requested.delete) check("delete-operation", "Delete operation removes a record",
    declaresOperation(js, ["delete", "remove"]) && hasAny(js, [/\.splice\s*\(/, /\.filter\s*\(/]));
  if (requested.search) check("search-operation", "Search/filter uses input events and data filtering",
    /addEventListener\s*\(\s*['"]input['"]/.test(js) && /\.filter\s*\(/.test(js) && /\b(search|filter)\b/i.test(html + js));
  if (requested.average) {
    const expanded = (html + "\n" + js).replace(/([a-z0-9])([A-Z])/g, "$1 $2");
    check("calculation-operation", "Average is computed from record values",
      /\.reduce\s*\(/.test(js) && /\b(?:average|avg|mean)\b/i.test(expanded) && /\b(?:marks?|scores?)\b/i.test(expanded));
  }
  if (requested.total) check("total-count-operation", "Displayed total is derived from the current collection",
    /\.length\b/.test(js) && /\b(total|count|students|records)\b/i.test(html + js));
  if (requested.chart) {
    // Accept safe local Canvas, SVG, and DOM renderers, but require the renderer
    // to iterate over data so a decorative/static chart cannot pass.
    const chartSurface = /<(?:canvas|svg)\b/i.test(html) || /createElement\s*\(\s*["\x27]canvas["\x27]\s*\)/i.test(js) ||
      /<(?:div|section)\b[^>]*(?:id|class)\s*=\s*["'][^"']*(?:chart|graph|plot|performance)[^"']*["']/i.test(html);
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


  // Catch high-impact interaction defects that can pass superficial feature-name checks.
  const tbodyWithControls = /<tbody\\b[^>]*>[\\s\\S]*?<(?:form|input|select|textarea)\\b[\\s\\S]*?<\\/tbody\\s*>/i.test(html);
  const clearsRenderedContainer = /\\.innerHTML\\s*=\\s*(['"])\\s*\\1/i.test(js);
  check("form-controls-survive-render", "Rendered table containers do not own forms or controls that a render pass can erase",
    !(tbodyWithControls && clearsRenderedContainer));

  const recursiveClickHandler = /\\b([A-Za-z_$][\\w$]*)\\s*\\.\\s*addEventListener\\s*\\(\\s*['"]click['"]\\s*,\\s*(?:function\\s*\\([^)]*\\)|(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>)\\s*\\{[\\s\\S]{0,700}?\\b\\1\\s*\\.\\s*click\\s*\\(/i.test(js);
  check("no-recursive-click-handlers", "Click handlers do not recursively invoke the same button", !recursiveClickHandler);

  const unsafeIndexRemoval = /\\b([A-Za-z_$][\\w$]*)\\s*\\.\\s*splice\\s*\\(\\s*\\1\\s*\\.\\s*indexOf\\s*\\(/i.test(js);
  check("safe-delete-index", "Delete operations do not pass an unchecked indexOf result to splice", !unsafeIndexRemoval);

  const actionLinks = [...html.matchAll(/<a\\b([^>]*\\bdata-action\\s*=\\s*["']([^"']+)["'][^>]*)>/gi)];
  const unhandledActions = actionLinks.map(match => match[2]).filter(action =>
    !js.includes(action) || !/(?:addEventListener|onclick|closest|matches|dataset|getAttribute)/i.test(js)
  );
  check("navigation-actions-wired", "Action links have a corresponding JavaScript interaction path", unhandledActions.length === 0);

  // Integrity checks run for every generated static project, including non-interactive sites.
  const missingAssets = [];
  for (const [owner, content] of htmlEntries) {
    for (const match of content.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      const tag = match[0];
      if (/^<link\b/i.test(tag) && !/\bstylesheet\b/i.test(tag) && !/\bicon\b/i.test(tag)) continue;
      const raw = String(match[1] || "").trim().split(/[?#]/, 1)[0];
      if (!raw || /^(?:[a-z]+:|\/\/|#|data:|blob:)/i.test(raw)) continue;
      let decoded = raw;
      try { decoded = decodeURIComponent(raw); } catch {}
      const base = owner.includes("/") ? owner.slice(0, owner.lastIndexOf("/")) : "";
      const parts = (base ? base + "/" : "") + decoded;
      const normalized = [];
      for (const part of parts.split("/")) {
        if (!part || part === ".") continue;
        if (part === "..") normalized.pop();
        else normalized.push(part);
      }
      const resolved = normalized.join("/");
      if (!map.has(resolved)) missingAssets.push(owner + " -> " + raw);
    }
  }
  check("local-asset-references", "Every local stylesheet/script file reference resolves to a generated file", missingAssets.length === 0);
  const declaredIds = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]));
  const missingDomIds = [];
  for (const match of js.matchAll(/(?:getElementById\s*\(\s*["']([^"']+)["']\s*\)|querySelector(?:All)?\s*\(\s*["']#([\w-]+)["']\s*\))/g)) {
    const id = match[1] || match[2];
    if (!declaredIds.has(id)) missingDomIds.push(id);
  }
  check("dom-targets-exist", "Static DOM selectors target IDs present in the HTML", missingDomIds.length === 0);
  check("javascript-syntax", "JavaScript source has balanced delimiters and strings", jsEntries.length === 0 || hasBalancedJavaScriptDelimiters(js));
  const constDeclarations = [...js.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=/g)];
  const reassignedConst = constDeclarations.filter(match => {
    const assignment = new RegExp("(?:^|[;{}\\n])\\s*" + match[1] + "\\s*=(?!=|>)", "m");
    return assignment.test(js.slice(match.index + match[0].length));
  });
  const selfReferentialDefaults = [...js.matchAll(/function\s+[\w$]+\s*\(\s*([\w$]+)\s*=\s*\1\b/g)];
  check("obvious-runtime-defects", "No obvious const reassignment or self-referential parameter defaults", reassignedConst.length === 0 && selfReferentialDefaults.length === 0);

  const failed = checks.filter(item => !item.passed);
  const feedback = failed.length ? "The generated project failed ASTRA's source-level functionality gate: " +
    failed.map(item => item.label).join("; ") +
    (missingAssets.length ? ". Missing local assets: " + missingAssets.join(", ") : "") +
    (missingDomIds.length ? ". Missing HTML IDs: " + [...new Set(missingDomIds)].join(", ") : "") +
    (reassignedConst.length ? ". Reassigned const declarations: " + reassignedConst.map(match => match[1]).join(", ") : "") +
    (selfReferentialDefaults.length ? ". Self-referential parameter defaults detected" : "") +
    ". Implement real event handlers and data mutations, compute derived values from the current dataset, render requested charts from live data, remove placeholder actions, and link all local source files. Do not claim behavior that is not implemented." : "";
  return Object.freeze({ ok: failed.length === 0, skipped: !interactive, checks, feedback,
    note: "Static source review only; generated code was not executed." });
}
