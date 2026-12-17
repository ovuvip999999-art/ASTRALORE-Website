import test from "node:test";
import assert from "node:assert/strict";
import { searchGitlabProjects, searchNpmPackages } from "./public-developer-tools.mjs";

const response = (data, status = 200) => new Response(JSON.stringify(data), { status });

test("npm search uses the fixed public registry and projects safe package metadata", async () => {
  let requested;
  const result = await searchNpmPackages({ query: "date formatting", maxResults: 2, fetchImpl: async (url, init) => {
    requested = { url: new URL(String(url)), init };
    return response({ total: 7, objects: [
      { package: { name: "date-kit", version: "1.2.0", description: "Dates", links: { npm: "https://www.npmjs.com/package/date-kit" }, date: "2026-12-01" } },
      { package: { name: "time-utils", version: "2.0.0", description: "Time helpers", links: {}, keywords: ["time"] } }
    ] });
  }});
  assert.equal(requested.url.origin, "https://registry.npmjs.org");
  assert.equal(requested.url.pathname, "/-/v1/search");
  assert.equal(requested.url.searchParams.get("text"), "date formatting");
  assert.equal(requested.init.method, "GET");
  assert.equal(result.status, "available");
  assert.equal(result.packages.length, 2);
  assert.equal(result.packages[1].url, "https://www.npmjs.com/package/time-utils");
});

test("GitLab search only projects public results and fixed-host URLs", async () => {
  const result = await searchGitlabProjects({ query: "astro education", fetchImpl: async url => {
    assert.equal(new URL(String(url)).origin, "https://gitlab.com");
    return response([
      { name: "astro", path_with_namespace: "science/astro", description: "Astronomy", web_url: "https://gitlab.com/science/astro", star_count: 4, visibility: "public" },
      { name: "secret", path_with_namespace: "private/secret", web_url: "https://gitlab.com/private/secret", visibility: "private" },
      { name: "bad", path_with_namespace: "x/bad", web_url: "https://evil.example/x/bad", visibility: "public" }
    ]);
  }});
  assert.equal(result.status, "available");
  assert.deepEqual(result.projects.map(x => x.pathWithNamespace), ["science/astro"]);
});

test("restricted package/project searches are blocked before network access", async () => {
  let calls = 0;
  for (const search of [searchNpmPackages, searchGitlabProjects]) {
    const result = await search({ query: "online gambling sites", fetchImpl: async () => { calls++; throw Error("no"); } });
    assert.equal(result.status, "blocked");
  }
  assert.equal(calls, 0);
});
