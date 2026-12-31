const EXTENSIONS = new Map([
  ["html","HTML"],["htm","HTML"],["css","CSS"],["scss","SCSS"],["less","LESS"],
  ["js","JavaScript"],["mjs","JavaScript"],["cjs","JavaScript"],["jsx","JSX"],
  ["ts","TypeScript"],["tsx","TSX"],["json","JSON"],["md","Markdown"],
  ["mdx","MDX"],["xml","XML"],["svg","SVG"],["yaml","YAML"],["yml","YAML"],
  ["toml","TOML"],["py","Python"],["sh","Shell"],["sql","SQL"],["txt","Plain text"]
]);

export function languageForPath(path = "") {
  const name = String(path).split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "Plain text" : EXTENSIONS.get(name.slice(dot + 1).toLowerCase()) || "Plain text";
}

export function lineColumn(text, offset) {
  const safeOffset = Math.max(0, Math.min(String(text).length, Number(offset) || 0));
  const before = String(text).slice(0, safeOffset);
  const line = before.split("\n").length;
  return { line, column: safeOffset - before.lastIndexOf("\n") };
}

export function findNextMatch(text, query, from = 0, caseSensitive = false) {
  const source = String(text), needle = String(query);
  if (!needle) return null;
  const haystack = caseSensitive ? source : source.toLocaleLowerCase();
  const term = caseSensitive ? needle : needle.toLocaleLowerCase();
  const start = Math.max(0, Math.min(source.length, Number(from) || 0));
  let index = haystack.indexOf(term, start);
  if (index < 0 && start > 0) index = haystack.indexOf(term, 0);
  return index < 0 ? null : { start: index, end: index + needle.length };
}

export function replaceAllText(text, query, replacement, caseSensitive = false) {
  const source = String(text), needle = String(query);
  if (!needle) return { value: source, count: 0 };
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = new RegExp(escaped, caseSensitive ? "g" : "gi");
  let count = 0;
  const value = source.replace(expression, () => { count += 1; return String(replacement); });
  return { value, count };
}

export function indentSelection(text, start, end, indent = "  ", outdent = false) {
  const source = String(text);
  const low = Math.max(0, Math.min(source.length, Math.min(start, end)));
  const high = Math.max(low, Math.min(source.length, Math.max(start, end)));
  const lineStart = source.lastIndexOf("\n", Math.max(0, low - 1)) + 1;
  const lineEndIndex = source.indexOf("\n", high);
  const lineEnd = lineEndIndex < 0 ? source.length : lineEndIndex;
  const block = source.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const transformed = lines.map(line => outdent
    ? (line.startsWith(indent) ? line.slice(indent.length) : line.startsWith("\t") ? line.slice(1) : line.replace(/^ {1,2}/, ""))
    : indent + line).join("\n");
  const value = source.slice(0, lineStart) + transformed + source.slice(lineEnd);
  const delta = transformed.length - block.length;
  const selectionStart = Math.max(lineStart, low + (outdent ? Math.min(0, delta) : indent.length));
  const selectionEnd = Math.max(selectionStart, high + delta);
  return { value, selectionStart, selectionEnd };
}
