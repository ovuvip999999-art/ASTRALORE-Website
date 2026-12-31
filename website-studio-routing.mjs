/**
 * Pure, dependency-free routing helpers for the local static-site preview.
 * Shared by the browser workspace and Node's built-in test runner.
 */
export function resolveProjectReference(reference, fromPath = "index.html") {
  if (typeof reference !== "string" || !reference.trim()) return null;
  const value = reference.trim();
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|data:|blob:|mailto:|tel:|javascript:)/i.test(value) || value.startsWith("#")) return null;
  try {
    const rawPath = value.split(/[?#]/, 1)[0];
    if (!rawPath.startsWith("/")) {
      const baseParts = String(fromPath || "index.html").split("/").slice(0, -1);
      for (const rawSegment of rawPath.split("/")) {
        const segment = decodeURIComponent(rawSegment);
        if (!segment || segment === ".") continue;
        if (segment === "..") {
          if (!baseParts.length) return null;
          baseParts.pop();
        } else baseParts.push(segment);
      }
    }
    const encodedBase = String(fromPath || "index.html").split("/").map(encodeURIComponent).join("/");
    const base = new URL("https://studio-preview.invalid/" + encodedBase);
    const target = new URL(value, base);
    if (target.origin !== "https://studio-preview.invalid") return null;
    const decoded = decodeURIComponent(target.pathname);
    const segments = [];
    for (const segment of decoded.replace(/^\/+/, "").split("/")) {
      if (!segment || segment === ".") continue;
      if (segment === "..") {
        if (!segments.length) return null;
        segments.pop();
      } else {
        if (/[\x00-\x1f]/.test(segment) || segment.includes("\\")) return null;
        segments.push(segment);
      }
    }
    let path = segments.join("/");
    if (target.pathname.endsWith("/")) path = (path ? path + "/" : "") + "index.html";
    return { path, search: target.search, hash: target.hash };
  } catch {
    return null;
  }
}

export function resolvePageEntry(files, requested, fallback = "index.html") {
  const map = new Map((files || []).map(file => [file.path, file]));
  const isPage = file => file && file.kind === "text" && /\.html?$/i.test(file.path);
  const raw = typeof requested === "string" ? requested : "";
  const resolved = resolveProjectReference(raw.startsWith("/") ? raw : "/" + raw, "index.html");
  if (!resolved) return { entry: map.get(fallback) || (files || []).find(isPage) || null, missing: Boolean(raw), search: "", hash: "" };
  const candidates = [resolved.path];
  if (!/\.html?$/i.test(resolved.path)) {
    candidates.push(resolved.path + ".html");
    candidates.push(resolved.path.replace(/\/$/, "") + "/index.html");
  }
  const entry = candidates.map(path => map.get(path)).find(isPage);
  return { entry: entry || map.get(fallback) || (files || []).find(isPage) || null, missing: !entry, search: resolved.search, hash: resolved.hash };
}

export function listHtmlPages(files) {
  return (files || []).filter(file => file.kind === "text" && /\.html?$/i.test(file.path))
    .map(file => file.path).sort((a, b) => a === "index.html" ? -1 : b === "index.html" ? 1 : a.localeCompare(b));
}
