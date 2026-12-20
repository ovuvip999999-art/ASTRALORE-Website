const OWNER_REPO = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98}$/;
const FILE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?\/)(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+$/;

export function parseExplicitGitHubFileRead(message) {
  if (typeof message !== "string" || message.length > 8000) return null;
  const fileMatch = message.match(/\b(?:read|open|fetch|retrieve)\s+(?:the\s+)?(?:file\s+)?[`'"]?((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+)[`'"]?/i);
  if (!fileMatch) return null;
  const path = fileMatch[1].trim();
  if (path.length > 500 || !FILE_PATH.test(path) || path.split("/").some(part => part === "." || part === "..")) return null;

  const branchMatch = message.match(/\b(?:on\s+(?:the\s+)?branch|branch\s*:)\s*[`'"]?([A-Za-z0-9][A-Za-z0-9._/-]{0,239})/i);
  const ref = branchMatch?.[1]?.replace(/[.,;:!?]+$/, "") || "";
  if (ref && (ref.length > 120 || ref.startsWith("/") || ref.endsWith("/") || ref.includes("..") || ref.includes("//") || /[ ~^:?*\[\]\\]/.test(ref))) return null;

  const explicitRepository = message.match(/\b(?:from|in)\s+[`'"]?([A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98})/i);
  const candidates = [...message.matchAll(/\b([A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98})\b/g)];
  const repositoryFullName = explicitRepository?.[1] ||
    candidates.map(match => match[1]).find(candidate => candidate !== path && candidate !== ref);
  if (!repositoryFullName || !OWNER_REPO.test(repositoryFullName)) return null;

  return { repositoryFullName, path, ...(ref ? { ref } : {}) };
}


/**
 * Extracts an explicitly named repository context from repository-inspection
 * requests that mention several file paths. File paths must never be mistaken
 * for owner/repository identifiers.
 */
export function parseExplicitGitHubRepositoryContext(message) {
  if (typeof message !== "string" || message.length > 8000) return null;
  const repositoryMatch = message.match(/\\b(?:from|in)\\s+[`'"]?([A-Za-z0-9][A-Za-z0-9_.-]{0,98}\\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98})[`'"]?/i);
  if (!repositoryMatch) return null;
  const repositoryFullName = repositoryMatch[1];
  if (!OWNER_REPO.test(repositoryFullName)) return null;
  const branchMatch = message.match(/\\b(?:on\\s+)?branch\\s*[:=]?\\s*[`'"]?([A-Za-z0-9][A-Za-z0-9._/-]{0,239})/i);
  const ref = branchMatch?.[1]?.replace(/[.,;:!?]+$/, "") || "";
  if (ref && (ref.length > 120 || ref.startsWith("/") || ref.endsWith("/") || ref.includes("..") || ref.includes("//") || /[ ~^:?*\\[\\]\\\\]/.test(ref))) return null;
  return { repositoryFullName, ...(ref ? { ref } : {}) };
}
