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


const TOKEN_PATTERN = /(<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|<\/?[A-Za-z][^>]*>|@[A-Za-z-]+|\b(?:async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|false|finally|for|from|function|if|import|in|instanceof|let|new|null|of|return|static|super|switch|this|throw|true|try|typeof|var|void|while|yield|interface|type|public|private|protected|implements|enum)\b|\b\d+(?:\.\d+)?\b)/g;

function escapeMarkup(value) {
  return String(value).replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
}

function tokenClass(token, language) {
  if (/^(?:<!--|\/\*|\/\/)/.test(token)) return "comment";
  if (/^(?:"|')/.test(token)) return "string";
  if (/^<\/?[A-Za-z]/.test(token)) return "tag";
  if (/^@/.test(token)) return "keyword";
  if (/^\d/.test(token)) return "number";
  if (/^(?:true|false|null)$/.test(token)) return "literal";
  if (/^(?:async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|finally|for|from|function|if|import|in|instanceof|let|new|of|return|static|super|switch|this|throw|try|typeof|var|void|while|yield|interface|type|public|private|protected|implements|enum)$/.test(token)) return "keyword";
  return language === "CSS" && /^[-a-z]+$/i.test(token) ? "property" : "";
}

export function highlightCode(source, language = "Plain text") {
  const text = String(source ?? "");
  if (!["HTML", "CSS", "SCSS", "LESS", "JavaScript", "JSX", "TypeScript", "TSX", "JSON", "XML", "SVG"].includes(language)) return escapeMarkup(text);
  TOKEN_PATTERN.lastIndex = 0;
  let output = "", cursor = 0, match;
  while ((match = TOKEN_PATTERN.exec(text))) {
    output += escapeMarkup(text.slice(cursor, match.index));
    const token = match[0], kind = tokenClass(token, language);
    output += kind ? '<span class="tok-' + kind + '">' + escapeMarkup(token) + '</span>' : escapeMarkup(token);
    cursor = match.index + token.length;
  }
  output += escapeMarkup(text.slice(cursor));
  return output || " ";
}

export function lineNumbers(source) {
  return Array.from({ length: Math.max(1, String(source ?? "").split("\n").length) }, (_, index) => index + 1).join("\n");
}

export function matchingPair(key) {
  return ({ "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "\`": "\`" })[key] || "";
}


const HTML_TAGS = ["a","article","aside","button","div","footer","form","h1","h2","h3","header","img","input","label","li","link","main","nav","ol","option","p","section","select","script","small","span","style","table","textarea","ul","video"];
const HTML_ATTRIBUTES = ["alt","aria-label","class","href","id","name","rel","role","src","target","title","type","value"];
const CSS_PROPERTIES = ["align-items","background","background-color","border","border-radius","box-shadow","color","display","flex","font-family","font-size","font-weight","gap","grid-template-columns","height","justify-content","line-height","margin","max-width","min-height","padding","position","text-align","transform","transition","width","z-index"];
const CSS_VALUES = ["block","flex","grid","inline-block","none","absolute","relative","fixed","center","space-between","auto","cover","contain","100%","inherit","transparent"];
const JS_WORDS = ["async","await","break","case","catch","class","const","continue","default","else","export","false","for","from","function","if","import","let","new","null","of","return","switch","this","throw","true","try","while"];

export function autocompleteSuggestions(source, cursor, language) {
  const text = String(source ?? ""), at = Math.max(0, Math.min(text.length, Number(cursor) || 0));
  const before = text.slice(0, at), line = before.slice(before.lastIndexOf("\\n") + 1);
  const match = line.match(/[A-Za-z_][\\w-]*$/), prefix = match?.[0] || "";
  const start = at - prefix.length;
  let pool = [], kind = "keyword", insert = value => value;
  if (["HTML","XML","SVG"].includes(language)) {
    const tag = line.match(/<([A-Za-z][\\w-]*)?$/);
    const attr = line.match(/<([A-Za-z][\\w-]*)\\s+([A-Za-z-]*)$/);
    if (tag) { pool = HTML_TAGS; kind = "tag"; insert = value => value + ">"; }
    else if (attr) { pool = HTML_ATTRIBUTES; kind = "attribute"; }
  } else if (["CSS","SCSS","LESS"].includes(language)) {
    const declaration = line.match(/(?:^|[;{])\\s*([\\w-]*)$/);
    const value = line.match(/:\\s*([\\w-]*)$/);
    if (value) { pool = CSS_VALUES; kind = "value"; }
    else if (declaration) { pool = CSS_PROPERTIES; kind = "property"; }
  } else if (["JavaScript","JSX","TypeScript","TSX"].includes(language)) {
    pool = JS_WORDS; kind = "keyword";
  }
  if (!pool.length || (prefix.length < 1 && !line.endsWith("<"))) return [];
  const lower = prefix.toLowerCase();
  return pool.filter(item => item.toLowerCase().startsWith(lower) && item.toLowerCase() !== lower)
    .slice(0, 8).map(label => ({ label, kind, start, end: at, text: insert(label) }));
}
