import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHuggingFaceModelCard, searchArxivPapers, searchHuggingFaceDatasets, searchHuggingFaceModels } from "./research-catalog-tools.mjs";

test("arXiv search uses fixed HTTPS API and projects bounded paper metadata", async () => {
  let requested;
  const xml = `<?xml version="1.0"?><feed>
    <entry><id>https://arxiv.org/abs/2601.01234v1</id><title>Reliable &amp; Safe AI</title><summary>A &lt;bounded&gt; abstract.</summary><published>2026-01-02T00:00:00Z</published><author><name>Alex Researcher</name></author></entry>
  </feed>`;
  const result = await searchArxivPapers({ query: "safe AI", fetchImpl: async (url, init) => {
    requested = { url: new URL(String(url)), init };
    return new Response(xml, { status: 200 });
  }});
  assert.equal(requested.url.origin, "https://export.arxiv.org");
  assert.equal(requested.url.pathname, "/api/query");
  assert.equal(requested.url.searchParams.get("search_query"), "all:safe AI");
  assert.equal(requested.init.method, "GET");
  assert.equal(result.status, "available");
  assert.equal(result.papers[0].title, "Reliable & Safe AI");
  assert.equal(result.papers[0].summary, "A <bounded> abstract.");
  assert.equal(result.papers[0].url, "https://arxiv.org/abs/2601.01234v1");
  assert.deepEqual(result.papers[0].authors, ["Alex Researcher"]);
});

test("Hugging Face model and dataset searches use fixed hosts and project safe metadata", async () => {
  for (const [search, kind] of [[searchHuggingFaceModels, "models"], [searchHuggingFaceDatasets, "datasets"]]) {
    let requested;
    const result = await search({ query: "vision", maxResults: 1, fetchImpl: async (url, init) => {
      requested = { url: new URL(String(url)), init };
      return new Response(JSON.stringify([{ id: "open-lab/vision-model", downloads: 12, likes: 3, pipeline_tag: "image-classification", tags: ["vision"], lastModified: "2026-12-01" }]), { status: 200 });
    }});
    assert.equal(requested.url.origin, "https://huggingface.co");
    assert.equal(requested.url.pathname, "/api/" + kind);
    assert.equal(requested.url.searchParams.get("limit"), "1");
    assert.equal(result.status, "available");
    assert.equal(result[kind].length, 1);
    assert.equal(result[kind][0].url, "https://huggingface.co/open-lab/vision-model");
  }
});

test("restricted research queries are blocked before network access", async () => {
  let calls = 0;
  for (const search of [searchArxivPapers, searchHuggingFaceModels, searchHuggingFaceDatasets]) {
    const result = await search({ query: "online gambling sites", fetchImpl: async () => { calls++; throw Error("no"); } });
    assert.equal(result.status, "blocked");
  }
  assert.equal(calls, 0);
});

test("provider failures and rate limits are reported without fabricated results", async () => {
  const unavailable = await searchArxivPapers({ query: "quantum computing", fetchImpl: async () => new Response("", { status: 503 }) });
  assert.equal(unavailable.status, "unavailable");
  const limited = await searchHuggingFaceModels({ query: "vision", fetchImpl: async () => new Response("", { status: 429 }) });
  assert.equal(limited.status, "rate_limited");
  assert.equal(limited.reason, "rate_limited");
});

test("Hugging Face retries one transient failure and then returns real results", async () => {
  let calls = 0;
  const result = await searchHuggingFaceModels({
    query: "protein folding",
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return new Response("", { status: 503 });
      return new Response(JSON.stringify([{ id: "lab/protein-folding-model" }]), { status: 200 });
    }
  });
  assert.equal(calls, 2);
  assert.equal(result.status, "available");
  assert.equal(result.models[0].id, "lab/protein-folding-model");
});

test("Hugging Face exposes safe failure categories instead of collapsing every error", async () => {
  const denied = await searchHuggingFaceModels({
    query: "protein folding",
    fetchImpl: async () => new Response("", { status: 403 })
  });
  assert.equal(denied.status, "unavailable");
  assert.equal(denied.reason, "access_denied");
  assert.equal(denied.httpStatus, 403);

  const network = await searchHuggingFaceModels({
    query: "protein folding",
    fetchImpl: async () => { throw new TypeError("network down"); }
  });
  assert.equal(network.status, "unavailable");
  assert.equal(network.reason, "network_error");
});


