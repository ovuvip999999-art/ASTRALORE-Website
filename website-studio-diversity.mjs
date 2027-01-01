const ROLE_PATTERN = /data-blueprint-role=["']([^"']+)["']/gi;

function candidateFiles(candidate) {
  const files = Array.isArray(candidate?.files) ? candidate.files : [];
  const read = path => String(files.find(file => file?.path === path)?.content || "");
  return { html: read("index.html"), css: read("styles.css"), app: read("app.js") };
}

function unique(values) { return [...new Set(values)]; }

function layoutFingerprint(candidate) {
  const { html, css } = candidateFiles(candidate);
  const architecture = String(candidate?.spec?.architecture || "unknown");
  const roles = unique([...html.matchAll(ROLE_PATTERN)].map(match => match[1]));
  const roleOrder = [...html.matchAll(ROLE_PATTERN)].map(match => match[1]);
  const source = (html + "\n" + css).toLowerCase();
  const visual = [];
  if (/display\s*:\s*grid/.test(source)) visual.push("grid");
  if (/display\s*:\s*flex/.test(source)) visual.push("flex");
  if (/position\s*:\s*sticky/.test(source)) visual.push("sticky");
  if (/width\s*:\s*100vw/.test(source)) visual.push("full-bleed");
  if (/grid-template-columns\s*:\s*repeat\s*\(\s*12/.test(source)) visual.push("12-column");
  if (/grid-template-columns\s*:\s*minmax\s*\(\s*\d+px/.test(source)) visual.push("split-rail");
  if (/margin-left\s*:\s*auto|margin-right\s*:\s*auto/.test(source)) visual.push("auto-alignment");
  if (/min-height\s*:\s*\d+vh/.test(source)) visual.push("viewport-height");
  if (/border\s*:\s*\d+px/.test(source)) visual.push("framed");
  if (/@media\s*\(/.test(source)) visual.push("responsive");
  const compositionProperties = new Set(["display","grid-template-columns","grid-template-rows","grid-column","grid-row","width","max-width","min-height","height","margin","margin-left","margin-right","padding","position","background","border","text-align","font-family","font-size","align-items","justify-content"]);
  const composition = unique([...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(match => /blueprint-composed|data-blueprint-role|niche-home\[data-layout-architecture/.test(match[1]))
    .flatMap(match => match[2].split(";").map(declaration => {
      const split = declaration.indexOf(":");
      if (split < 0) return "";
      const property = declaration.slice(0, split).trim().toLowerCase();
      const value = declaration.slice(split + 1).trim().toLowerCase().replace(/\s+/g, " ");
      return compositionProperties.has(property) ? match[1].trim().replace(/\s+/g, " ") + "|" + property + ":" + value : "";
    }).filter(Boolean)));
  const sections = (html.match(/<section\b/gi) || []).length;
  const headings = (html.match(/<h[1-6]\b/gi) || []).length;
  const ctas = (html.match(/<(?:a|button)\b[^>]*(?:class=["'][^"']*(?:button|cta|primary)[^"']*["']|\bid=["'][^"']*(?:button|cta)[^"']*["'])/gi) || []).length;
  const images = (html.match(/<img\b/gi) || []).length;
  return { architecture, roles, roleOrder, visual: unique(visual), composition, sections, headings, ctas, images };
}

function jaccard(left, right) {
  const a = new Set(left), b = new Set(right);
  if (!a.size && !b.size) return 1;
  let intersection = 0;
  for (const value of a) if (b.has(value)) intersection++;
  return intersection / (a.size + b.size - intersection);
}

function orderSimilarity(left, right) {
  if (!left.length && !right.length) return 1;
  const width = Math.max(left.length, right.length);
  let matches = 0;
  for (let i = 0; i < Math.min(left.length, right.length); i++) if (left[i] === right[i]) matches++;
  return matches / width;
}

export function compareLayoutSimilarity(left, right) {
  const a = layoutFingerprint(left), b = layoutFingerprint(right);
  const architecture = a.architecture === b.architecture ? 1 : 0;
  const roles = jaccard(a.roles, b.roles);
  const order = orderSimilarity(a.roleOrder, b.roleOrder);
  const visual = jaccard(a.visual, b.visual);
  const composition = jaccard(a.composition, b.composition);
  // A renamed architecture with identical markup and CSS remains a near-duplicate.
  return Math.min(1, Math.max(0, architecture * 0.10 + roles * 0.14 + order * 0.14 + visual * 0.14 + composition * 0.48));
}

export function evaluateWebsiteCandidate(candidate) {
  const { html, css, app } = candidateFiles(candidate);
  const fingerprint = layoutFingerprint(candidate);
  const checks = {
    document: /<!doctype html/i.test(html) && /<title\b/i.test(html) && /name=["']viewport["']/i.test(html),
    semanticContent: fingerprint.sections >= 3 || fingerprint.roles.length >= 3,
    headingHierarchy: /<h1\b/i.test(html) && fingerprint.headings >= 3,
    clearAction: /<(?:a|button)\b/i.test(html) && fingerprint.ctas > 0,
    visualAssets: fingerprint.images > 0 || /<svg\b/i.test(html) || /data-artwork-variation/.test(app),
    responsive: /@media\s*\(/i.test(css),
    composition: fingerprint.visual.some(value => ["grid","flex","sticky","full-bleed","12-column","split-rail","framed"].includes(value)),
    architectureStyles: css.includes("layout-architecture-") || html.includes("data-blueprint-layout") || html.includes("data-blueprint-role"),
    localRuntime: !/(?:src|href)=["']https?:\/\//i.test(html)
  };
  const weights = { document: 10, semanticContent: 15, headingHierarchy: 10, clearAction: 10, visualAssets: 10, responsive: 15, composition: 15, architectureStyles: 10, localRuntime: 5 };
  const score = Object.entries(checks).reduce((total, [key, passed]) => total + (passed ? weights[key] : 0), 0);
  return { score, checks, fingerprint, quality: score >= 75 ? "strong" : score >= 55 ? "usable" : "weak" };
}

export function selectDiverseCandidates(candidates, options = {}) {
  const limit = Math.max(1, Math.min(8, Number.isInteger(options.limit) ? options.limit : 4));
  const maxSimilarity = Number.isFinite(options.maxSimilarity) ? Math.min(1, Math.max(0, options.maxSimilarity)) : 0.80;
  const ranked = (Array.isArray(candidates) ? candidates : [])
    .filter(candidate => candidate && Array.isArray(candidate.files))
    .map(candidate => ({ candidate, report: evaluateWebsiteCandidate(candidate) }))
    .sort((a, b) => b.report.score - a.report.score);
  const selected = [];
  const rejected = [];
  while (selected.length < limit && ranked.length) {
    let bestIndex = -1, bestUtility = -Infinity;
    for (let i = 0; i < ranked.length; i++) {
      const item = ranked[i];
      const comparisons = selected.map(chosen => compareLayoutSimilarity(item.candidate, chosen.candidate));
      const maxSeen = comparisons.length ? Math.max(...comparisons) : 0;
      const sameArchitecture = selected.some(chosen => chosen.report.fingerprint.architecture === item.report.fingerprint.architecture);
      const uniqueArchitectureBonus = sameArchitecture ? -18 : 12;
      const utility = item.report.score - maxSeen * 38 + uniqueArchitectureBonus;
      if (comparisons.length && maxSeen >= maxSimilarity) continue;
      if (utility > bestUtility) { bestUtility = utility; bestIndex = i; }
    }
    // Never relax the similarity ceiling just to fill all preview slots.
    // Showing fewer genuinely different options is better than presenting a
    // near-duplicate with a different architecture label.
    if (bestIndex < 0) break;
    const [chosen] = ranked.splice(bestIndex, 1);
    chosen.report.similarityToSelected = selected.length
      ? Math.max(...selected.map(item => compareLayoutSimilarity(chosen.candidate, item.candidate)))
      : 0;
    selected.push(chosen);
  }
  for (const item of ranked) rejected.push({ architecture: item.report.fingerprint.architecture, score: item.report.score, reason: "Lower quality or too similar to selected layouts." });
  return {
    candidates: selected.map(item => item.candidate),
    report: {
      evaluated: candidates?.length || 0,
      selected: selected.length,
      rejected,
      qualityScores: selected.map(item => ({ architecture: item.report.fingerprint.architecture, score: item.report.score, quality: item.report.quality, similarityToSelected: Number(item.report.similarityToSelected.toFixed(3)) }))
    }
  };
}
