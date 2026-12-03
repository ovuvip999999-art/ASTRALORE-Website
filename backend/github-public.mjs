const API = "https://api.github.com";
const MAX_RESULTS = 6;
const BLOCKED_QUERY = /\b(?:weapon|firearm|gun|knife|knives|switchblade|sword|taser|pepper\s*spray|mace|brass\s*knuckles|explosive|bomb|poison|toxin|meth|cocaine|fentanyl|marijuana|cannabis|\bthc\b|vapes?|nicotine|cigarettes?|tobacco|alcohol|beer|wine|liquor|gambling|sports\s*betting|betting\s*sites?|online\s*casinos?|malware|ransomware|credential\s*theft|keylogger|blackout\s*challenge|choking\s*challenge|fire\s*challenge|train\s*surfing)\b/i;

function clean(value, max = 300) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

function count(value) {
  return Number.isInteger(value) ? Math.min(Math.max(value, 1), MAX_RESULTS) : 5;
}

function safeRepoPart(value) {
  return typeof value === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?$/.test(value) &&
    !value.includes("..");
}

async function requestJson(url, fetchImpl, signal) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ASTRALORE-ASTRA"
    },
    signal
  });
  if (response.status === 403 || response.status === 429) {
    const error = new Error("GitHub public API rate limit reached.");
    error.code = "GITHUB_RATE_LIMITED";
    throw error;
  }
  if (!response.ok) {
    const error = new Error("GitHub public API request failed.");
    error.code = "GITHUB_API_ERROR";
    throw error;
  }
  return response.json();
}

function projectRepository(item) {
  if (!item || typeof item !== "object" || item.private === true || typeof item.full_name !== "string") return null;
  const parts = item.full_name.split("/");
  if (parts.length !== 2 || !safeRepoPart(parts[0]) || !safeRepoPart(parts[1])) return null;
  return {
    name: clean(item.name, 100),
    owner: parts[0],
    repo: parts[1],
    fullName: clean(item.full_name, 205),
    description: clean(item.description, 400) || "No description provided.",
    url: "https://github.com/" + parts[0] + "/" + parts[1],
    language: clean(item.language, 60) || null,
    stars: Number.isSafeInteger(item.stargazers_count) ? Math.max(0, item.stargazers_count) : 0,
    forks: Number.isSafeInteger(item.forks_count) ? Math.max(0, item.forks_count) : 0,
    updatedAt: clean(item.updated_at, 40) || null,
    license: clean(item.license?.spdx_id, 40) || null
  };
}

export async function searchPublicGithubRepositories({
  query, maxResults = 5, fetchImpl = fetch, signal
}) {
  const q = clean(query, 160);
  if (q.length < 3) throw new Error("Enter at least three characters to search public GitHub repositories.");
  if (BLOCKED_QUERY.test(q)) return {
    status: "blocked",
    reason: "restricted_query",
    message: "ASTRA cannot search for this category of content."
  };
  const url = new URL(API + "/search/repositories");
  url.search = new URLSearchParams({
    q: q + " in:name,description",
    per_page: String(count(maxResults)),
    sort: "updated",
    order: "desc"
  }).toString();
  try {
    const data = await requestJson(url, fetchImpl, signal);
    const repositories = Array.isArray(data.items)
      ? data.items.slice(0, count(maxResults)).map(projectRepository).filter(Boolean)
      : [];
    return {
      status: "available",
      query: q,
      totalCount: Number.isSafeInteger(data.total_count) ? Math.max(0, data.total_count) : repositories.length,
      repositories
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error?.code === "GITHUB_RATE_LIMITED") return {
      status: "rate_limited",
      message: "GitHub's unauthenticated API rate limit has been reached. Try again later."
    };
    return { status: "unavailable", message: "GitHub public repository search is temporarily unavailable." };
  }
}

export async function getPublicGithubRepository({
  owner, repo, fetchImpl = fetch, signal
}) {
  if (!safeRepoPart(owner) || !safeRepoPart(repo)) {
    throw new Error("A valid public GitHub owner/repository name is required.");
  }
  const url = API + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  try {
    const data = await requestJson(url, fetchImpl, signal);
    if (data?.private === true || data?.visibility === "private") return { status: "unavailable", message: "Only public GitHub repositories can be inspected." };
    if (data?.private === true || data?.visibility === "private") return { status: "unavailable", message: "Only public GitHub repositories can be inspected." };
    const projected = projectRepository(data);
    if (!projected) return { status: "unavailable", message: "GitHub returned an invalid repository record." };
    return {
      status: "available",
      repository: {
        ...projected,
        defaultBranch: clean(data.default_branch, 100) || null,
        openIssues: Number.isSafeInteger(data.open_issues_count) ? Math.max(0, data.open_issues_count) : 0,
        topics: Array.isArray(data.topics) ? data.topics.slice(0, 12).map(topic => clean(topic, 40)).filter(Boolean) : [],
        visibility: data.visibility === "public" || data.visibility === "private" ? data.visibility : "unknown"
      }
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error?.code === "GITHUB_RATE_LIMITED") return {
      status: "rate_limited",
      message: "GitHub's unauthenticated API rate limit has been reached. Try again later."
    };
    return { status: "unavailable", message: "The public GitHub repository could not be retrieved." };
  }
}
