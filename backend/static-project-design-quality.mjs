const STYLE_CATEGORIES = Object.freeze([
  { label: "design tokens", test: css => /:root\s*\{[^}]*--[\w-]+\s*:/is.test(css) },
  { label: "layout system", test: css => /display\s*:\s*(?:grid|flex)\b/i.test(css) },
  { label: "responsive rules", test: css => /@media\b/i.test(css) },
  { label: "typographic hierarchy", test: css => /font-family\s*:/i.test(css) && /(?:font-size|line-height|letter-spacing)\s*:/i.test(css) },
  { label: "layered surfaces", test: css => /(?:box-shadow|border-radius)\s*:/i.test(css) },
  { label: "original decorative detail", test: (css, html) => /(?:::before|::after|radial-gradient|linear-gradient)/i.test(css) || /<svg\b/i.test(html) }
]);

function fileMap(files) {
  return new Map((Array.isArray(files) ? files : []).filter(file =>
    file && typeof file.path === "string" && typeof file.content === "string"
  ).map(file => [file.path.split(String.fromCharCode(92)).join("/").replace(/^[.][/]/, ""), file.content]));
}

function resolveLocalPath(owner, reference) {
  const raw = String(reference || "").trim().split(/[?#]/, 1)[0];
  if (!raw || /^[a-z]+:/i.test(raw) || raw.startsWith("//") || raw.startsWith("#") || /^(?:data:|blob:)/i.test(raw)) return null;
  const base = String(owner || "").includes("/") ? owner.slice(0, owner.lastIndexOf("/")) : "";
  const normalized = [];
  for (const part of ((base ? base + "/" : "") + raw).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") normalized.pop();
    else normalized.push(part);
  }
  return normalized.join("/");
}

export function auditStaticProjectDesign(files) {
  const map = fileMap(files);
  const htmlFiles = [...map.entries()].filter(([path]) => /\.html?$/i.test(path));
  const cssFiles = [...map.entries()].filter(([path]) => /\.css$/i.test(path));
  if (!htmlFiles.length || !cssFiles.length) {
    return Object.freeze({ ok: true, skipped: true, score: null, checks: [], feedback: "" });
  }
  const [entryPath, html] = htmlFiles.find(([path]) => /(^|\/)index\.html?$/i.test(path)) || htmlFiles[0];
  const linkTags = [...html.matchAll(/<link\b[^>]*>/gi)].map(match => match[0]);
  const linkedStyles = linkTags.filter(tag => /\brel\s*=\s*["']?stylesheet["']?/i.test(tag))
    .map(tag => tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]).filter(Boolean);
  const css = (linkedStyles.length
    ? linkedStyles.map(path => map.get(resolveLocalPath(entryPath, path))).filter(Boolean)
    : cssFiles.map(([, content]) => content)).join("\n");
  const missingLinks = linkedStyles.length
    ? linkedStyles.filter(path => !map.has(resolveLocalPath(entryPath, path)))
    : ["HTML must link a local stylesheet"];
  const checks = STYLE_CATEGORIES.map(category => ({
    label: category.label,
    passed: category.test(css, html)
  }));
  const placeholderAssets = /url[(]\s*['"]?(?:https?:[/][/])?(?:www[.])?example[.](?:com|org|net|invalid)|url[(]\s*['"]?[^)]*(?:placeholder|replace[-_ ]?me|your[-_ ]?image)/i.test(css);
  checks.push({ label: "usable non-placeholder visual assets", passed: !placeholderAssets });
  const passed = checks.filter(check => check.passed).length;
  const missing = checks.filter(check => !check.passed).map(check => check.label);
  if (missingLinks.length) missing.push("valid local stylesheet references");
  const ok = passed >= 5 && missingLinks.length === 0 && !placeholderAssets;
  const feedback = ok ? "" :
    "The HTML entry is " + entryPath + ". Missing or weak visual foundations: " +
    [...new Set(missing)].join(", ") + (placeholderAssets ? "; remove placeholder/example.com visual assets" : "") +
    ". Add a cohesive tokenized design system, responsive grid/flex layout, typographic hierarchy, layered surfaces, and original CSS/SVG decoration. Preserve requested content and behavior.";
  return Object.freeze({ ok, skipped: false, score: Math.round(passed / checks.length * 100), checks, feedback });
}
