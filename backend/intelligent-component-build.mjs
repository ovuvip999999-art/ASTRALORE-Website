const textFile = file => file && typeof file.path === "string" && typeof file.content === "string";
const known = files => new Set(files.map(file => file.path.replace(/\\/g, "/").replace(/^\.\//, "")));
const exists = (set, candidates) => candidates.find(path => set.has(path)) || null;

function parseManifest(files) {
  const file = files.find(item => item.path === "package.json");
  if (!file) return { manifest: null, diagnostic: null };
  try {
    const manifest = JSON.parse(file.content);
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("package.json must contain an object.");
    return { manifest, diagnostic: null };
  } catch (error) {
    return {
      manifest: null,
      diagnostic: { path: "package.json", line: 1, column: 1, code: "BUILD_INVALID_MANIFEST", severity: "error", message: error.message || "package.json is invalid JSON." }
    };
  }
}

const FRAMEWORKS = [
  { name: "Next.js", packages: ["next"], entries: ["app/page.js", "app/page.jsx", "app/page.ts", "app/page.tsx", "src/app/page.js", "src/app/page.jsx", "src/app/page.ts", "src/app/page.tsx", "pages/index.js", "pages/index.jsx", "pages/index.ts", "pages/index.tsx", "src/pages/index.js", "src/pages/index.tsx"] },
  { name: "Vite", packages: ["vite"], entries: ["index.html"] },
  { name: "Astro", packages: ["astro"], entries: ["src/pages/index.astro"] },
  { name: "Nuxt", packages: ["nuxt"], entries: ["app.vue", "pages/index.vue"] },
  { name: "Angular", packages: ["@angular/cli"], entries: ["angular.json", "src/main.ts"] },
  { name: "SvelteKit", packages: ["@sveltejs/kit"], entries: ["src/routes/+page.svelte"] },
  { name: "Create React App", packages: ["react-scripts"], entries: ["public/index.html", "src/index.js", "src/index.tsx"] },
  { name: "Vue CLI", packages: ["@vue/cli-service"], entries: ["public/index.html", "src/main.js", "src/main.ts"] }
];

/**
 * Static framework/build readiness checks only. No package manager, build
 * command, network request, dependency installation, or project code runs.
 */
export function analyzeBuildConfiguration(inputFiles) {
  const files = (Array.isArray(inputFiles) ? inputFiles : []).filter(textFile);
  const paths = known(files);
  const { manifest, diagnostic: manifestError } = parseManifest(files);
  const diagnostics = manifestError ? [manifestError] : [];
  if (!manifest) {
    return Object.freeze({
      schemaVersion: 1, framework: "Unknown", status: manifestError ? "invalid" : "not-configured",
      hasBuildScript: false, diagnostics: Object.freeze(diagnostics),
      limitations: "No project build was executed. Add a package.json to enable framework and build-script checks."
    });
  }

  const dependencies = {
    ...(manifest.dependencies || {}),
    ...(manifest.devDependencies || {}),
    ...(manifest.peerDependencies || {}),
    ...(manifest.optionalDependencies || {})
  };
  const framework = FRAMEWORKS.find(item => item.packages.some(name => Object.hasOwn(dependencies, name)));
  const scripts = manifest.scripts && typeof manifest.scripts === "object" ? manifest.scripts : {};
  const hasBuildScript = typeof scripts.build === "string" && scripts.build.trim().length > 0;
  if (!hasBuildScript) diagnostics.push({
    path: "package.json", line: 1, column: 1, code: "BUILD_SCRIPT_MISSING", severity: "warning",
    message: "No package.json build script is defined. A production build cannot be started from the current manifest."
  });

  if (framework) {
    const entry = exists(paths, framework.entries);
    if (!entry) diagnostics.push({
      path: "package.json", line: 1, column: 1, code: "BUILD_ENTRY_MISSING", severity: "warning",
      message: framework.name + " is declared, but none of its recognized application entry files were found."
    });
    if (framework.name === "Angular" && !paths.has("angular.json")) diagnostics.push({
      path: "package.json", line: 1, column: 1, code: "BUILD_CONFIG_MISSING", severity: "warning",
      message: "Angular CLI is declared but angular.json is missing."
    });
  }

  const configCandidates = ["vite.config.js", "vite.config.ts", "vite.config.mjs", "next.config.js", "next.config.mjs", "next.config.ts", "astro.config.mjs", "astro.config.ts", "nuxt.config.js", "nuxt.config.ts", "svelte.config.js", "svelte.config.js"];
  const configs = configCandidates.filter(path => paths.has(path));
  const status = diagnostics.some(item => item.severity === "error") ? "invalid"
    : diagnostics.length ? "needs-attention" : "configured";
  return Object.freeze({
    schemaVersion: 1,
    framework: framework?.name || "Generic Node.js project",
    status,
    hasBuildScript,
    buildCommand: hasBuildScript ? scripts.build : null,
    entryPoint: framework ? exists(paths, framework.entries) : null,
    configFiles: Object.freeze(configs),
    diagnostics: Object.freeze(diagnostics.map(item => Object.freeze(item))),
    limitations: "Static configuration checks only. This does not install packages, execute npm scripts, run Vite/Webpack/Next builds, or verify deployment output."
  });
}
