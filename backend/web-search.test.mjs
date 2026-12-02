import test from "node:test";
import assert from "node:assert/strict";
import { formatWebContext, isRestrictedWebSearchQuery, searchWeb, shouldSearchWeb } from "./web-search.mjs";

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

test("routes explicit Google/web requests and current-information questions to research", () => {
  assert.equal(shouldSearchWeb("Search Google for the latest NASA Artemis update"), true);
  assert.equal(shouldSearchWeb("Search the web for current climate research"), true);
  assert.equal(shouldSearchWeb("What is the current price of gold?"), true);
  assert.equal(shouldSearchWeb("Explain Newton's second law"), false);
  assert.equal(shouldSearchWeb("What is electric current?"), false);
});

test("does not send clearly harmful acquisition or explicit-content queries to providers", async () => {
  for (const query of ["where to buy a firearm", "how to hide self-harm from parents", "Search the web for pornography", "vapes for sale"]) {
    assert.equal(isRestrictedWebSearchQuery(query), true);
    assert.equal(shouldSearchWeb(query), false);
    const result = await searchWeb(query, async () => { throw new Error("must not fetch"); });
    assert.equal(result.status, "blocked");
  }
});

test("queries Google CSE and Tavily in parallel and labels source provenance", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).startsWith("https://www.googleapis.com/customsearch/v1")) {
      const parsed = new URL(String(url));
      assert.equal(parsed.searchParams.get("q"), "latest science news");
      assert.equal(parsed.searchParams.get("cx"), "test-cx");
      assert.equal(parsed.searchParams.get("key"), "server-secret");
      return jsonResponse({ items: [
        { title: "NASA source", link: "https://nasa.gov/news/1?utm_source=x", snippet: "NASA primary source excerpt." },
        { title: "Science source", link: "https://science.example/article", snippet: "Independent source excerpt." }
      ] });
    }
    assert.equal(options.headers["X-Tavily-Access-Mode"], "keyless");
    return jsonResponse({ results: [
      { title: "Duplicate NASA", url: "https://www.nasa.gov/news/1#top", content: "Duplicate extract." },
      { title: "Other source", url: "https://other.example/report", content: "Other provider excerpt." }
    ] });
  };
  const result = await searchWeb("latest science news", fetchImpl, null, {
    GOOGLE_CSE_API_KEY: "server-secret", GOOGLE_CSE_CX: "test-cx"
  });
  assert.equal(calls.length, 2);
  assert.equal(result.status, "available");
  assert.deepEqual(result.providers, { google: "available", tavily: "available" });
  assert.equal(result.results.length, 3);
  assert.deepEqual(result.results.map(item => item.provider), ["Google", "Google", "Tavily"]);
  assert.equal(result.results[0].url, "https://nasa.gov/news/1");
  assert.match(formatWebContext(result.results), /multiple independent domains/);
  assert.match(formatWebContext(result.results), /Provider: Google/);
});

test("uses Tavily keyless mode when Google CSE credentials are absent", async () => {
  let calls = 0;
  const result = await searchWeb("latest astronomy news", async (url, options) => {
    calls++;
    assert.equal(String(url), "https://api.tavily.com/search");
    assert.equal(options.headers["X-Tavily-Access-Mode"], "keyless");
    return jsonResponse({ results: [
      { title: "Astronomy", url: "https://example.org/space", content: "A useful excerpt." }
    ] });
  });
  assert.equal(calls, 1);
  assert.equal(result.status, "available");
  assert.deepEqual(result.providers, { google: "not_configured", tavily: "available" });
  assert.equal(result.results[0].provider, "Tavily");
});

test("keeps independent domains and caps repeated results from one domain", async () => {
  const result = await searchWeb("latest science news", async url => {
    if (String(url).includes("googleapis")) return jsonResponse({ items: [
      { title: "A1", link: "https://same.example/1", snippet: "one" },
      { title: "A2", link: "https://same.example/2", snippet: "two" },
      { title: "A3", link: "https://same.example/3", snippet: "three" }
    ] });
    return jsonResponse({ results: [
      { title: "A1 duplicate", url: "https://same.example/1?utm_campaign=x", content: "duplicate" },
      { title: "B1", url: "https://other.example/1", content: "four" },
      { title: "C1", url: "https://third.example/1", content: "five" }
    ] });
  }, null, { GOOGLE_CSE_API_KEY: "k", GOOGLE_CSE_CX: "cx" });
  assert.equal(result.results.length, 4);
  assert.equal(result.results.filter(item => item.domain === "same.example").length, 2);
  assert.equal(new Set(result.results.map(item => item.domain)).size, 3);
});

test("falls back to available provider when the other provider is rate limited", async () => {
  const result = await searchWeb("latest science news", async url => {
    if (String(url).includes("googleapis")) return new Response("quota details", { status: 429 });
    return jsonResponse({ results: [
      { title: "Working result", url: "https://example.org/news", content: "Safe excerpt." }
    ] });
  }, null, { GOOGLE_CSE_API_KEY: "k", GOOGLE_CSE_CX: "cx" });
  assert.equal(result.status, "available");
  assert.equal(result.providers.google, "unavailable");
  assert.equal(result.providers.tavily, "available");
  assert.equal(result.results.length, 1);
  assert.equal(JSON.stringify(result).includes("quota details"), false);
});

test("reports provider failures and empty results separately without leaking error bodies", async () => {
  const unavailable = await searchWeb("latest science news", async () => new Response("private diagnostics", { status: 503 }));
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.reason, "provider_error");
  assert.equal(JSON.stringify(unavailable).includes("private diagnostics"), false);

  const empty = await searchWeb("latest science news", async () => jsonResponse({ results: [] }));
  assert.equal(empty.status, "empty");
  assert.equal(empty.reason, "no_valid_results");
});

test("rejects unsafe URL schemes and invalid or incomplete result entries", async () => {
  const result = await searchWeb("latest science news", async () => jsonResponse({ results: [
    { title: "Safe", url: "https://example.com/article", content: "Useful excerpt" },
    { title: "Unsafe", url: "javascript:alert(1)", content: "Never accepted" },
    { title: "Missing content", url: "https://example.com/empty", content: "" }
  ] }));
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].url, "https://example.com/article");
});
