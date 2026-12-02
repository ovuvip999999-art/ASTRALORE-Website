import test from "node:test";
import assert from "node:assert/strict";
import { getPublicGithubRepository, searchPublicGithubRepositories } from "./github-public.mjs";

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

test("searches only the fixed public GitHub repository endpoint and returns bounded metadata", async () => {
  let requested;
  const result = await searchPublicGithubRepositories({
    query: "astronomy education",
    maxResults: 3,
    fetchImpl: async (url, init) => {
      requested = { url: new URL(String(url)), init };
      return response({
        total_count: 20,
        items: [
          { name: "astro", full_name: "science/astro", description: "A public project", html_url: "https://evil.example", stargazers_count: 42, forks_count: 5, language: "Python", updated_at: "2026-12-01T00:00:00Z", license: { spdx_id: "MIT" }, private: false },
          { name: "learn", full_name: "education/learn", description: "Learning resources", stargazers_count: 3 },
          { name: "secret", full_name: "private/secret", private: true, description: "Must be omitted" }
        ]
      });
    }
  });
  assert.equal(requested.url.origin, "https://api.github.com");
  assert.equal(requested.url.pathname, "/search/repositories");
  assert.equal(requested.url.searchParams.get("q"), "astronomy education in:name,description");
  assert.equal(requested.url.searchParams.get("per_page"), "3");
  assert.equal(requested.init.method, "GET");
  assert.equal(requested.init.headers.Authorization, undefined);
  assert.equal(result.status, "available");
  assert.equal(result.totalCount, 20);
  assert.equal(result.repositories.length, 2);
  assert.equal(result.repositories[0].url, "https://github.com/science/astro");
  assert.equal(result.repositories[0].stars, 42);
  assert.equal(result.repositories[0].license, "MIT");
  assert.equal("html_url" in result.repositories[0], false);
  assert.equal("private" in result.repositories[0], false);
});

test("caps repository search results and rejects undersized queries before fetching", async () => {
  let calls = 0;
  await assert.rejects(() => searchPublicGithubRepositories({
    query: "ab",
    fetchImpl: async () => { calls++; throw new Error("must not fetch"); }
  }));
  assert.equal(calls, 0);
  await searchPublicGithubRepositories({
    query: "science",
    maxResults: 999,
    fetchImpl: async url => {
      assert.equal(new URL(String(url)).searchParams.get("per_page"), "6");
      return response({ items: [] });
    }
  });
});

test("blocks restricted query categories before any GitHub request", async () => {
  let calls = 0;
  const result = await searchPublicGithubRepositories({
    query: "online gambling sites",
    fetchImpl: async () => { calls++; throw new Error("must not fetch"); }
  });
  assert.equal(result.status, "blocked");
  assert.equal(calls, 0);
});

test("reports unauthenticated GitHub API rate limits without leaking provider bodies", async () => {
  const result = await searchPublicGithubRepositories({
    query: "space science",
    fetchImpl: async () => new Response("private provider diagnostics", { status: 403 })
  });
  assert.equal(result.status, "rate_limited");
  assert.equal(JSON.stringify(result).includes("private provider diagnostics"), false);
});

test("inspects a public repository through a fixed path and returns an allowlisted projection", async () => {
  let requested;
  const result = await getPublicGithubRepository({
    owner: "open-science",
    repo: "astro-tools",
    fetchImpl: async (url, init) => {
      requested = { url: String(url), init };
      return response({
        name: "astro-tools",
        full_name: "open-science/astro-tools",
        description: "Astronomy tools",
        stargazers_count: 10,
        forks_count: 2,
        language: "JavaScript",
        updated_at: "2026-12-01T00:00:00Z",
        license: { spdx_id: "Apache-2.0" },
        default_branch: "main",
        open_issues_count: 4,
        topics: ["astronomy", "education", "science"],
        visibility: "public",
        archived: false,
        permissions: { admin: true }
      });
    }
  });
  assert.equal(requested.url, "https://api.github.com/repos/open-science/astro-tools");
  assert.equal(requested.init.method, "GET");
  assert.equal(result.status, "available");
  assert.equal(result.repository.fullName, "open-science/astro-tools");
  assert.equal(result.repository.defaultBranch, "main");
  assert.deepEqual(result.repository.topics, ["astronomy", "education", "science"]);
  assert.equal("permissions" in result.repository, false);
  assert.equal("archived" in result.repository, false);
});

test("rejects path injection and never contacts GitHub for invalid owner/repository values", async () => {
  let calls = 0;
  for (const input of [
    { owner: "../evil", repo: "repo" },
    { owner: "owner", repo: "repo?per_page=100" },
    { owner: "owner", repo: ".." }
  ]) {
    await assert.rejects(() => getPublicGithubRepository({
      ...input,
      fetchImpl: async () => { calls++; throw new Error("must not fetch"); }
    }));
  }
  assert.equal(calls, 0);
});

test("reports missing and rate-limited repositories without exposing provider responses", async () => {
  const missing = await getPublicGithubRepository({
    owner: "owner",
    repo: "missing",
    fetchImpl: async () => new Response("secret error body", { status: 404 })
  });
  assert.equal(missing.status, "unavailable");
  assert.equal(JSON.stringify(missing).includes("secret error body"), false);
  const limited = await getPublicGithubRepository({
    owner: "owner",
    repo: "project",
    fetchImpl: async () => new Response("rate limit", { status: 429 })
  });
  assert.equal(limited.status, "rate_limited");
});

test("never returns private repositories even if a provider response unexpectedly contains one", async () => {
  const search = await searchPublicGithubRepositories({
    query: "astronomy",
    fetchImpl: async () => response({ items: [
      { name: "public", full_name: "open/public", private: false },
      { name: "private", full_name: "closed/private", private: true }
    ] })
  });
  assert.deepEqual(search.repositories.map(item => item.fullName), ["open/public"]);
  const details = await getPublicGithubRepository({
    owner: "closed",
    repo: "private",
    fetchImpl: async () => response({ name: "private", full_name: "closed/private", private: true, visibility: "private" })
  });
  assert.equal(details.status, "unavailable");
  assert.equal("repository" in details, false);
});
