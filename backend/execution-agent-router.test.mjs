import test from "node:test";
import assert from "node:assert/strict";
import { routeAstraExecutionRequest } from "./execution-agent-router.mjs";

const files = [
  { path: "package.json", content: JSON.stringify({
    name: "sample-app", version: "1.0.0",
    scripts: { build: "tsc --noEmit", test: "node --test" }
  }) },
  { path: "src/index.ts", content: "export const answer: number = 42;" }
];

test("does not invoke execution for chat or ordinary local artifact creation", () => {
  assert.equal(routeAstraExecutionRequest({ message: "Hello ASTRA", files }).status, "not_required");
  assert.equal(routeAstraExecutionRequest({ message: "Create an HTML file for my portfolio", files }).status, "not_required");
  assert.equal(routeAstraExecutionRequest({ message: "Create a website for my club", files }).status, "not_required");
});

test("uses the original project request plus an explicit UI task approval", () => {
  const result = routeAstraExecutionRequest({
    message: "Create a Node.js project for managing club events",
    approvedTaskType: "build",
    files
  });
  assert.equal(result.status, "ready");
  assert.equal(result.intent, "software_project");
  assert.equal(result.taskType, "build");
});

test("routes an explicit Node project build to the isolated Node 22 lane", () => {
  const result = routeAstraExecutionRequest({ message: "Run the build for this Node project", files });
  assert.equal(result.status, "ready");
  assert.equal(result.taskType, "build");
  assert.equal(result.target, "node");
  assert.equal(result.toolchain, "node22");
});

test("routes an explicit test request independently from build", () => {
  const result = routeAstraExecutionRequest({ message: "Run tests for this Node project", files });
  assert.equal(result.status, "ready");
  assert.equal(result.taskType, "test");
});

test("does not silently combine build and test into unrelated queue jobs", () => {
  const result = routeAstraExecutionRequest({ message: "Build and test this Node project", files });
  assert.equal(result.status, "sequential_tasks_required");
});

test("rejects projects outside the first supported Node lane", () => {
  const result = routeAstraExecutionRequest({
    message: "Run the build for this Node project",
    files: [{ path: "index.html", content: "<h1>Hello</h1>" }]
  });
  assert.equal(result.status, "unsupported_project");
});

test("rejects projects requiring dependency installation", () => {
  const dependent = [
    { path: "package.json", content: JSON.stringify({
      name: "sample-app", version: "1.0.0",
      scripts: { build: "vite build" },
      devDependencies: { vite: "6.3.5" }
    }) },
    { path: "src/index.js", content: "console.log('hello');" }
  ];
  const result = routeAstraExecutionRequest({ message: "Run the build for this Node project", files: dependent });
  assert.equal(result.status, "unsupported_dependencies");
});

test("rejects build/test requests without a matching allowlisted script", () => {
  const result = routeAstraExecutionRequest({
    message: "Run tests for this Node project",
    files: [
      { path: "package.json", content: JSON.stringify({ name: "sample-app", version: "1.0.0", scripts: { build: "tsc --noEmit" } }) },
      { path: "src/index.js", content: "console.log('hello');" }
    ]
  });
  assert.equal(result.status, "unsupported_task");
});
