import test from "node:test";
import assert from "node:assert/strict";
import { parseExplicitGitHubFileRead } from "./github-request-parser.mjs";

test("parses a path-first GitHub file read with repository and slash-containing branch", () => {
  assert.deepEqual(parseExplicitGitHubFileRead(
    "Read `backend/intent-router.mjs` from `ovuvip999999-art/ASTRALORE-Website` on branch `preview/astra-neural-core-integration-2026-12-20`."
  ), {
    repositoryFullName: "ovuvip999999-art/ASTRALORE-Website",
    path: "backend/intent-router.mjs",
    ref: "preview/astra-neural-core-integration-2026-12-20"
  });
});

test("parses an unquoted file path and repository without requiring a branch", () => {
  assert.deepEqual(parseExplicitGitHubFileRead(
    "Read backend/worker.js from ovuvip999999-art/ASTRALORE-Website"
  ), {
    repositoryFullName: "ovuvip999999-art/ASTRALORE-Website",
    path: "backend/worker.js"
  });
});


test("parses a file read when the repository is introduced as the same repository", () => {
  assert.deepEqual(parseExplicitGitHubFileRead(
    "Read backend/intent-router.test.mjs from the same repository `ovuvip999999-art/ASTRALORE-Website` on branch `preview/astra-neural-core-integration-2026-12-20`."
  ), {
    repositoryFullName: "ovuvip999999-art/ASTRALORE-Website",
    path: "backend/intent-router.test.mjs",
    ref: "preview/astra-neural-core-integration-2026-12-20"
  });
});

test("rejects requests without an explicit repository or with unsafe paths", () => {
  assert.equal(parseExplicitGitHubFileRead("Read backend/worker.js"), null);
  assert.equal(parseExplicitGitHubFileRead("Read ../secrets.txt from owner/repo"), null);
  assert.equal(parseExplicitGitHubFileRead("Explain backend/worker.js from owner/repo"), null);
});

test("rejects invalid explicit branch refs instead of silently dropping them", () => {
  assert.equal(parseExplicitGitHubFileRead(
    "Read backend/worker.js from owner/repo on branch feature//bad"
  ), null);
});


test("extracts repository and branch from multi-file inspection requests without mistaking file paths for repositories", async () => {
  const { parseExplicitGitHubRepositoryContext } = await import("./github-request-parser.mjs");
  assert.deepEqual(parseExplicitGitHubRepositoryContext(
    "Inspect backend/intent-router.mjs and backend/intent-router.test.mjs in ovuvip999999-art/ASTRALORE-Website, branch preview/astra-neural-core-integration-2026-12-20. Explain the routing."
  ), {
    repositoryFullName: "ovuvip999999-art/ASTRALORE-Website",
    ref: "preview/astra-neural-core-integration-2026-12-20"
  });
});


test("extracts a repository introduced by the phrase same repository", async () => {
  const { parseExplicitGitHubRepositoryContext } = await import("./github-request-parser.mjs");
  assert.deepEqual(parseExplicitGitHubRepositoryContext(
    "Read backend/intent-router.test.mjs from the same repository `ovuvip999999-art/ASTRALORE-Website` on branch `preview/astra-neural-core-integration-2026-12-20`."
  ), {
    repositoryFullName: "ovuvip999999-art/ASTRALORE-Website",
    ref: "preview/astra-neural-core-integration-2026-12-20"
  });
});

test("does not treat a source path as a repository context", async () => {
  const { parseExplicitGitHubRepositoryContext } = await import("./github-request-parser.mjs");
  assert.equal(parseExplicitGitHubRepositoryContext("Inspect backend/intent-router.mjs and backend/intent-router.test.mjs"), null);
});

test("parses a bounded multi-file GitHub read batch without dropping requested paths", async () => {
  const { parseExplicitGitHubFileReads } = await import("./github-request-parser.mjs");
  assert.deepEqual(parseExplicitGitHubFileReads(
    "Inspect backend/intent-router.mjs and backend/intent-router.test.mjs in ovuvip999999-art/ASTRALORE-Website, branch preview/astra-neural-core-integration-2026-12-20."
  ), {
    repositoryFullName: "ovuvip999999-art/ASTRALORE-Website",
    ref: "preview/astra-neural-core-integration-2026-12-20",
    files: [
      { repositoryFullName: "ovuvip999999-art/ASTRALORE-Website", path: "backend/intent-router.mjs", ref: "preview/astra-neural-core-integration-2026-12-20" },
      { repositoryFullName: "ovuvip999999-art/ASTRALORE-Website", path: "backend/intent-router.test.mjs", ref: "preview/astra-neural-core-integration-2026-12-20" }
    ]
  });
});

test("does not create a multi-file batch from a single-file request", async () => {
  const { parseExplicitGitHubFileReads } = await import("./github-request-parser.mjs");
  assert.equal(parseExplicitGitHubFileReads(
    "Read backend/intent-router.mjs from ovuvip999999-art/ASTRALORE-Website on branch preview/astra-neural-core-integration-2026-12-20."
  ), null);
});

