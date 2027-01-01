const PRETTIER_VERSION = "3.5.3";
const PRETTIER_BASE = "https://esm.sh/prettier@" + PRETTIER_VERSION;
const PLUGIN_URLS = {
  babel: PRETTIER_BASE + "/plugins/babel?bundle",
  estree: PRETTIER_BASE + "/plugins/estree?bundle",
  typescript: PRETTIER_BASE + "/plugins/typescript?bundle",
  html: PRETTIER_BASE + "/plugins/html?bundle",
  xml: "https://esm.sh/@prettier/plugin-xml@3.4.1?bundle",
  postcss: PRETTIER_BASE + "/plugins/postcss?bundle",
  markdown: PRETTIER_BASE + "/plugins/markdown?bundle",
  yaml: PRETTIER_BASE + "/plugins/yaml?bundle",
  graphql: PRETTIER_BASE + "/plugins/graphql?bundle",
  angular: PRETTIER_BASE + "/plugins/angular?bundle",
  astro: "https://esm.sh/prettier-plugin-astro@0.14.1?bundle",
  svelte: "https://esm.sh/prettier-plugin-svelte@3.4.0?bundle",
  toml: "https://esm.sh/prettier-plugin-toml@2.0.1?bundle",
  sh: "https://esm.sh/prettier-plugin-sh@0.14.0?bundle"
};
const PARSERS = {
  JavaScript: ["babel", ["babel", "estree"]],
  JSX: ["babel", ["babel", "estree"]],
  TypeScript: ["typescript", ["typescript"]],
  TSX: ["typescript", ["typescript"]],
  CSS: ["css", ["postcss"]],
  SCSS: ["scss", ["postcss"]],
  LESS: ["less", ["postcss"]],
  HTML: ["html", ["html"]],
  XML: ["xml", ["xml"]],
  SVG: ["xml", ["xml"]],
  Vue: ["vue", ["html"]],
  Angular: ["angular", ["angular"]],
  Markdown: ["markdown", ["markdown"]],
  MDX: ["mdx", ["markdown"]],
  YAML: ["yaml", ["yaml"]],
  GraphQL: ["graphql", ["graphql"]],
  Astro: ["astro", ["astro"]],
  Svelte: ["svelte", ["svelte"]],
  TOML: ["toml", ["toml"]],
  Shell: ["sh", ["sh"]]
};
const formatterPromises = new Map();
let sqlFormatterPromise;
function loadSqlFormatter() {
  if (!sqlFormatterPromise) sqlFormatterPromise = import("https://esm.sh/sql-formatter@15.5.2?bundle").catch(error => {
    sqlFormatterPromise = null;
    throw new Error("Could not load the SQL formatter. Check your connection and retry. " + error.message);
  });
  return sqlFormatterPromise;
}

function pluginModule(name) {
  if (!formatterPromises.has(name)) {
    const url = PLUGIN_URLS[name];
    if (!url) return Promise.reject(new Error("No formatter plugin is configured for " + name + "."));
    formatterPromises.set(name, import(url).catch(error => {
      formatterPromises.delete(name);
      throw new Error("Could not load the " + name + " formatter. Check your connection and retry. " + error.message);
    }));
  }
  return formatterPromises.get(name);
}

async function loadPrettier() {
  if (!formatterPromises.has("prettier-core")) {
    formatterPromises.set("prettier-core", import(PRETTIER_BASE + "/standalone?bundle").catch(error => {
      formatterPromises.delete("prettier-core");
      throw new Error("Could not load the local formatting engine. Check your connection and retry. " + error.message);
    }));
  }
  return formatterPromises.get("prettier-core");
}

export function formatterLanguageSupport() {
  return Object.keys(PARSERS).concat(["SQL"]);
}

export async function formatDocumentAsync(source, language, options = {}) {
  const input = String(source ?? "");
  try {
    if (language === "JSON") {
      const formatted = JSON.stringify(JSON.parse(input), null, 2) + "\n";
      return { formatted, changed: formatted !== input };
    }
    if (language === "SQL") {
      const mod = await loadSqlFormatter();
      const format = mod.format || mod.default?.format;
      if (typeof format !== "function") throw new Error("SQL formatter did not expose its format function.");
      const formatted = format(input, { language: options.sqlDialect || "sql", tabWidth: 2, keywordCase: "upper", linesBetweenQueries: 2 });
      return { formatted: formatted.replace(/\s*$/, "") + "\n", changed: formatted !== input };
    }
    const config = PARSERS[language];
    if (!config) return { formatted: input, changed: false, unsupported: true };
    const [parser, pluginNames] = config;
    const [prettier, ...plugins] = await Promise.all([loadPrettier(), ...pluginNames.map(pluginModule)]);
    const formatted = await prettier.format(input, {
      parser,
      plugins,
      tabWidth: 2,
      useTabs: false,
      semi: true,
      singleQuote: true,
      trailingComma: "all",
      endOfLine: "lf",
      printWidth: 100
    });
    return { formatted, changed: formatted !== input };
  } catch (error) {
    return { formatted: input, changed: false, error: error.message };
  }
}
