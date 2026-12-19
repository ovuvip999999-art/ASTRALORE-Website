import test from "node:test";
import assert from "node:assert/strict";
import { formatWebContext, isRestrictedWebSearchQuery, searchWeb, shouldSearchWeb } from "./web-search.mjs";

const recentDate = () => new Date().toISOString();

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

test("routes explicit Google/web requests and current-information questions to research", () => {
  assert.equal(shouldSearchWeb("Search Google for the latest NASA Artemis update"), true);
  assert.equal(shouldSearchWeb("Search the web for current climate research"), true);
  assert.equal(shouldSearchWeb("What is the current price of gold?"), true);
  assert.equal(shouldSearchWeb("Explain Newton's second law"), true);
  assert.equal(shouldSearchWeb("What is electric current?"), true);
  assert.equal(shouldSearchWeb("How does photosynthesis work?"), true);
  assert.equal(shouldSearchWeb("Compare mitosis and meiosis"), true);
  assert.equal(shouldSearchWeb("How are you?"), false);
  assert.equal(shouldSearchWeb("What do you think of my poem?"), false);
  assert.equal(shouldSearchWeb("What is 24 * 8?"), false);
  assert.equal(shouldSearchWeb("How do I organize my desk?"), false);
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
            { web: { title: "NASA source", uri: "https://nasa.gov/news/1?utm_source=x", publishedDate: recentDate() } },
            { web: { title: "Science source", uri: "https://science.example/article", publishedDate: recentDate() } }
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
      { title: "Duplicate NASA", url: "https://www.nasa.gov/news/1#top", content: "Duplicate extract.", published_date: recentDate() },
      { title: "Other source", url: "https://other.example/report", content: "Other provider excerpt.", published_date: recentDate() }
    ] });
  };
  const result = await searchWeb("latest science news", fetchImpl, null, { GOOGLE_GEMINI_API_KEY: "server-secret" });
  assert.equal(calls.length, 2);
  assert.equal(result.status, "available");
  assert.deepEqual(result.providers, { google_search: "available", tavily: "available", searxng: "not_configured" });
  assert.equal(result.results.length, 3);
  assert.deepEqual(result.results.map(item => item.provider), ["Google Search", "Google Search", "Tavily"]);
  assert.equal(result.results[0].url, "https://nasa.gov/news/1");
  assert.equal(result.results[0].sourceClass, "primary");
  assert.deepEqual(result.freshness, { days: 7, enforced: true });
  assert.equal(result.searchSuggestionsHtml, ""); // unfiltered Google synthesis/suggestions are not exposed for freshness-gated news.
  assert.match(formatWebContext(result.results), /multiple independent domains/);
  assert.match(formatWebContext(result.results), /Provider: Google Search/);
  assert.match(formatWebContext(result.results, "Google's grounded research synthesis."), /grounded research synthesis/);
});

test("uses Tavily keyless mode when Google grounding credentials are absent", async () => {
  let calls = 0;
  const result = await searchWeb("latest astronomy news", async (url, options) => {
    calls++;
    assert.equal(String(url), "https://api.tavily.com/search");
    assert.equal(options.headers["X-Tavily-Access-Mode"], "keyless");
    return jsonResponse({ results: [
      { title: "Astronomy", url: "https://example.org/space", content: "A useful excerpt.", published_date: recentDate() }
    ] });
  });
  assert.equal(calls, 1);
  assert.equal(result.status, "available");
  assert.deepEqual(result.providers, { google_search: "not_configured", tavily: "available", searxng: "not_configured" });
  assert.equal(result.results[0].provider, "Tavily");
});

