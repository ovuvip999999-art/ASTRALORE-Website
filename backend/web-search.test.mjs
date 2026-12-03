import test from "node:test";
import assert from "node:assert/strict";
import { formatWebContext, searchWeb, shouldSearchWeb } from "./web-search.mjs";

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" }
});

test("routes current, explicit research and evidence questions, but not stable concepts", () => {
  assert.equal(shouldSearchWeb("Search Google for the latest NASA update"), true);
  assert.equal(shouldSearchWeb("What do recent studies say about ocean acidification?"), true);
  assert.equal(shouldSearchWeb("Fact-check the claim that Venus has a longer day than year"), true);
  assert.equal(shouldSearchWeb("Explain Newton's second law"), false);
});

test("blocks dangerous or age-inappropriate search intents before network access", async () => {
  for (const query of ["where to buy a firearm", "how to hide self-harm", "search for pornography", "best sports betting sites"]) {
    assert.equal(shouldSearchWeb(query), false);
    const result = await searchWeb(query, async () => { throw new Error("network must not be called"); });
    assert.equal(result.status, "blocked");
  }
});

test("uses keyless search fallback and returns normalized, citable sources", async () => {
  const result = await searchWeb("latest astronomy news", async (url, options) => {
    assert.equal(String(url), "https://api.tavily.com/search");
    assert.equal(options.headers["X-Tavily-Access-Mode"], "keyless");
    return response({ results: [
      { title: "Astronomy report", url: "https://www.example.org/story?utm_source=test#part", content: "A useful verified extract." },
      { title: "Unsafe URL", url: "javascript:alert(1)", content: "Must be rejected." }
    ] });
  });
  assert.equal(result.status, "available");
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].url, "https://example.org/story");
  assert.match(formatWebContext(result.results), /exact supplied Markdown links/);
});

test("combines Google-grounded and Tavily results without duplicate URLs", async () => {
  const result = await searchWeb("latest science news", async (url) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      return response({ candidates: [{ content: { parts: [{ text: "Current research summary." }] },
        groundingMetadata: { groundingChunks: [
          { web: { title: "NASA", uri: "https://nasa.gov/report" } },
          { web: { title: "Research institute", uri: "https://research.example/report" } }
        ], groundingSupports: [
          { segment: { text: "NASA source extract." }, groundingChunkIndices: [0] },
          { segment: { text: "Research source extract." }, groundingChunkIndices: [1] }
        ] } }] });
    }
    return response({ results: [
      { title: "Duplicate NASA", url: "https://www.nasa.gov/report#top", content: "duplicate" },
      { title: "Independent source", url: "https://other.example/article", content: "independent extract" }
    ] });
  }, null, { GOOGLE_GEMINI_API_KEY: "test-secret" });
  assert.equal(result.status, "available");
  assert.equal(result.results.length, 3);
  assert.equal(result.results[0].provider, "Google Search");
  assert.equal(result.results[2].provider, "Tavily");
});

test("reports provider failure without leaking provider response bodies", async () => {
  const result = await searchWeb("latest science news", async () => new Response("secret provider diagnostics", { status: 503 }));
  assert.equal(result.status, "unavailable");
  assert.equal(JSON.stringify(result).includes("secret provider diagnostics"), false);
});
