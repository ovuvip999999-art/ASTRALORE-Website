const MAX_FILES = 30;
export const MAX_ANDROID_GENERATION_FILES = 12;

export function normalizeAndroidGenerationPaths(filePaths, requiredPaths, isSafePath) {
  const extras = Array.isArray(filePaths) && typeof isSafePath === "function"
    ? filePaths.filter(path => isSafePath(path) && !requiredPaths.includes(path))
    : [];
  return [...requiredPaths, ...[...new Set(extras)].slice(0, Math.max(0, MAX_ANDROID_GENERATION_FILES - requiredPaths.length))];
}
const MAX_FILE_CHARS = 40000;
const MAX_TOTAL_CHARS = 250000;
const REQUIRED_FILES = [
  "settings.gradle.kts",
  "build.gradle.kts",
  "app/build.gradle.kts",
  "app/src/main/AndroidManifest.xml",
  "app/src/main/java"
];

function validationError(code, message) {
  const error = new TypeError(message);
  error.validationIssue = { code, message };
  return error;
}
function validPath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 300 &&
    /^[A-Za-z0-9._/-]+$/.test(value) &&
    !value.startsWith("/") && !value.endsWith("/") &&
    !value.includes("..") && !value.includes("//") &&
    !value.split("/").some(part => part.startsWith("."));
}
function parseJsonObject(raw) {
  if (typeof raw !== "string" || raw.length > 1200000) {
    throw validationError("INVALID_GENERATOR_RESPONSE", "The generator response was missing, invalid, or exceeded the response-size limit.");
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw validationError("MISSING_JSON_MANIFEST", "The generator did not return a JSON project manifest.");
  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch (error) {
    const detail = String(error?.message || error);
    if (end < raw.length - 1 || /unexpected end|unterminated|end of json/i.test(detail)) {
      throw validationError("TRUNCATED_JSON_MANIFEST", "The generated project manifest was incomplete.");
    }
    throw validationError("MALFORMED_JSON_MANIFEST", "The generated project manifest was not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw validationError("INVALID_MANIFEST_SHAPE", "The project manifest must be a JSON object.");
  }
  return parsed;
}
export function normalizeAndroidKotlinPackages(files) {
  if (!Array.isArray(files)) return files;
  const main = files.find(file => file?.path?.startsWith("app/src/main/java/") && file.path.endsWith("MainActivity.kt"));
  const canonicalPackage = main?.content?.match(/^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)/m)?.[1];
  if (!canonicalPackage) return files;
  const projectRoot = canonicalPackage.split(".").slice(0, 3).join(".");
  return files.map(file => {
    if (!file || typeof file.content !== "string" || !file.path.endsWith(".kt")) return file;
    let content = file.content.replace(/^\s*package\s+[A-Za-z_][A-Za-z0-9_.]*/m, "package " + canonicalPackage);
    content = content.replace(/^[ \t]*import[ \t]+([A-Za-z_][A-Za-z0-9_.]*)(?:[ \t]+as[ \t]+[A-Za-z_][A-Za-z0-9_]*)?[ \t]*;?[ \t]*$/gm, (line, imported) => {
      const belongsToProject = imported === projectRoot || imported.startsWith(projectRoot + ".");
      return belongsToProject ? "" : line;
    });
    return { ...file, content };
  });
}


export function formatAndroidViewIdInventory(files) {
  const ids = new Set();
  for (const file of Array.isArray(files) ? files : []) {
    if (!file?.path?.startsWith("app/src/main/res/") || !file.path.endsWith(".xml") || typeof file.content !== "string") continue;
    for (const match of file.content.matchAll(/@\+id\/([A-Za-z_][A-Za-z0-9_]*)/g)) ids.add(match[1]);
  }
  return ids.size ? [...ids].sort().map(id => "R.id." + id).join("\n") : "No Android view IDs have been generated yet.";
}

export function formatAndroidKotlinDeclarationInventory(files) {
  const entries = [];
  for (const file of Array.isArray(files) ? files : []) {
    if (!file?.path?.endsWith(".kt") || typeof file.content !== "string") continue;
    const packageName = file.content.match(/^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)/m)?.[1] || "(default package)";
    const names = [...file.content.matchAll(/^(?:(?:public|internal|protected|private)\s+)?(?:(?:data|sealed|enum|annotation)\s+)?(class|interface|object|typealias)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)].map(match => match[2]);
    if (names.length) entries.push(file.path + " [" + packageName + "]: " + [...new Set(names)].join(", "));
  }
  return entries.length ? entries.join("\n") : "No Kotlin declarations have been generated yet.";
}

