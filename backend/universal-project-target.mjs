const TARGETS = Object.freeze({
  web: Object.freeze({
    id: "web",
    label: "Static website",
    workflow: null,
    artifact: "astra-static-project.zip",
    execution: "static-validation-only",
    description: "HTML, CSS, JavaScript and static assets; packaged as a ZIP without executing generated code."
  }),
  node: Object.freeze({
    id: "node",
    label: "Node.js application",
    workflow: "astra-node-build.yml",
    artifact: "astra-node-build",
    execution: "isolated-github-runner",
    description: "Node.js project built in an isolated GitHub-hosted runner."
  }),
  android: Object.freeze({
    id: "android",
    label: "Android application",
    workflow: "astra-android-build.yml",
    artifact: "astra-android-apk",
    execution: "isolated-github-runner",
    description: "Gradle Android project; produces an unsigned debug APK."
  }),
  windows: Object.freeze({
    id: "windows",
    label: "Windows desktop application",
    workflow: "astra-windows-desktop-build.yml",
    artifact: "astra-windows-desktop",
    execution: "isolated-github-runner",
    description: ".NET Windows x64 project built in an isolated GitHub-hosted runner."
  })
});

const MATCHERS = Object.freeze([
  ["android", /\\b(android|apk|mobile app)\\b/i],
  ["windows", /\\b(windows desktop|windows app|\\.exe|desktop application)\\b/i],
  ["node", /\\b(node(?:\\.js)? app|node(?:\\.js)? application|backend service|api server)\\b/i],
  ["web", /\\b(website|web site|web app|web application|landing page|webpage|web page|frontend)\\b/i]
]);

export function listUniversalProjectTargets() {
  return Object.values(TARGETS).map(target => ({ ...target }));
}

export function resolveUniversalProjectTarget({ request, target } = {}) {
  if (typeof request !== "string" || !request.trim() || request.length > 4000) {
    throw new TypeError("A valid project request is required.");
  }

  const explicit = typeof target === "string" ? target.trim().toLowerCase() : "";
  if (explicit && !Object.hasOwn(TARGETS, explicit)) {
    throw new TypeError("The requested project target is not supported.");
  }

  const detected = MATCHERS.filter(([, pattern]) => pattern.test(request)).map(([id]) => id);
  if (explicit) {
    if (detected.length && !detected.includes(explicit)) {
      throw new Error("The explicit project target conflicts with the requested platform.");
    }
    return { ...TARGETS[explicit], selectedBy: "explicit" };
  }

  const unique = [...new Set(detected)];
  if (unique.length === 0) {
    return { status: "needs_target", supportedTargets: Object.keys(TARGETS) };
  }
  if (unique.length > 1) {
    return { status: "ambiguous_target", candidates: unique };
  }
  const selected = TARGETS[unique[0]];
  return { ...selected, selectedBy: "request" };
}
