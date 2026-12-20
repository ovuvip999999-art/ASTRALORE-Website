import test from "node:test";
import assert from "node:assert/strict";
import { createAndroidProjectProposal, validateAndroidProjectFiles, normalizeAndroidGenerationPaths, normalizeAndroidKotlinPackages, formatAndroidKotlinDeclarationInventory, formatAndroidViewIdInventory, normalizeAndroidTestResourceReferences, normalizeAndroidNavigationIdReferences, normalizeAndroidLauncherIconReferences, MAX_ANDROID_GENERATION_FILES } from "./universal-android-project-service.mjs";

function validFiles() {
  return [
    { path: "settings.gradle.kts", content: "pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }\nrootProject.name = \"FitnessApp\"\ninclude(\":app\")" },
    { path: "build.gradle.kts", content: "plugins { id(\"com.android.application\") version \"8.7.3\" apply false; id(\"org.jetbrains.kotlin.android\") version \"2.0.21\" apply false }" },
    { path: "app/build.gradle.kts", content: "plugins { id(\"com.android.application\"); id(\"org.jetbrains.kotlin.android\") }\nandroid { namespace = \"com.astra.fitness\"; compileSdk = 35; defaultConfig { applicationId = \"com.astra.fitness\"; minSdk = 23; targetSdk = 35; versionCode = 1; versionName = \"1.0\" } }\n dependencies { testImplementation(\"junit:junit:4.13.2\") }" },
    { path: "app/src/main/AndroidManifest.xml", content: "<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\"><application android:label=\"Fitness\"><activity android:name=\".MainActivity\" android:exported=\"true\"><intent-filter><action android:name=\"android.intent.action.MAIN\"/><category android:name=\"android.intent.category.LAUNCHER\"/></intent-filter></activity></application></manifest>" },
    { path: "app/src/main/java/com/astra/fitness/MainActivity.kt", content: "package com.astra.fitness\nclass MainActivity" },
    { path: "app/src/main/res/values/strings.xml", content: "<resources><string name=\"app_name\">Fitness</string></resources>" },
    { path: "app/src/test/java/com/astra/fitness/FitnessLogicTest.kt", content: "package com.astra.fitness\nimport org.junit.Test\nimport org.junit.Assert.assertEquals\nclass FitnessLogicTest { @Test fun sampleMathWorks() { assertEquals(4, 2 + 2) } }" },
  ];
}

test("validates a complete minimal Android source manifest", () => {
  const result = validateAndroidProjectFiles(validFiles());
  assert.equal(result.fileCount, 7);
  assert.equal(result.entry, "app/src/main/AndroidManifest.xml");
});

test("rejects traversal, duplicate paths, oversized files and secrets", () => {
  const traversal = validFiles(); traversal[5].path = "../strings.xml";
  assert.throws(() => validateAndroidProjectFiles(traversal));
  const duplicate = validFiles(); duplicate[5].path = duplicate[4].path;
  assert.throws(() => validateAndroidProjectFiles(duplicate));
  const secret = validFiles(); secret[5].content = "API_SECRET=\"this-is-a-long-private-key-value\"";
  assert.throws(() => validateAndroidProjectFiles(secret));
  const large = validFiles(); large[5].content = "x".repeat(40001);
  assert.throws(() => validateAndroidProjectFiles(large));
});

test("rejects incomplete Android projects and generated Gradle wrapper binaries", () => {
  assert.throws(() => validateAndroidProjectFiles(validFiles().slice(0, 4)));
  const wrapper = validFiles(); wrapper.push({ path: "gradle/wrapper/gradle-wrapper.jar", content: "binary" });
  assert.throws(() => validateAndroidProjectFiles(wrapper));
});

test("generates a proposal only after manifest validation", async () => {
  const proposal = await createAndroidProjectProposal({
    request: "Build a workout tracker",
    generateProject: async () => JSON.stringify({ files: validFiles() })
  });
  assert.equal(proposal.ok, true);
  assert.equal(proposal.execution, "awaiting-explicit-build-approval");
  assert.equal(proposal.artifact.files.length, 7);
});

test("rejects malformed generator output", async () => {
  await assert.rejects(createAndroidProjectProposal({
    request: "Build app",
    generateProject: async () => "not json"
  }));
});

test("rejects unresolved imports between generated Kotlin source files", () => {
  const files = validFiles();
  files[4].content = "package com.astra.fitness\nimport com.astra.fitness.data.UserEntity\nclass MainActivity";
  let error;
  try {
    validateAndroidProjectFiles(files);
  } catch (caught) {
    error = caught;
  }
  assert.equal(error?.validationIssue?.code, "MISSING_INTERNAL_KOTLIN_DEPENDENCY");
});

