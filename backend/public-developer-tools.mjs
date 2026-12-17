const MAX_RESULTS = 5;
const BLOCKED_QUERY = /\\b(?:weapon|firearm|gun|knife|knives|switchblade|sword|taser|pepper\\s*spray|mace|brass\\s*knuckles|explosive|bomb|poison|toxin|meth|cocaine|fentanyl|marijuana|cannabis|\\bthc\\b|vapes?|nicotine|cigarettes?|tobacco|alcohol|beer|wine|liquor|gambling|sports\\s*betting|betting\\s*sites?|online\\s*casinos?|malware|ransomware|credential\\s*theft|keylogger)\\b/i;

function clean(value, max = 300) {
  return typeof value === "string"
    ? value.replace(/[\\u0000-\\u001f\\u007f]/g, " ").replace(/\\s+/g, " ").trim().slice(0, max)
    : "";
}
function boundedCount(value) {
  return Number.isInteger(value) ? Math.min(Math.max(value, 1), MAX_RESULTS) : 5;
}
function blocked(query) {
  return BLOCKED_QUERY.test(query) ? {
    status: "blocked",
    reason: "restricted_query",
    message: "ASTRA cannot search for this category of content."
  } : null;
}
async function getJson(url, fetchImpl, signal, provider) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Accept: "application/json", "User-Agent": "ASTRALORE-ASTRA" },
    signal
  });
  if (response.status === 429 || response.status === 403) {
    const error = new Error(provider + " rate limit reached.");
    error.code = "RATE_LIMITED";
    throw error;
  }
  if (!response.ok) throw new Error(provider + " request failed.");
  return response.json();
}

export async function searchNpmPackages({ query, maxResults = 5, fetchImpl = fetch, signal }) {
  const q = clean(query, 160);
  if (q.length < 2) throw new Error("Enter at least two characters to search npm packages.");
  const denied = blocked(q);
  if (denied) return denied;
  const url = new URL("https://registry.npmjs.org/-/v1/search");
  url.search = new URLSearchParams({ text: q, size: String(boundedCount(maxResults)) }).toString();
  try {
    const data = await getJson(url, fetchImpl, signal, "npm");
    const packages = Array.isArray(data.objects) ? data.objects.slice(0, boundedCount(maxResults)).map(row => {
      const item = row?.package || {};
      return {
        name: clean(item.name, 120),
        version: clean(item.version, 60),
        description: clean(item.description, 360),
        url: typeof item.links?.npm === "string" && item.links.npm.startsWith("https://www.npmjs.com/package/")
          ? item.links.npm : "https://www.npmjs.com/package/" + encodeURIComponent(clean(item.name, 120)),
        updatedAt: clean(item.date, 40) || null,
        keywords: Array.isArray(item.keywords) ? item.keywords.slice(0, 8).map(x => clean(x, 40)).filter(Boolean) : []
      };
    }).filter(item => item.name) : [];
    return { status: "available", query: q, totalCount: Number.isSafeInteger(data.total) ? data.total : packages.length, packages };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { status: error?.code === "RATE_LIMITED" ? "rate_limited" : "unavailable",
      message: error?.code === "RATE_LIMITED" ? "The npm registry rate limit was reached. Try again later." : "The npm package registry is temporarily unavailable." };
  }
}

export async function searchGitlabProjects({ query, maxResults = 5, fetchImpl = fetch, signal }) {
  const q = clean(query, 160);
  if (q.length < 2) throw new Error("Enter at least two characters to search public GitLab projects.");
  const denied = blocked(q);
  if (denied) return denied;
  const url = new URL("https://gitlab.com/api/v4/projects");
  url.search = new URLSearchParams({ search: q, simple: "true", per_page: String(boundedCount(maxResults)), order_by: "last_activity_at" }).toString();
  try {
    const data = await getJson(url, fetchImpl, signal, "GitLab");
    const projects = Array.isArray(data) ? data.slice(0, boundedCount(maxResults)).map(item => ({
      name: clean(item.name, 120),
      pathWithNamespace: clean(item.path_with_namespace, 180),
      description: clean(item.description, 360),
      url: typeof item.web_url === "string" && item.web_url.startsWith("https://gitlab.com/")
        ? item.web_url : null,
      stars: Number.isSafeInteger(item.star_count) ? Math.max(0, item.star_count) : 0,
      lastActivityAt: clean(item.last_activity_at, 40) || null,
      visibility: item.visibility === "public" ? "public" : "unknown"
    })).filter(item => item.name && item.url && item.visibility === "public") : [];
    return { status: "available", query: q, projects };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { status: error?.code === "RATE_LIMITED" ? "rate_limited" : "unavailable",
      message: error?.code === "RATE_LIMITED" ? "GitLab's public API rate limit was reached. Try again later." : "GitLab public project search is temporarily unavailable." };
  }
}