test("Hugging Face model search defaults to the Worker global fetch implementation", async () => {
  const originalFetch = globalThis.fetch;
  let requested;
  globalThis.fetch = async (url, init) => {
    requested = { url: new URL(String(url)), init };
    return new Response(JSON.stringify([{ id: "open-lab/protein-folding-model" }]), { status: 200 });
  };
  try {
    const result = await searchHuggingFaceModels({ query: "protein folding" });
    assert.equal(requested.url.origin, "https://huggingface.co");
    assert.equal(requested.url.pathname, "/api/models");
    assert.equal(result.status, "available");
    assert.equal(result.models[0].id, "open-lab/protein-folding-model");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Hugging Face protein-folding search ranks full 3D predictors above secondary-structure models", async () => {
  const requested = [];
  const result = await searchHuggingFaceModels({
    query: "protein folding",
    maxResults: 4,
    fetchImpl: async url => {
      const search = new URL(String(url)).searchParams.get("search");
      requested.push(search);
      if (search === "protein folding") {
        return new Response(JSON.stringify([
          { id: "NoooRa/esm2_t12_35M_secondary-structure", downloads: 5000, tags: ["protein", "secondary-structure"] }
        ]), { status: 200 });
      }
      if (search === "ESMFold") {
        return new Response(JSON.stringify([
          { id: "facebook/esmfold_v1", downloads: 1200, tags: ["protein", "structure-prediction"] }
        ]), { status: 200 });
      }
      if (search === "AlphaFold") {
        return new Response(JSON.stringify([
          { id: "deepmind/alphafold", downloads: 900, tags: ["protein", "3d-structure"] }
        ]), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    }
  });

  assert.deepEqual(requested, ["protein folding", "ESMFold", "AlphaFold", "RoseTTAFold", "OpenFold", "protein structure prediction"]);
  assert.deepEqual(result.searchQueries, requested);
  assert.equal(result.status, "available");
  assert.deepEqual(result.models.map(item => item.id), [
    "facebook/esmfold_v1", "deepmind/alphafold", "NoooRa/esm2_t12_35M_secondary-structure"
  ]);
  assert.equal(result.models[0].modelType, "full_3d_structure_prediction");
  assert.equal(result.models[2].modelType, "secondary_structure_prediction");
  assert.ok(result.models.every(item => item.url.startsWith("https://huggingface.co/")));
});

test("Hugging Face keeps a genuine empty result when all bounded aliases are empty", async () => {
  const requested = [];
  const result = await searchHuggingFaceModels({
    query: "protein folding",
    fetchImpl: async url => {
      requested.push(new URL(String(url)).searchParams.get("search"));
      return new Response("[]", { status: 200 });
    }
  });
  assert.equal(requested.length, 6);
  assert.deepEqual(result.models, []);
  assert.equal(result.status, "available");
});


test("Hugging Face model-card analysis returns architecture, inputs, license and cautious 3D evidence", async () => {
  let requested;
  const result = await analyzeHuggingFaceModelCard({
    modelId: "biohub/ESMFold2",
    fetchImpl: async (url, init) => {
      requested = { url: new URL(String(url)), init };
      return new Response(JSON.stringify({
        id: "biohub/ESMFold2",
        downloads: 37031,
        likes: 12,
        lastModified: "2026-12-01",
        pipeline_tag: "protein-folding",
        library_name: "transformers",
        config: { model_type: "esm", architectures: ["EsmForProteinFolding"] },
        tags: ["protein-structure-prediction", "esmfold2", "safetensors"],
        cardData: { license: "apache-2.0", summary: "Protein folding model based on ESMFold." },
        gated: false
      }), { status: 200 });
    }
  });
  assert.equal(requested.url.origin, "https://huggingface.co");
  assert.equal(requested.url.pathname, "/api/models/biohub/ESMFold2");
  assert.equal(requested.init.method, "GET");
  assert.equal(result.status, "available");
  assert.deepEqual(result.analysis.architecture, ["EsmForProteinFolding"]);
  assert.equal(result.analysis.license, "apache-2.0");
  assert.equal(result.analysis.structurePredictionAssessment.verdict, "full_3d_prediction_indicated");
  assert.equal(result.analysis.structurePredictionAssessment.confidence, "medium");
  assert.ok(result.analysis.supportedInputs.some(value => value.includes("amino-acid sequence")));
  assert.ok(result.analysis.expectedOutputs[0].includes("not verified"));
});

test("Hugging Face model-card analysis does not mislabel secondary structure as full 3D", async () => {
  const result = await analyzeHuggingFaceModelCard({
    modelId: "NoooRa/esm2-secondary",
    fetchImpl: async () => new Response(JSON.stringify({
      id: "NoooRa/esm2-secondary",
      tags: ["protein", "secondary-structure"],
      cardData: { license: "mit", summary: "Predicts secondary structure labels." }
    }), { status: 200 })
  });
  assert.equal(result.analysis.structurePredictionAssessment.verdict, "secondary_structure_only_or_primary");
  assert.equal(result.analysis.expectedOutputs[0].includes("full 3D coordinates are not established"), true);
});

test("Hugging Face model-card analysis rejects malformed model IDs before network access", async () => {
  let calls = 0;
  await assert.rejects(
    analyzeHuggingFaceModelCard({ modelId: "https://evil.example/model", fetchImpl: async () => { calls++; } }),
    /valid Hugging Face model ID/
  );
  assert.equal(calls, 0);
});

test("Hugging Face model-card analysis reports missing license and unknown structure evidence", async () => {
  const result = await analyzeHuggingFaceModelCard({
    modelId: "sample/unknown-model",
    fetchImpl: async () => new Response(JSON.stringify({ id: "sample/unknown-model", tags: ["text-generation"] }), { status: 200 })
  });
  assert.equal(result.analysis.license, "Not declared in returned model-card metadata.");
  assert.equal(result.analysis.structurePredictionAssessment.verdict, "not_verified");
});
