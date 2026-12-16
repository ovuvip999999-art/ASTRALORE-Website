const MAX_MEMORY_TEXT = 240;
const MAX_MEMORY_CANDIDATES = 3;

// Memory is deliberately conservative. Never persist sensitive or identifying
// details, especially health, precise location, contact, credential, or minor data.
const SENSITIVE_MEMORY_PATTERNS = [
  /\\b(?:health|medical|diagnos(?:is|ed)|medication|medicine|symptom|therapy|therapist|mental health|disability|pregnan(?:t|cy)|weight|blood pressure|blood sugar)\\b/i,
  /\\b(?:suicid|self[- ]?harm|abuse|trauma|sexual|sex life|sexual orientation)\\b/i,
  /\\b(?:home address|street address|exact location|live at|reside at|phone number|mobile number|email address|password|passcode|api key|secret key|access token)\\b/i,
  /\\b(?:bank account|credit card|debit card|salary|income|financial account|government id|passport|aadhaar|social security)\\b/i,
  /\\b(?:school name|class section|date of birth|birthday|age is|i am \\d{1,2})\\b/i
];

function normalizeMemoryText(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[<>]/g, "")
    .replace(/[\\u0000-\\u001f\\u007f]/g, " ")
    .replace(/\\s+/g, " ")
    .trim()
    .slice(0, MAX_MEMORY_TEXT);
}

function memoryDedupeKey(value) {
  return normalizeMemoryText(value).toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
}

export function sanitizeMemoryCandidates(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const accepted = [];
  for (const raw of items.slice(0, 12)) {
    if (typeof raw !== "string") continue;
    const text = normalizeMemoryText(raw);
    if (!text || text.length < 8 || SENSITIVE_MEMORY_PATTERNS.some(pattern => pattern.test(text))) continue;
    const key = memoryDedupeKey(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    accepted.push(text);
    if (accepted.length >= MAX_MEMORY_CANDIDATES) break;
  }
  return accepted;
}

export { memoryDedupeKey, normalizeMemoryText };
