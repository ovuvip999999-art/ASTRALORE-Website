import test from "node:test";
import assert from "node:assert/strict";
import { listUniversalProjectTargets, resolveUniversalProjectTarget } from "./universal-project-target.mjs";

test("lists supported targets and their build adapters", () => {
  const targets = listUniversalProjectTargets();
  assert.deepEqual(targets.map(item => item.id), ["web", "node", "android", "windows"]);
  assert.equal(targets.find(item => item.id === "android").workflow, "astra-android-build.yml");
});

test("detects Android requests and selects the APK build runner", () => {
  const result = resolveUniversalProjectTarget({ request: "Build me an Android fitness app and send the APK." });
  assert.equal(result.id, "android");
  assert.equal(result.artifact, "astra-android-apk");
  assert.equal(result.execution, "isolated-github-runner");
  assert.equal(result.selectedBy, "request");
});

test("detects Node, Windows and static web projects", () => {
  assert.equal(resolveUniversalProjectTarget({ request: "Create a Node.js API server" }).id, "node");
  assert.equal(resolveUniversalProjectTarget({ request: "Build a Node.js CLI application named TaskFlow" }).id, "node");
  assert.equal(resolveUniversalProjectTarget({ request: "Build a Node.js task manager application" }).id, "node");
  assert.equal(resolveUniversalProjectTarget({ request: "Build a Windows desktop application" }).id, "windows");
  assert.equal(resolveUniversalProjectTarget({ request: "Create a responsive website" }).id, "web");
});

test("returns an explicit clarification state for missing or ambiguous targets", () => {
  assert.equal(resolveUniversalProjectTarget({ request: "Build me a fitness tracker" }).status, "needs_target");
  assert.deepEqual(
    resolveUniversalProjectTarget({ request: "Create an Android app and a website" }).candidates,
    ["android", "web"]
  );
});

test("rejects unsupported and conflicting explicit targets", () => {
  assert.throws(() => resolveUniversalProjectTarget({ request: "Build an Android app", target: "ios" }));
  assert.throws(() => resolveUniversalProjectTarget({ request: "Build an Android app", target: "windows" }));
  assert.throws(() => resolveUniversalProjectTarget({ request: "" }));
});

test("recognizes explicit web-app requests without confusing them with native mobile apps", () => {
  const result = resolveUniversalProjectTarget({ request: "Create a responsive web app calculator." });
  assert.equal(result.id, "web");
  assert.equal(result.execution, "static-validation-only");
  assert.equal(resolveUniversalProjectTarget({ request: "Build a native Android calculator app." }).id, "android");
});
