const COLOR = /^#[0-9a-f]{6}$/i;
const SELECTOR = /^body(?:\s*>\s*[a-z][a-z0-9-]*:nth-of-type\([1-9]\d*\))*$/i;

export function isSafeVisualSelector(value) {
  return typeof value === "string" && value.length <= 500 && SELECTOR.test(value);
}

export function normalizeVisualStyles(input = {}) {
  const styles = {};
  if (input.useColor !== false && COLOR.test(String(input.color || ""))) styles.color = String(input.color);
  if (input.useBackground !== false && COLOR.test(String(input.backgroundColor || ""))) styles.backgroundColor = String(input.backgroundColor);
  for (const key of ["fontSize", "padding"]) {
    if (input[key] === "" || input[key] == null) continue;
    const number = Number(input[key]);
    if (input["use" + key[0].toUpperCase() + key.slice(1)] !== false && Number.isFinite(number) && number >= 0 && number <= 160) styles[key] = number + "px";
  }
  return styles;
}

export function visualSelectionSummary(input = {}) {
  if (!input || !isSafeVisualSelector(input.selector)) return null;
  const tag = String(input.tag || "").toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(tag)) return null;
  const text = String(input.text || "").replace(/\s+/g, " ").trim().slice(0, 100);
  return { selector: input.selector, tag, text };
}