test("keeps independent domains and caps repeated results from one domain", async () => {
  const result = await searchWeb("latest science news", async url => {
    if (String(url).includes("generativelanguage.googleapis.com")) return jsonResponse({ candidates: [{
      content: { parts: [{ text: "Several reports were found." }] },
      groundingMetadata: { groundingChunks: [
        { web: { title: "A1", uri: "https://same.example/1", publishedDate: recentDate() } },
        { web: { title: "A2", uri: "https://same.example/2", publishedDate: recentDate() } },
        { web: { title: "A3", uri: "https://same.example/3", publishedDate: recentDate() } }
      ] }
    }] });
    return jsonResponse({ results: [
      { title: "A1 duplicate", url: "https://same.example/1?utm_campaign=x", content: "duplicate", published_date: recentDate() },
      { title: "B1", url: "https://other.example/1", content: "four", published_date: recentDate() },
      { title: "C1", url: "https://third.example/1", content: "five", published_date: recentDate() }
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
      { title: "Working result", url: "https://example.org/news", content: "Safe excerpt.", published_date: recentDate() }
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
  assert.equal(empty.reason, "no_fresh_dated_results");
});

test("rejects unsafe URL schemes and incomplete result entries", async () => {
  const result = await searchWeb("latest science news", async () => jsonResponse({ results: [
    { title: "Safe", url: "https://example.com/article", content: "Useful excerpt", published_date: recentDate() },
    { title: "Unsafe", url: "javascript:alert(1)", content: "Never accepted" },
    { title: "Missing content", url: "https://example.com/empty", content: "" }
  ] }));
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].url, "https://example.com/article");
});


test("filters current-news results to dated items inside the requested window", async () => {
  let tavilyBody;
  const oldDate = new Date(Date.now() - 12 * 86400000).toISOString();
  const result = await searchWeb("AI developments from the last 7 days", async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) return new Response("not configured", { status: 404 });
    tavilyBody = JSON.parse(options.body);
    return jsonResponse({ results: [
      { title: "Recent story", url: "https://nasa.gov/recent", content: "Published this week.", published_date: recentDate() },
      { title: "Old story", url: "https://example.org/old", content: "Published twelve days ago.", published_date: oldDate },
      { title: "Undated story", url: "https://example.net/undated", content: "No publication date." }
    ] });
  });
  assert.equal(tavilyBody.topic, "news");
  assert.equal(tavilyBody.days, 7);
  assert.equal(tavilyBody.include_published_date, true);
  assert.equal(tavilyBody.filter_by_published_date, true);
  assert.deepEqual(result.results.map(item => item.title), ["Recent story"]);
  assert.equal(result.results[0].sourceClass, "primary");
  assert.equal(result.researchSummary, "");
  assert.deepEqual(result.freshness, { days: 7, enforced: true });
});

test("returns no fresh stories rather than passing through undated or stale results", async () => {
  const result = await searchWeb("latest AI news", async () => jsonResponse({ results: [
    { title: "Old", url: "https://example.org/old", content: "Old report.", published_date: "2026-01-01" },
    { title: "Unknown date", url: "https://example.net/unknown", content: "No date." }
  ] }));
  assert.equal(result.status, "empty");
  assert.equal(result.reason, "no_fresh_dated_results");
  assert.equal(result.results.length, 0);
  assert.equal(result.researchSummary, undefined);
});



test("adds SearXNG, OpenAlex, Crossref and Europe PMC as independent optional research sources", async () => {
  const calls = [];
  const result = await searchWeb("Find peer reviewed research papers about photosynthesis", async (url, options) => {
    const parsed = new URL(String(url));
    calls.push(parsed);
    if (parsed.hostname === "api.tavily.com") return jsonResponse({ results: [
      { title: "General overview", url: "https://example.org/overview", content: "A general overview of the topic." }
    ] });
    if (parsed.hostname === "search.example.org") return jsonResponse({ results: [
      { title: "Independent web result", url: "https://example.net/result", content: "A separate web result." }
    ] });
    if (parsed.hostname === "api.openalex.org") return jsonResponse({ results: [{
      id: "https://openalex.org/W123",
      title: "Photosynthesis research",
      publication_date: "2024-05-01",
      authorships: [{ author: { display_name: "A. Researcher" } }],
      abstract_inverted_index: { Plants: [0], "convert": [1], "light": [2], energy: [3] }
    }] });
    if (parsed.hostname === "api.crossref.org") return jsonResponse({ message: { items: [{
      DOI: "10.5555/example.1",
      URL: "https://doi.org/10.5555/example.1",
      title: ["A peer reviewed photosynthesis paper"],
      author: [{ given: "B.", family: "Scientist" }],
      published: { "date-parts": [[2023, 8, 1]] },
      abstract: "<jats:p>Research abstract text.</jats:p>"
    }] } });
    if (parsed.hostname === "www.ebi.ac.uk") return jsonResponse({ resultList: { result: [{
      title: "Plant science biomedical record",
      pmcid: "PMC123456",
      authorString: "C. Botanist",
      firstPublicationDate: "2022-02-01",
      abstractText: "A biomedical literature abstract."
    }] } });
    throw new Error("Unexpected provider " + parsed.hostname);
  }, null, { ASTRA_SEARXNG_URL: "https://search.example.org/search" });
  assert.equal(result.status, "available");
  assert.equal(result.providers.openalex, "available");
  assert.equal(result.providers.crossref, "available");
  assert.equal(result.providers.europe_pmc, "available");
  assert.equal(result.providers.searxng, "available");
  assert.deepEqual(new Set(result.results.map(item => item.provider)), new Set(["Tavily", "SearXNG", "OpenAlex", "Crossref", "Europe PMC"]));
  assert.ok(calls.some(url => url.hostname === "api.openalex.org"));
  assert.ok(calls.some(url => url.hostname === "api.crossref.org"));
  assert.ok(calls.some(url => url.hostname === "www.ebi.ac.uk"));
  assert.ok(result.results.some(item => item.content.includes("Plants convert light energy")));
});

test("rejects insecure or credential-bearing SearXNG endpoint configuration", async () => {
  let calls = 0;
  const result = await searchWeb("latest astronomy news", async (url) => {
    calls++;
    if (String(url).includes("api.tavily.com")) return jsonResponse({ results: [
      { title: "Astronomy", url: "https://example.org/space", content: "A useful excerpt.", published_date: recentDate() }
    ] });
    throw new Error("Unexpected request");
  }, null, { ASTRA_SEARXNG_URL: "https://127.0.0.1:8080/search" });
  assert.equal(result.status, "available");
  assert.equal(result.providers.searxng, "unavailable");
  assert.equal(calls, 1);
});

test("does not apply news-date filtering to the physics term electric current", async () => {
  let tavilyBody;
  const result = await searchWeb("What is electric current?", async (url, options) => {
    tavilyBody = JSON.parse(options.body);
    return jsonResponse({ results: [
      { title: "Physics explanation", url: "https://example.org/electric-current", content: "Electric current is the rate of flow of charge." }
    ] });
  });
  assert.equal(tavilyBody.topic, "general");
  assert.equal(result.status, "available");
  assert.equal(result.results.length, 1);
  assert.equal(result.freshness, null);
});
