import { sanitizeMemoryCandidates } from "./memory-curator.mjs";

const STOP_WORDS = new Set([
  "about","after","again","also","answer","answers","because","been","before","being",
  "between","could","does","doing","from","have","here","into","just","like","make",
  "more","most","much","need","only","other","please","really","same","some","that",
  "their","them","then","there","these","they","this","those","through","very","want",
  "what","when","where","which","while","with","would","your","you","are","was","were",
  "and","but","for","not","the","too","can","how","why","its","it's","our","use"
]);

function tokens(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu) || [];
}

function normalizePhrase(value) {
  return tokens(value).filter(token => !STOP_WORDS.has(token)).join(" ");
}

/**
 * Rank a small, already account-scoped memory set against the active request.
 * This intentionally uses bounded lexical retrieval rather than paid embeddings.
 */
export function rankRelevantMemories(memories, query, { limit = 5, minimumScore = 0.78 } = {}) {
  if (!Array.isArray(memories) || !String(query || "").trim()) return [];
  const queryTokens = tokens(query).filter(token => !STOP_WORDS.has(token));
  const queryTerms = [...new Set(queryTokens)].slice(0, 32);
  if (!queryTerms.length) return [];

  const safeRows = [];
  for (const item of memories.slice(0, 40)) {
    const text = typeof item === "string" ? item : item?.text;
    const safe = sanitizeMemoryCandidates([text]);
    if (!safe.length) continue;
    safeRows.push({
      text: safe[0],
      updatedAt: typeof item === "object" && item ? item.updated_at || item.updatedAt || null : null
    });
  }
  if (!safeRows.length) return [];

  const documentTerms = safeRows.map(row => new Set(tokens(row.text).filter(token => !STOP_WORDS.has(token))));
  const ranked = safeRows.map((row, index) => {
    const terms = documentTerms[index];
    let overlap = 0;
    let weightedOverlap = 0;
    for (const term of queryTerms) {
      if (!terms.has(term)) continue;
      overlap += 1;
      const documentFrequency = documentTerms.reduce((count, set) => count + (set.has(term) ? 1 : 0), 0);
      const inverseFrequency = 1 + Math.log((safeRows.length + 1) / (documentFrequency + 1));
      weightedOverlap += inverseFrequency;
    }
    const coverage = overlap / queryTerms.length;
    const lengthNorm = Math.sqrt(Math.max(1, terms.size));
    const phrase = normalizePhrase(query).length >= 8 &&
      normalizePhrase(row.text).includes(normalizePhrase(query));
    const recencyDays = row.updatedAt && Number.isFinite(Date.parse(row.updatedAt))
      ? Math.max(0, (Date.now() - Date.parse(row.updatedAt)) / 86400000)
      : 365;
    const recencyBonus = Math.max(0, 0.12 * (1 - Math.min(recencyDays, 365) / 365));
    const score = (coverage * 1.2) + (weightedOverlap / lengthNorm * 0.5) +
      (phrase ? 0.8 : 0) + recencyBonus;
    return { ...row, score, overlap };
  });

  return ranked
    .filter(row => row.overlap > 0 && row.score >= minimumScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, Math.min(8, limit)))
    .map(({ text, score }) => ({ text, score: Number(score.toFixed(3)) }));
}

export { normalizePhrase, tokens };
