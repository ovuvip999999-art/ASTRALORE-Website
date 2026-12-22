import test from "node:test";
import assert from "node:assert/strict";
import { classifyAstraIntent, getAstraIntentRoute, hasAstraAgentActionTarget } from "./intent-router.mjs";

test("ordinary school event planning does not target connected apps", () => {
  const request = "Create a detailed plan for organizing a science exhibition at a school. Include preparation, team responsibilities, budget planning, setup, event-day management, and post-event evaluation.";
  assert.equal(hasAstraAgentActionTarget(request), false);
  assert.equal(hasAstraAgentActionTarget("Schedule a calendar event for the science exhibition."), true);
  assert.equal(classifyAstraIntent(request).intent, "chat");
});

test("routes ordinary conversation directly without starting agents", () => {
  const result = classifyAstraIntent("Hey ASTRA, how are you?");
  assert.equal(result.intent, "chat");
  assert.equal(result.workflow, "direct");
  assert.deepEqual(result.agents, []);
  assert.equal(result.execution, "plan_only");
});

test("routes explicit Android APK creation to the full Android workflow", () => {
  const result = classifyAstraIntent("Build me a complete Android app and generate its APK");
  assert.equal(result.intent, "android_apk");
  assert.ok(result.agents.includes("android_build"));
  assert.ok(result.capabilities.includes("isolated_build_worker"));
});

test("does not force a normal research request through project creation", () => {
  const result = classifyAstraIntent("Research open source AI models and compare their licenses");
  assert.equal(result.intent, "research");
  assert.equal(result.workflow, "research");
  assert.equal(result.capabilities.includes("android_sdk"), false);
});

test("routes code debugging to coding and testing only", () => {
  const result = classifyAstraIntent("Debug this Python function and fix the error");
  assert.equal(result.intent, "code_help");
  assert.deepEqual(result.agents, ["coding", "testing"]);
});

test("routes explicit Node.js app build requests to the software workflow", () => {
  const result = classifyAstraIntent("Build a Node.js app for managing club events");
  assert.equal(result.intent, "software_project");
  assert.equal(result.workflow, "project");
});

test("routes explicit Node project build and test requests to the software workflow", () => {
  const build = classifyAstraIntent("Run the build for this Node project");
  const tests = classifyAstraIntent("Run tests for this Node project");
  assert.equal(build.intent, "software_project");
  assert.equal(build.workflow, "project");
  assert.equal(tests.intent, "software_project");
  assert.ok(build.capabilities.includes("build"));
  assert.ok(tests.capabilities.includes("test"));
});

test("routes website creation separately from Android APK creation", () => {
  const result = classifyAstraIntent("Create a full-stack website for my school club");
  assert.equal(result.intent, "software_project");
  assert.equal(result.capabilities.includes("android_sdk"), false);
});

test("connected account actions remain explicitly approval-gated", () => {
  const result = classifyAstraIntent("Create a GitHub issue in my repository");
  assert.equal(result.intent, "connected_app");
  assert.equal(result.approval, "explicit_per_action");
});

test("educational email and internet explanations stay in ordinary chat", () => {
  const result = classifyAstraIntent("Explain how an email is transmitted through the internet, including sender device, mail server, DNS, SMTP and IMAP.");
  assert.equal(result.intent, "chat");
  assert.equal(result.workflow, "direct");
});

test("how-to questions about connected apps do not trigger account actions", () => {
  assert.equal(classifyAstraIntent("How do I send an email using Gmail?").intent, "chat");
  assert.equal(classifyAstraIntent("Could you tell me how to send an email using Gmail?").intent, "chat");
  assert.equal(classifyAstraIntent("Can you explain how an email is transmitted?").intent, "chat");
  assert.equal(classifyAstraIntent("What is a GitHub pull request?").intent, "chat");
});

test("self-contained HTML creation uses the local artifact workflow", () => {
  const result = classifyAstraIntent("Create an HTML file containing a personal portfolio page");
  assert.equal(result.intent, "file_creation");
  assert.equal(result.workflow, "local_create");
  assert.deepEqual(result.capabilities, ["local_file_generation", "source_validation", "artifact_packaging"]);
  assert.equal(result.approval, "none");
});

test("self-contained documents and spreadsheets do not require connected apps", () => {
  assert.equal(classifyAstraIntent("Create a CSV file for monthly expenses").intent, "file_creation");
  assert.equal(classifyAstraIntent("Create a YAML file for application settings").intent, "file_creation");
  assert.equal(classifyAstraIntent("Write a Python file that renames my photo files").intent, "file_creation");
});

test("explicit external destinations keep their connected-app route", () => {
  assert.equal(classifyAstraIntent("Create a PDF in my Google Drive").intent, "connected_app");
  assert.equal(classifyAstraIntent("Create a GitHub issue in my repository").intent, "connected_app");
});

test("invalid and oversized requests fail closed", () => {
  assert.equal(classifyAstraIntent("").ok, false);
  assert.equal(classifyAstraIntent("x".repeat(8001)).ok, false);
  assert.equal(classifyAstraIntent(null).ok, false);
});

test("route catalog returns copies and rejects unknown routes", () => {
  const route = getAstraIntentRoute("android_apk");
  route.agents.push("untrusted");
  assert.equal(getAstraIntentRoute("android_apk").agents.includes("untrusted"), false);
  assert.equal(getAstraIntentRoute("made_up"), null);
});

test("image creation is routed only when the user explicitly asks to create an image", () => {
  assert.equal(classifyAstraIntent("Create an image of a red panda").intent, "image_creation");
  assert.equal(classifyAstraIntent("Explain how image compression works").intent, "chat");
});

test("routes repository coding-agent diagnosis to coding before generic research", () => {
  const result = classifyAstraIntent(
    "Investigate why github_read_file fails with AGENT_ACTION_FAILED; inspect the action adapter, runtime dispatch, and tests."
  );
  assert.equal(result.intent, "code_help");
  assert.equal(result.workflow, "coding");
  assert.deepEqual(result.agents, ["coding", "testing"]);
});

test("routes an explicitly named GitHub source-file read through the coding workflow", () => {
  const result = classifyAstraIntent("Read backend/intent-router.mjs from ovuvip999999-art/ASTRALORE-Website on branch preview/astra-neural-core-integration-2026-12-20");
  assert.equal(result.intent, "code_help");
  assert.equal(result.workflow, "coding");
  assert.deepEqual(result.agents, ["coding", "testing"]);
  assert.equal(result.approval, "before_external_write");
});

test("keeps ordinary GitHub file reads in the connected-app workflow", () => {
  const result = classifyAstraIntent("Read backend/worker.js from my GitHub repository");
  assert.equal(result.intent, "connected_app");
  assert.equal(result.workflow, "connected_app");
});

test("keeps repository-list requests in the connected-app workflow", () => {
  const result = classifyAstraIntent("Read my GitHub repositories");
  assert.equal(result.intent, "connected_app");
  assert.equal(result.workflow, "connected_app");
});

test("keeps ordinary GitHub issue creation approval-gated", () => {
  const result = classifyAstraIntent("Create a GitHub issue in my repository");
  assert.equal(result.intent, "connected_app");
  assert.equal(result.approval, "explicit_per_action");
});
