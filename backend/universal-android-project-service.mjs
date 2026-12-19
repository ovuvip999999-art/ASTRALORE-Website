const MAX_FILES = 30;
const MAX_FILE_CHARS = 40000;
const MAX_TOTAL_CHARS = 250000;
const REQUIRED_FILES = [
  "settings.gradle.kts",
  "build.gradle.kts",
  "app/build.gradle.kts",
  "app/src/main/AndroidManifest.xml",
  "app/src/main/java"
];

function validPath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 300 &&
    /^[A-Za-z0-9._/-]+$/.test(value) &&
    !value.startsWith("/") && !value.endsWith("/") &&
    !value.includes("..") && !value.includes("//") &&
    !value.split("/").some(part => part.startsWith("."));
}
function parseJsonObject(raw) {
  if (typeof raw !== "string" || raw.length > 1200000) {
    throw new TypeError("The generated Android project response is invalid or too large.");
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The Android project generator returned no JSON manifest.");
  const parsed = JSON.parse(raw.slice(start, end + 1));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("The Android project manifest must be an object.");
  }
  return parsed;
}
export function validateAndroidProjectFiles(files) {
  if (!Array.isArray(files) || files.length < 5 || files.length > MAX_FILES) {
    throw new TypeError("The Android project must contain between 5 and 30 source files.");
  }
  const seen = new Set();
  let totalCharacters = 0;
  const normalized = files.map(file => {
    if (!file || typeof file !== "object" || Array.isArray(file) ||
        !validPath(file.path) || typeof file.content !== "string" ||
        !file.content.length || file.content.length > MAX_FILE_CHARS ||
        file.content.includes("\0") || seen.has(file.path)) {
      throw new TypeError("The Android project contains an invalid, duplicate, empty, or oversized file.");
    }
    if (/\.(?:jar|apk|aab|keystore|jks|png|jpe?g|webp|gif)$/i.test(file.path)) {
      throw new TypeError("Binary assets and signing credentials cannot be generated in the text manifest.");
    }
    if (/^gradle\/wrapper\//i.test(file.path)) {
      throw new TypeError("Generated Gradle wrapper binaries and scripts are not accepted.");
    }
    if (/(?:service[_-]?role|private[_-]?key|secret[_-]?key|password)\s*[:=]\s*["'][^"']{8,}/i.test(file.content)) {
      throw new TypeError("The project appears to contain a hard-coded secret.");
    }
    seen.add(file.path);
    totalCharacters += file.content.length;
    return { path: file.path, content: file.content };
  });
  if (totalCharacters > MAX_TOTAL_CHARS) throw new TypeError("The Android project exceeds the total source limit.");
  for (const required of REQUIRED_FILES.slice(0, 4)) {
    if (!seen.has(required)) throw new TypeError("The Android project is missing required build file: " + required);
  }
  if (!normalized.some(file => file.path.startsWith("app/src/main/java/") && file.path.endsWith("MainActivity.kt"))) {
    throw new TypeError("The Android project is missing its Kotlin MainActivity.");
  }
  if (!normalized.some(file => file.path.startsWith("app/src/test/java/") && file.path.endsWith("Test.kt"))) {
    throw new TypeError("The Android project is missing a Kotlin unit test.");
  }
  const rootGradle = normalized.find(file => file.path === "build.gradle.kts")?.content || "";
  if (!rootGradle.includes('id("com.android.application") version "8.7.3"') ||
      !rootGradle.includes('id("org.jetbrains.kotlin.android") version "2.0.21"')) {
    throw new TypeError("The Android project must use the pinned Android Gradle Plugin and Kotlin versions.");
  }
  const appGradle = normalized.find(file => file.path === "app/build.gradle.kts")?.content || "";
  if (!/compileSdk\s*=\s*35/.test(appGradle) || !/minSdk\s*=\s*23/.test(appGradle)) {
    throw new TypeError("The Android project must target the pinned Android SDK configuration.");
  }
  if (!/testImplementation\s*\(?\s*["']junit:junit:4\.13\.2/.test(appGradle)) {
    throw new TypeError("The Android project must declare the pinned JUnit unit-test dependency.");
  }
  const manifest = normalized.find(file => file.path === "app/src/main/AndroidManifest.xml")?.content || "";
  if (!manifest.includes("android:exported=\"true\"") || !manifest.includes("android.intent.action.MAIN") ||
      !manifest.includes("android.intent.category.LAUNCHER")) {
    throw new TypeError("The Android manifest must expose a valid launcher activity.");
  }
  if (!normalized.some(file => file.path.startsWith("app/src/main/res/values/") && file.path.endsWith("strings.xml"))) {
    throw new TypeError("The Android project is missing its application strings resource.");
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
  const validated = validateAndroidProjectFiles(parsed.files);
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
}    if (/^gradle\/wrapper\//i.test(file.path)) {
      throw new TypeError("Generated Gradle wrapper binaries and scripts are not accepted.");
    }
    if (/(?:service[_-]?role|private[_-]?key|secret[_-]?key|password)\s*[:=]\s*["'][^"']{8,}/i.test(file.content)) {
      throw new TypeError("The project appears to contain a hard-coded secret.");
    }
    seen.add(file.path);
    totalCharacters += file.content.length;
    return { path: file.path, content: file.content };
  });
  if (totalCharacters > MAX_TOTAL_CHARS) throw new TypeError("The Android project exceeds the total source limit.");
  for (const required of REQUIRED_FILES.slice(0, 4)) {
    if (!seen.has(required)) throw new TypeError("The Android project is missing required build file: " + required);
  }
  if (!normalized.some(file => file.path.startsWith("app/src/main/java/") && file.path.endsWith("MainActivity.kt"))) {
    throw new TypeError("The Android project is missing its Kotlin MainActivity.");
  }
  if (!normalized.some(file => file.path.startsWith("app/src/main/res/values/") && file.path.endsWith("strings.xml"))) {
    throw new TypeError("The Android project is missing its application strings resource.");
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
  const validated = validateAndroidProjectFiles(parsed.files);
  return {
    ok: true,
    platform: "android",
    mode: "android-source-project",
    execution: "awaiting-explicit-build-approval",
    artifact: {
      name: "astra-android-project",
      entry: validated.entry,
      files: validated.files,
      summary: { fileCount: validated.fileCount, totalCharacters: validated.totalCharacters },
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings.slice(0, 8).map(item => String(item).slice(0, 240)) : []
    }
  };
}
