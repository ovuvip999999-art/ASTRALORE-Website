/**
 * Extract the first complete JSON object from a model response.
 * Scans balanced braces while respecting quoted strings and escapes, so braces
 * inside generated HTML/CSS/JS strings cannot truncate the manifest.
 */
export function extractFirstJsonObject(value, { maxLength = 300000 } = {}) {
  const source = typeof value === "string" ? value : "";
  if (!source || source.length > maxLength) return null;

  const tick = String.fromCharCode(96);
  const fence = tick.repeat(3);
  const fencedPattern = new RegExp(fence + "(?:json|jsonc)?[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n" + fence, "gi");
  const candidates = [];
  for (const match of source.matchAll(fencedPattern)) candidates.push(match[1]);
  candidates.push(source);

  for (const candidate of candidates) {
    for (let start = candidate.indexOf("{"); start >= 0; start = candidate.indexOf("{", start + 1)) {
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let index = start; index < candidate.length; index += 1) {
        const character = candidate[index];
        if (inString) {
          if (escaped) escaped = false;
          else if (character === "\\") escaped = true;
          else if (character === '"') inString = false;
          continue;
        }
        if (character === '"') inString = true;
        else if (character === "{") depth += 1;
        else if (character === "}") {
          depth -= 1;
          if (depth === 0) {
            try {
              const parsed = JSON.parse(candidate.slice(start, index + 1));
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
            } catch {}
            break;
          }
        }
      }
    }
  }
  return null;
}