test("accepts internal imports when the referenced Kotlin declaration is present", () => {
  const files = validFiles();
  files[4].content = "package com.astra.fitness\nimport com.astra.fitness.data.UserEntity\nclass MainActivity";
  files.push({
    path: "app/src/main/java/com/astra/fitness/data/UserEntity.kt",
    content: "package com.astra.fitness.data\ndata class UserEntity(val id: String)"
  });
  assert.equal(validateAndroidProjectFiles(files).fileCount, 8);
});


test("bounds Android generation to twelve source calls while retaining required paths", () => {
  const required = ["settings.gradle.kts", "build.gradle.kts", "app/build.gradle.kts", "app/src/main/AndroidManifest.xml", "app/src/main/java/com/astralore/generated/MainActivity.kt", "app/src/main/res/values/strings.xml", "app/src/test/java/com/astralore/generated/MainActivityTest.kt"];
  const extras = Array.from({ length: 12 }, (_, index) => `app/src/main/java/com/astralore/generated/Feature${index}.kt`);
  const safe = value => typeof value === "string" && value.endsWith(".kt") && !value.includes("..");
  const normalized = normalizeAndroidGenerationPaths([...required, ...extras], required, safe);
  assert.equal(MAX_ANDROID_GENERATION_FILES, 12);
  assert.equal(normalized.length, 12);
  assert.deepEqual(normalized.slice(0, required.length), required);
  assert.equal(new Set(normalized).size, normalized.length);
});



test("normalizes consolidated Kotlin declarations to the MainActivity package and removes self-imports", () => {
  const files = validFiles();
  files[4].content = "package com.astra.fitness\nimport com.astra.fitness.data.UserEntity\nclass MainActivity";
  files.push({
    path: "app/src/main/java/com/astra/fitness/data/UserEntity.kt",
    content: "package com.astra.fitness.data\ndata class UserEntity(val id: String)"
  });
  const normalized = normalizeAndroidKotlinPackages(files);
  assert.match(normalized[4].content, /^package com\.astra\.fitness/m);
  assert.doesNotMatch(normalized[4].content, /^import com\.astra\.fitness\./m);
  assert.match(normalized[7].content, /^package com\.astra\.fitness/m);
  assert.equal(validateAndroidProjectFiles(normalized).fileCount, 8);
});

test("leaves third-party and Android imports unchanged during package normalization", () => {
  const files = validFiles();
  files[4].content = "package com.astra.fitness\nimport android.os.Bundle\nimport androidx.appcompat.app.AppCompatActivity\nclass MainActivity";
  const normalized = normalizeAndroidKotlinPackages(files);
  assert.match(normalized[4].content, /import android\.os\.Bundle/);
  assert.match(normalized[4].content, /import androidx\.appcompat\.app\.AppCompatActivity/);
});


test("formats declarations from already generated Kotlin files for subsequent source prompts", () => {
  const inventory = formatAndroidKotlinDeclarationInventory([
    { path: "app/src/main/java/com/astralore/generated/data/FitTrackDatabase.kt", content: "package com.astralore.generated\ndata class Workout(val id: Long)\nclass FitTrackDatabase" },
    { path: "app/src/main/java/com/astralore/generated/data/FitTrackRepository.kt", content: "package com.astralore.generated\nclass FitTrackRepository" },
    { path: "app/src/main/res/values/strings.xml", content: "<resources/>" }
  ]);
  assert.match(inventory, /FitTrackDatabase\.kt \[com\.astralore\.generated\]: Workout, FitTrackDatabase/);
  assert.match(inventory, /FitTrackRepository/);
  assert.doesNotMatch(inventory, /strings\.xml/);
});

test("rejects duplicate app declarations, invalid Kotlin modifiers and manual Android R classes", () => {
  const duplicate = validFiles();
  duplicate.push({ path: "app/src/main/java/com/astra/fitness/Models.kt", content: "package com.astra.fitness\ndata class Workout(val id: String)" });
  duplicate[4].content += "\ndata class Workout(val id: String)";
  assert.throws(() => validateAndroidProjectFiles(duplicate), error => error.validationIssue?.code === "DUPLICATE_KOTLIN_DECLARATION");

  const invalid = validFiles();
  invalid[4].content += "\nconst const val nav_progress = 1";
  assert.throws(() => validateAndroidProjectFiles(invalid), error => error.validationIssue?.code === "INVALID_KOTLIN_DECLARATION");

  const manualR = validFiles();
  manualR[4].content += "\nobject R { object id { const val nav_home = 1 } }";
  assert.throws(() => validateAndroidProjectFiles(manualR), error => error.validationIssue?.code === "GENERATED_ANDROID_R_REDECLARATION");
});