export function inspectAndroidKotlinConsistency(files) {
  const kotlinFiles = files.filter(file => file.path.endsWith(".kt"));
  const declarations = new Map();
  const issues = [];
  for (const file of kotlinFiles) {
    const source = file.content;
    if (/\bconst\s+const\s+(?:val|var)\b/.test(source)) {
      issues.push({ code: "INVALID_KOTLIN_DECLARATION", message: file.path + " contains a duplicated const modifier." });
    }
    if (/\b(?:object|class)\s+R\s*\{/.test(source)) {
      issues.push({ code: "GENERATED_ANDROID_R_REDECLARATION", message: file.path + " declares R manually; Android generates this class." });
    }
    const pattern = /^(?:(?:data|sealed|enum|annotation)\s+)?(class|interface|object|typealias)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
    for (const match of source.matchAll(pattern)) {
      const name = match[2];
      const previous = declarations.get(name);
      if (previous) issues.push({ code: "DUPLICATE_KOTLIN_DECLARATION", message: name + " is declared in both " + previous + " and " + file.path + "." });
      else declarations.set(name, file.path);
    }
  }
  const resourceFiles = files.filter(file => file.path.startsWith("app/src/main/res/"));
  const resourceNames = new Set();
  const layoutIds = new Set();
  for (const file of resourceFiles) {
    const match = file.path.match(/^app\/src\/main\/res\/([^/]+)\/([^/]+)\.xml$/);
    if (match) {
      const folder = match[1].split("-")[0];
      if (folder === "values") {
        for (const value of file.content.matchAll(/<(string|color|style|dimen|bool|integer|array|plurals)\s+name=["']([A-Za-z_][A-Za-z0-9_]*)["']/g)) {
          resourceNames.add(value[1] + "/" + value[2]);
        }
      } else {
        resourceNames.add(folder + "/" + match[2]);
      }
    }
    if (/\.xml$/.test(file.path)) {
      for (const id of file.content.matchAll(/@\+id\/([A-Za-z_][A-Za-z0-9_]*)/g)) layoutIds.add(id[1]);
    }
  }
  for (const file of kotlinFiles) {
    for (const ref of file.content.matchAll(/R\.id\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (!layoutIds.has(ref[1])) issues.push({ code: "MISSING_ANDROID_VIEW_ID", message: file.path + " references R.id." + ref[1] + " but no supplied XML declares that ID." });
    }
  }
  for (const file of files.filter(item => item.path.endsWith(".xml"))) {
    for (const ref of file.content.matchAll(/@(?:string|color|drawable|mipmap|style)\/([A-Za-z_][A-Za-z0-9_]*)/g)) {
      const type = ref[0].slice(1, ref[0].indexOf("/"));
      if (!resourceNames.has(type + "/" + ref[1])) issues.push({ code: "MISSING_ANDROID_RESOURCE", message: file.path + " references missing @" + type + "/" + ref[1] + "." });
    }
  }
  return issues;
}

export function normalizeAndroidNavigationIdReferences(files) {
  if (!Array.isArray(files)) return files;
  const xmlFiles = files.filter(file => file.path.startsWith("app/src/main/res/") && file.path.endsWith(".xml"));
  const stringValues = new Map();
  for (const file of xmlFiles.filter(item => /\/values[^/]*\//.test(item.path))) {
    for (const match of file.content.matchAll(/<string\s+name=["']([A-Za-z_][A-Za-z0-9_]*)["'][^>]*>([\s\S]*?)<\/string>/g)) {
      stringValues.set(match[1], match[2].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim().toLowerCase());
    }
  }
  const idByLabel = new Map();
  for (const file of xmlFiles) {
    const tags = file.content.match(/<(?:item|[A-Za-z][A-Za-z0-9_.]*)\b[^>]*>/g) || [];
    for (const tag of tags) {
      const id = tag.match(/(?:android:)?id=["']@\+id\/([A-Za-z_][A-Za-z0-9_]*)["']/)?.[1];
      if (!id) continue;
      const labels = [];
      for (const attr of ["title", "text", "contentDescription"]) {
        const value = tag.match(new RegExp('(?:android:)?' + attr + '="([^"]+)"'))?.[1] || tag.match(new RegExp("(?:android:)?" + attr + "='([^']+)'"))?.[1];
        if (!value) continue;
        const stringRef = value.match(/^@string\/([A-Za-z_][A-Za-z0-9_]*)$/);
        labels.push((stringRef ? stringValues.get(stringRef[1]) || stringRef[1] : value).toLowerCase());
      }
      for (const label of labels) {
        const normalized = label.replace(/[^a-z0-9]+/g, " ").trim();
        for (const word of normalized.split(/\s+/).filter(Boolean)) {
          const existing = idByLabel.get(word) || new Set();
          existing.add(id);
          idByLabel.set(word, existing);
        }
      }
    }
  }
  const declaredIds = new Set(xmlFiles.flatMap(item => [...item.content.matchAll(/@\+id\/([A-Za-z_][A-Za-z0-9_]*)/g)].map(match => match[1])));
  return files.map(file => {
    if (!file.path.endsWith(".kt") || typeof file.content !== "string") return file;
    let content = file.content;
    for (const match of [...content.matchAll(/R\.id\.(nav_[A-Za-z_][A-Za-z0-9_]*)/g)]) {
      const missingId = match[1];
      if (declaredIds.has(missingId)) continue;
      const screen = missingId.slice(4).toLowerCase();
      const candidates = idByLabel.get(screen);
      if (candidates?.size === 1) {
        const replacement = [...candidates][0];
        content = content.replace(new RegExp("R\\.id\\." + missingId + "\\b", "g"), "R.id." + replacement);
      }
    }
    return { ...file, content };
  });
}

export function normalizeAndroidTestResourceReferences(files) {
  if (!Array.isArray(files)) return files;
  return files.map(file => {
    if (file?.path !== "app/src/test/java/com/astralore/generated/MainActivityTest.kt" ||
        typeof file.content !== "string") return file;
    // Android's content root is a framework-owned view ID, not an app resource.
    // Tests should use it rather than assuming an app layout declares main_container.
    return { ...file, content: file.content.replace(/\bR\.id\.main_container\b/g, "android.R.id.content") };
  });
}

export function normalizeAndroidLauncherIconReferences(files) {
  if (!Array.isArray(files)) return files;
  const manifestPath = "app/src/main/AndroidManifest.xml";
  const manifest = files.find(file => file?.path === manifestPath && typeof file.content === "string");
  if (!manifest || !/@mipmap\\/ic_launcher\\b/.test(manifest.content)) return files;
  const iconPath = "app/src/main/res/drawable/ic_launcher.xml";
  const existing = files.some(file => file?.path === iconPath);
  const normalized = files.map(file => file?.path === manifestPath
    ? { ...file, content: file.content.replace(/@mipmap\\/ic_launcher\\b/g, "@drawable/ic_launcher") }
    : file);
  if (!existing) normalized.push({
    path: iconPath,
    content: '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="48" android:viewportHeight="48"><path android:fillColor="#6750A4" android:pathData="M24,2A22,22 0,1 0,24 46A22,22 0,1 0,24 2"/><path android:fillColor="#FFFFFF" android:pathData="M13,15h22v4H13zM13,22h22v4H13zM13,29h15v4H13z"/></vector>'
  });
  return normalized;
}

export function validateAndroidProjectFiles(files) {
  if (!Array.isArray(files) || files.length < 5 || files.length > MAX_FILES) {
    throw validationError("INVALID_FILE_COUNT", "The project must contain between 5 and 30 source files.");
  }
  const seen = new Set();
  let totalCharacters = 0;
  const normalized = files.map(file => {
    if (!file || typeof file !== "object" || Array.isArray(file) ||
        !validPath(file.path) || typeof file.content !== "string" ||
        !file.content.length || file.content.length > MAX_FILE_CHARS ||
        file.content.includes("\0") || seen.has(file.path)) {
      throw validationError("INVALID_SOURCE_FILE", "A source file has an invalid path, duplicate path, empty content, or exceeds the per-file limit.");
    }
    if (/\.(?:jar|apk|aab|keystore|jks|png|jpe?g|webp|gif)$/i.test(file.path)) {
      throw validationError("DISALLOWED_BINARY_OR_SIGNING_FILE", "The manifest contains a binary asset or signing-credential file, which is not accepted.");
    }
    if (/^gradle\/wrapper\//i.test(file.path)) {
      throw validationError("DISALLOWED_GRADLE_WRAPPER", "Generated Gradle wrapper files are not accepted.");
    }
    if (/(?:service[_-]?role|private[_-]?key|secret[_-]?key|api[_-]?secret|api[_-]?key|password)\s*[:=]\s*["'][^"']{8,}/i.test(file.content)) {
      throw validationError("POSSIBLE_HARDCODED_SECRET", "A source file appears to contain a hard-coded credential or secret.");
    }
    seen.add(file.path);
    totalCharacters += file.content.length;
    return { path: file.path, content: file.content };
  });
  if (totalCharacters > MAX_TOTAL_CHARS) throw validationError("TOTAL_SOURCE_LIMIT_EXCEEDED", "The project exceeds the total source-character limit.");
  for (const required of REQUIRED_FILES.slice(0, 4)) {
    if (!seen.has(required)) throw validationError("MISSING_REQUIRED_BUILD_FILE", "A required Gradle or Android build file is missing: " + required);
  }
  if (!normalized.some(file => file.path.startsWith("app/src/main/java/") && file.path.endsWith("MainActivity.kt"))) {
    throw validationError("MISSING_MAIN_ACTIVITY", "The project is missing app/src/main/java/.../MainActivity.kt.");
  }
  if (!normalized.some(file => file.path.startsWith("app/src/test/java/") && file.path.endsWith("Test.kt"))) {
    throw validationError("MISSING_KOTLIN_UNIT_TEST", "The project is missing a Kotlin unit test under app/src/test/java/.");
  }
  const rootGradle = normalized.find(file => file.path === "build.gradle.kts")?.content || "";
  if (!rootGradle.includes('id("com.android.application") version "8.7.3"') ||
      !rootGradle.includes('id("org.jetbrains.kotlin.android") version "2.0.21"')) {
    throw validationError("UNSUPPORTED_BUILD_PLUGIN_VERSIONS", "The root Gradle file must declare the pinned Android Gradle Plugin 8.7.3 and Kotlin 2.0.21 versions.");
  }
  const appGradle = normalized.find(file => file.path === "app/build.gradle.kts")?.content || "";
  if (!/compileSdk\s*=\s*35/.test(appGradle) || !/minSdk\s*=\s*23/.test(appGradle)) {
    throw validationError("UNSUPPORTED_ANDROID_SDK_CONFIGURATION", "The app Gradle file must set compileSdk 35 and minSdk 23.");
  }
  if (!/testImplementation\s*\(?\s*["']junit:junit:4\.13\.2/.test(appGradle)) {
    throw validationError("MISSING_JUNIT_DEPENDENCY", "The app Gradle file must declare JUnit 4.13.2 as a test dependency.");
  }
  const manifest = normalized.find(file => file.path === "app/src/main/AndroidManifest.xml")?.content || "";
  if (!manifest.includes("android:exported=\"true\"") || !manifest.includes("android.intent.action.MAIN") ||
      !manifest.includes("android.intent.category.LAUNCHER")) {
    throw validationError("INVALID_LAUNCHER_ACTIVITY", "AndroidManifest.xml must declare an exported MAIN/LAUNCHER activity.");
  }
  if (!normalized.some(file => file.path.startsWith("app/src/main/res/values/") && file.path.endsWith("strings.xml"))) {
    throw validationError("MISSING_STRINGS_RESOURCE", "The project is missing app/src/main/res/values/strings.xml.");
  }
  // Catch unresolved imports within the generated app before a project is saved.
  const kotlinFiles = normalized.filter(file => file.path.endsWith(".kt"));
  const packageDeclarations = new Map();
  for (const file of kotlinFiles) {
    const packageName = file.content.match(/^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)/m)?.[1];
    if (!packageName) continue;
    const declarations = packageDeclarations.get(packageName) || new Set();
    for (const match of file.content.matchAll(/\b(?:class|interface|object|typealias|fun|val|var)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
      declarations.add(match[1]);
    }
    packageDeclarations.set(packageName, declarations);
  }
  const projectRoots = new Set([...packageDeclarations.keys()].map(name => name.split(".").slice(0, 3).join(".")));
  for (const file of kotlinFiles) {
    for (const match of file.content.matchAll(/^\s*import\s+([A-Za-z_][A-Za-z0-9_.]*)(?:\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?\s*$/gm)) {
      const imported = match[1];
      if (imported.endsWith(".*")) continue;
      const symbol = imported.slice(imported.lastIndexOf(".") + 1);
      if (symbol === "R" || symbol === "BuildConfig") continue;
      const importedPackage = imported.slice(0, imported.lastIndexOf("."));
      const belongsToProject = [...projectRoots].some(root => imported === root || imported.startsWith(root + "."));
      if (!belongsToProject) continue;
      if (!packageDeclarations.get(importedPackage)?.has(symbol)) {
        throw validationError("MISSING_INTERNAL_KOTLIN_DEPENDENCY", "A Kotlin source file imports an app declaration that is missing from the generated project.");
      }
    }
  }
  const consistencyIssues = inspectAndroidKotlinConsistency(normalized);
  if (consistencyIssues.length) {
    const first = consistencyIssues[0];
    throw validationError(first.code, first.message);
  }
  return {
    files: normalized,
    fileCount: normalized.length,
    totalCharacters,
    entry: "app/src/main/AndroidManifest.xml"
  };
}

export async function createAndroidProjectProposal({ request, generateProject } = {}) {
  if (typeof request !== "string" || !request.trim() || request.length > 4000 ||
      typeof generateProject !== "function") {
    throw new TypeError("A valid Android project request and generator are required.");
  }
  const generated = await generateProject({
    request: request.trim(),
    outputSchema: { files: [{ path: "relative/project/path", content: "complete text file content" }] }
  });
  const parsed = parseJsonObject(generated);
  // Enforce the runner's pinned Android toolchain deterministically instead of
  // relying on the model to reproduce exact plugin version declarations.
  if (Array.isArray(parsed.files)) {
    const rootBuildFile = parsed.files.find(file => file && file.path === "build.gradle.kts");
    if (rootBuildFile && typeof rootBuildFile.content === "string") {
      rootBuildFile.content = [
        'plugins {',
        '    id("com.android.application") version "8.7.3" apply false',
        '    id("org.jetbrains.kotlin.android") version "2.0.21" apply false',
        '}'
      ].join("\n");
    }
  }
  const packageNormalizedFiles = normalizeAndroidLauncherIconReferences(normalizeAndroidNavigationIdReferences(normalizeAndroidTestResourceReferences(normalizeAndroidKotlinPackages(parsed.files))));
  const validated = validateAndroidProjectFiles(packageNormalizedFiles);
  return {
    ok: true,
    platform: "android",
    mode: "android-source-project",
    execution: "awaiting-explicit-build-approval",
    plan: {
      requirements: Array.isArray(parsed.requirements)
        ? parsed.requirements.slice(0, 16).map(item => String(item).slice(0, 240))
        : [request.trim().slice(0, 240)],
      architecture: parsed.architecture && typeof parsed.architecture === "object" && !Array.isArray(parsed.architecture)
        ? Object.fromEntries(Object.entries(parsed.architecture).slice(0, 12).map(([key, value]) => [String(key).slice(0, 60), String(value).slice(0, 240)]))
        : { platform: "Android", language: "Kotlin", build: "Gradle Kotlin DSL", test: "JUnit unit tests" },
      integrations: Array.isArray(parsed.integrations)
        ? parsed.integrations.slice(0, 8).map(item => String(item).slice(0, 240))
        : ["Cloud integrations require the user's own authorized project credentials."]
    },
    artifact: {
      name: "astra-android-project",
      entry: validated.entry,
      files: validated.files,
      summary: { fileCount: validated.fileCount, totalCharacters: validated.totalCharacters },
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings.slice(0, 8).map(item => String(item).slice(0, 240)) : []
    }
  };
}
