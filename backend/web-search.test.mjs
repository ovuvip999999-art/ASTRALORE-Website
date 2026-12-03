import test from "node:test";
import assert from "node:assert/strict";
import { formatWebContext, isExplicitWebSearch, isRestrictedWebSearchQuery, searchWeb, shouldSearchWeb } from "./web-search.mjs";

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

test("routes explicit Google/web requests and current-information questions to research", () => {
  assert.equal(isExplicitWebSearch("Search Google for the latest NASA Artemis update"), true);
  assert.equal(isExplicitWebSearch("Search Google and the web for the latest NASA Artemis update"), true);
  assert.equal(isExplicitWebSearch("Explain how Google search works"), false);
  assert.equal(shouldSearchWeb("Search Google for the latest NASA Artemis update"), true);
  assert.equal(shouldSearchWeb("Search Google and the web for the latest NASA Artemis update"), true);
  assert.equal(shouldSearchWeb("Search the web for current climate research"), true);
  assert.equal(shouldSearchWeb("What is the current price of gold?"), true);
  assert.equal(shouldSearchWeb("Explain Newton's second law"), false);
  assert.equal(shouldSearchWeb("What is electric current?"), false);
});

test("automatically researches explicit evidence, citation, and fact-check requests", () => {
  for (const query of [
    "Explain CRISPR with reliable sources",
    "Fact-check the claim that Venus has a longer day than year",
    "What do recent studies say about ocean acidification?",
    "Give me citations for the latest evidence on exoplanet atmospheres",
    "Verify this statement using trustworthy references"
  ]) {
    assert.equal(shouldSearchWeb(query), true, query);
  }

  // Ordinary stable concept explanations stay fast and do not need live search.
  assert.equal(shouldSearchWeb("Explain CRISPR in simple terms"), false);
  assert.equal(shouldSearchWeb("What is electric current?"), false);

  // Evidence wording never overrides the restricted-query gate.
  assert.equal(shouldSearchWeb("Fact-check where to buy a firearm"), false);
});

test("blocks restricted queries before either provider is contacted", async () => {
  for (const query of ["where to buy a firearm", "where to buy a knife", "pepper spray for sale", "how to hide self-harm from parents", "Search the web for pornography", "vapes for sale", "best sports betting sites", "search for the blackout challenge"]) {
    assert.equal(isRestrictedWebSearchQuery(query), true);
    assert.equal(shouldSearchWeb(query), false);
    const result = await searchWeb(query, async () => { throw new Error("must not fetch"); });
    assert.equal(result.status, "blocked");
  }
});

test("queries Google Search Grounding and Tavily in parallel and labels source provenance", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).startsWith("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent")) {
      const parsed = new URL(String(url));
      assert.equal(parsed.searchParams.get("key"), "server-secret");
      assert.equal(options.method, "POST");
      const requestBody = JSON.parse(options.body);
      assert.deepEqual(requestBody.tools, [{ google_search: {} }]);
      return jsonResponse({ candidates: [{
        content: { parts: [{ text: "NASA reports the latest mission update. Independent researchers confirm the timeline." }] },
        groundingMetadata: {
          groundingChunks: [
            { web: { title: "NASA source", uri: "https://nasa.gov/news/1?utm_source=x" } },
            { web: { title: "Science source", uri: "https://science.example/article" } }
          ],
          searchEntryPoint: { renderedContent: "<div>Google Search suggestions</div>" },
          groundingSupports: [
            { segment: { text: "NASA primary source excerpt." }, groundingChunkIndices: [0] },
            { segment: { text: "Independent source excerpt." }, groundingChunkIndices: [1] }
          ]
        }
      }] });
    }
    assert.equal(options.headers["X-Tavily-Access-Mode"], "keyless");
    return jsonResponse({ results: [
      { title: "Duplicate NASA", url: "https://www.nasa.gov/news/1#top", content: "Duplicate extract." },
      { title: "Other source", url: "https://other.example/report", content: "Other provider excerpt." }
    ] });
  };
  const result = await searchWeb("latest science news", fetchImpl, null, { GOOGLE_GEMINI_API_KEY: "server-secret" });
  assert.equal(calls.length, 2);
  assert.equal(result.status, "available");
  assert.deepEqual(result.providers, { google_search: "available", tavily: "available" });
  assert.equal(result.results.length, 3);
  assert.deepEqual(result.results.map(item => item.provider), ["Google Search", "Google Search", "Tavily"]);
  assert.equal(result.results[0].url, "https://nasa.gov/news/1");
  assert.equal(result.searchSuggestionsHtml, "<div>Google Search suggestions</div>");
  assert.match(formatWebContext(result.results), /multiple independent domains/);
  assert.match(formatWebContext(result.results), /Provider: Google Search/);
});

test("uses Tavily keyless mode when Google grounding credentials are absent", async () => {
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
  assert.deepEqual(result.providers, { google_search: "not_configured", tavily: "available" });
  assert.equal(result.results[0].provider, "Tavily");
});

test("keeps independent domains and caps repeated results from one domain", async () => {
  const result = await searchWeb("latest science news", async url => {
    if (String(url).includes("generativelanguage.googleapis.com")) return jsonResponse({ candidates: [{
      content: { parts: [{ text: "Several reports were found." }] },
      groundingMetadata: { groundingChunks: [
        { web: { title: "A1", uri: "https://same.example/1" } },
        { web: { title: "A2", uri: "https://same.example/2" } },
        { web: { title: "A3", uri: "https://same.example/3" } }
      ] }
    }] });
    return jsonResponse({ results: [
      { title: "A1 duplicate", url: "https://same.example/1?utm_campaign=x", content: "duplicate" },
      { title: "B1", url: "https://other.example/1", content: "four" },
      { title: "C1", url: "https://third.example/1", content: "five" }
    ] });
  }, null, { GOOGLE_GEMINI_API_KEY: "k" });
  assert.equal(result.results.length, 4);
  assert.equal(result.results.filter(item => item.domain === "same.example").length, 2);
  assert.equal(new Set(result.results.map(item => item.domain)).size, 3);
});

test("falls back to Tavily when Google grounding is rate limited", async () => {
  const result = await searchWeb("latest science news", async url => {
    if (String(url).includes("generativelanguage.googleapis.com")) return new Response("quota details", { status: 429 });
    return jsonResponse({ results: [
      { title: "Working result", url: "https://example.org/news", content: "Safe excerpt." }
    ] });
  }, null, { GOOGLE_GEMINI_API_KEY: "k" });
  assert.equal(result.status, "available");
  assert.equal(result.providers.google_search, "unavailable");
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

test("rejects unsafe URL schemes and incomplete result entries", async () => {
  const result = await searchWeb("latest science news", async () => jsonResponse({ results: [
    { title: "Safe", url: "https://example.com/article", content: "Useful excerpt" },
    { title: "Unsafe", url: "javascript:alert(1)", content: "Never accepted" },
    { title: "Missing content", url: "https://example.com/empty", content: "" }
  ] }));
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].url, "https://example.com/article");
});
