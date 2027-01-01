const COLOR = /^#[0-9a-f]{6}$/i;
const SELECTOR = /^(?:body|#[A-Za-z_][A-Za-z0-9_-]*)(?:\s*>\s*(?:[a-z][a-z0-9-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)+(?::nth-of-type\([1-9]\d*\))?|[a-z][a-z0-9-]*:nth-of-type\([1-9]\d*\)|#[A-Za-z_][A-Za-z0-9_-]*))*$/i;

export function isSafeVisualSelector(value) {
  return typeof value === "string" && value.length <= 500 && SELECTOR.test(value);
}

export function normalizeVisualStyles(input = {}) {
  const styles = {};
  if (input.useColor !== false && COLOR.test(String(input.color || ""))) styles.color = String(input.color);
  if (input.useBackground !== false && COLOR.test(String(input.backgroundColor || ""))) styles.backgroundColor = String(input.backgroundColor);
  for (const key of ["fontSize", "padding", "margin", "borderRadius"]) {
    if (input[key] === "" || input[key] == null) continue;
    const number = Number(input[key]);
    const max = key === "borderRadius" ? 80 : 160;
    if (input["use" + key[0].toUpperCase() + key.slice(1)] !== false && Number.isFinite(number) && number >= 0 && number <= max) {
      styles[key] = number + "px";
    }
  }
  if (input.useTextAlign !== false && ["left", "center", "right", "justify"].includes(input.textAlign)) styles.textAlign = input.textAlign;
  if (input.useFontWeight !== false && ["300", "400", "500", "600", "700", "800", "900"].includes(String(input.fontWeight))) styles.fontWeight = String(input.fontWeight);
  return styles;
}

export function visualSelectionSummary(input = {}) {
  if (!input || !isSafeVisualSelector(input.selector)) return null;
  const tag = String(input.tag || "").toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(tag)) return null;
  const text = String(input.text || "").replace(/\s+/g, " ").trim().slice(0, 100);
  const raw = input.identity && typeof input.identity === "object" ? input.identity : {};
  const identity = {};
  for (const key of ["id", "className", "alt", "name", "type", "href"]) {
    const value = raw[key];
    if (typeof value === "string" && value.length <= 300) identity[key] = value;
  }
  return { selector: input.selector, tag, text, identity };
}