test("rejects Kotlin references to view IDs absent from supplied XML", () => {
  const files = validFiles();
  files[4].content += "\nfun bind(view: android.view.View) { view.findViewById<android.view.View>(R.id.missingButton) }";
  assert.throws(() => validateAndroidProjectFiles(files), error => error.validationIssue?.code === "MISSING_ANDROID_VIEW_ID");
});


test("normalizes the conventional test main_container reference to Android's guaranteed content root", () => {
  const files = validFiles();
  files.push({
    path: "app/src/test/java/com/astralore/generated/MainActivityTest.kt",
    content: "package com.astralore.generated\nimport org.junit.Test\nclass MainActivityTest { fun checksRoot() = R.id.main_container }"
  });
  const normalized = normalizeAndroidTestResourceReferences(files);
  assert.match(normalized.at(-1).content, /android\.R\.id\.content/);
  assert.doesNotMatch(normalized.at(-1).content, /R\.id\.main_container/);
  assert.equal(normalized[4].content, files[4].content);
});

test("normalizes missing navigation IDs to the uniquely labeled supplied menu item", () => {
  const files = validFiles();
  files[4].content += "\nfun openDashboard() = R.id.nav_dashboard";
  files.push(
    { path: "app/src/main/res/menu/bottom_nav_menu.xml", content: '<menu xmlns:android="http://schemas.android.com/apk/res/android"><item android:id="@+id/nav_home" android:title="@string/dashboard" /></menu>' },
    { path: "app/src/main/res/values/navigation_strings.xml", content: '<resources><string name="dashboard">Dashboard</string></resources>' }
  );
  const normalized = normalizeAndroidNavigationIdReferences(files);
  assert.match(normalized[4].content, /R\.id\.nav_home/);
  assert.doesNotMatch(normalized[4].content, /R\.id\.nav_dashboard/);
  assert.equal(validateAndroidProjectFiles(normalized).fileCount, 9);
});

test("does not guess a navigation ID when the XML label is ambiguous", () => {
  const files = validFiles();
  files[4].content += "\nfun openDashboard() = R.id.nav_dashboard";
  files.push(
    { path: "app/src/main/res/menu/first.xml", content: '<menu><item android:id="@+id/nav_home" android:title="Dashboard" /></menu>' },
    { path: "app/src/main/res/menu/second.xml", content: '<menu><item android:id="@+id/nav_overview" android:title="Dashboard" /></menu>' }
  );
  const normalized = normalizeAndroidNavigationIdReferences(files);
  assert.match(normalized[4].content, /R\.id\.nav_dashboard/);
});


test("formats declared Android view IDs from already generated XML resources", () => {
  const inventory = formatAndroidViewIdInventory([
    { path: "app/src/main/res/layout/fragment_dashboard.xml", content: '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"><TextView android:id="@+id/tv_total_workouts" /></LinearLayout>' },
    { path: "app/src/main/res/menu/bottom_nav_menu.xml", content: '<menu><item android:id="@+id/nav_dashboard" /></menu>' },
    { path: "app/src/main/java/com/astra/fitness/MainActivity.kt", content: "R.id.ignored" }
  ]);
  assert.match(inventory, /R\.id\.tv_total_workouts/);
  assert.match(inventory, /R\.id\.nav_dashboard/);
  assert.doesNotMatch(inventory, /ignored/);
});


test("repairs a missing default launcher mipmap reference with a local vector drawable", () => {
  const files = validFiles();
  files[3].content = files[3].content.replace("<application ", '<application android:icon="@mipmap/ic_launcher" ');
  const normalized = normalizeAndroidLauncherIconReferences(files);
  const manifest = normalized.find(file => file.path === "app/src/main/AndroidManifest.xml");
  const icon = normalized.find(file => file.path === "app/src/main/res/drawable/ic_launcher.xml");
  assert.match(manifest.content, /@drawable\\/ic_launcher/);
  assert.ok(icon);
  assert.match(icon.content, /<vector/);
  assert.equal(validateAndroidProjectFiles(normalized).fileCount, 8);
});
