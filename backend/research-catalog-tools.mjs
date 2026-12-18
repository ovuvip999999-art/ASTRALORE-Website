const MAX_RESULTS = 5;
const BLOCKED_QUERY = /\b(?:weapon|firearm|gun|knife|knives|switchblade|sword|taser|pepper\s*spray|mace|brass\s*knuckles|explosive|bomb|poison|toxin|meth|cocaine|fentanyl|marijuana|cannabis|\bthc\b|vapes?|nicotine|cigarettes?|tobacco|alcohol|beer|wine|liquor|gambling|sports\s*betting|betting\s*sites?|online\s*casinos?|malware|ransomware|credential\s*theft|keylogger)\b/i;

function clean(value, max = 300) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}
function count(value) {
  return Number.isInteger(value) ? Math.min(Math.max(value, 1), MAX_RESULTS) : MAX_RESULTS;
}
function blocked(query) {
  return BLOCKED_QUERY.test(query) ? {
    status: "blocked", reason: "restricted_query",
    message: "ASTRA cannot search for this category of content."
  } : null;
}
async function getJson(url, fetchImpl, signal, provider) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "ASTRALORE-ASTRA" },
      signal
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    const error = new Error(provider + " network request failed.");
    error.code = "NETWORK_ERROR";
    const causeName = clean(cause?.name, 48) || "Error";
    const causeCode = clean(cause?.code, 48);
    const causeMessage = clean(cause?.message, 160).replace(/https?:\/\/\S+/gi, "[url]");
    error.diagnostic = {
      name: causeName,
      ...(causeCode ? { code: causeCode } : {}),
      ...(causeMessage ? { message: causeMessage } : {})
    };
    throw error;
  }
  if (response.status === 429) {
    const error = new Error(provider + " rate limit reached.");
    error.code = "RATE_LIMITED";
    error.httpStatus = response.status;
    throw error;
  }
  if (response.status === 403) {
    const error = new Error(provider + " denied the request.");
    error.code = "FORBIDDEN";
    error.httpStatus = response.status;
    throw error;
  }
  if ([408, 425, 500, 502, 503, 504].includes(response.status)) {
    const error = new Error(provider + " temporary server error.");
    error.code = "TEMPORARY";
    error.httpStatus = response.status;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(provider + " request failed.");
    error.code = "HTTP_ERROR";
    error.httpStatus = response.status;
    throw error;
  }
  try {
    return await response.json();
  } catch (cause) {
    if (signal?.aborted) throw cause;
    const error = new Error(provider + " returned an invalid response.");
    error.code = "INVALID_RESPONSE";
    throw error;
  }
}

async function getJsonWithRetry(url, fetchImpl, signal, provider) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await getJson(url, fetchImpl, signal, provider);
    } catch (error) {
      const retryable = error?.code === "NETWORK_ERROR" || error?.code === "TEMPORARY";
      if (attempt > 0 || !retryable || signal?.aborted) throw error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  throw new Error(provider + " request failed.");
}
function decodeXml(value) {
  return clean(value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))));
}
function xmlTag(source, tag) {
  const match = source.match(new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i"));
  return match ? decodeXml(match[1]) : "";
}

export async function searchArxivPapers({ query, maxResults = 5, fetchImpl = fetch, signal }) {
  const q = clean(query, 160);
  if (q.length < 2) throw new Error("Enter at least two characters to search arXiv papers.");
  const denied = blocked(q);
  if (denied) return denied;
  const url = new URL("https://export.arxiv.org/api/query");
  url.search = new URLSearchParams({
    search_query: "all:" + q,
    start: "0",
    max_results: String(count(maxResults)),
    sortBy: "relevance",
    sortOrder: "descending"
  }).toString();
  try {
    const response = await fetchImpl(url, {
      method: "GET", headers: { Accept: "application/atom+xml", "User-Agent": "ASTRALORE-ASTRA" }, signal
    });
    if (response.status === 429 || response.status === 403) {
      const error = new Error("arXiv rate limit reached."); error.code = "RATE_LIMITED"; throw error;
    }
    if (!response.ok) throw new Error("arXiv request failed.");
    const xml = await response.text();
    const papers = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].slice(0, count(maxResults)).map(([, entry]) => {
      const rawId = xmlTag(entry, "id");
      const id = rawId.match(/arxiv\.org\/abs\/([^?#]+)/i)?.[1] || "";
      const authors = [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)]
        .slice(0, 5).map(([, name]) => decodeXml(name));
      return {
        id: clean(id, 80),
        title: xmlTag(entry, "title"),
        summary: xmlTag(entry, "summary").slice(0, 900),
        authors,
        published: clean(xmlTag(entry, "published"), 40),
        url: id ? "https://arxiv.org/abs/" + encodeURIComponent(id) : null
      };
    }).filter(item => item.id && item.title && item.url);
    return { status: "available", query: q, papers };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      status: error?.code === "RATE_LIMITED" ? "rate_limited" : "unavailable",
      message: error?.code === "RATE_LIMITED" ? "arXiv's API rate limit was reached. Try again later." : "arXiv paper search is temporarily unavailable."
    };
  }
}

function huggingFaceFallbackQueries(query, kind) {
  if (kind !== "models") return [];
  if (/\b(?:protein\s+fold(?:ing|ed)|protein\s+structure(?:\s+prediction)?)\b/i.test(query)) {
    return ["ESMFold", "AlphaFold", "RoseTTAFold", "OpenFold", "protein structure prediction"];
  }
  return [];
}

function classifyProteinModel(item) {
  const id = clean(item.id || item.modelId, 180);
  const tags = Array.isArray(item.tags) ? item.tags.map(tag => clean(tag, 50)).join(" ") : "";
  const text = [id, item.pipeline_tag, item.cardData?.summary, item.description, tags].filter(Boolean).join(" ").toLowerCase();
  if (/secondary[-_ ]structure|secondary structure prediction|alpha[- ]helix|beta[- ]sheet/.test(text)) {
    return { modelType: "secondary_structure_prediction", modelTypeLabel: "Secondary-structure prediction", relevanceRank: 3 };
  }
  if (/\besmfold\b|\balphafold\b|\brosettafold\b|\bopenfold\b|protein[-_ ]folding|3d[-_ ]structure|protein[-_ ]structure[-_ ]prediction/.test(text)) {
    return { modelType: "full_3d_structure_prediction", modelTypeLabel: "Full 3D structure prediction", relevanceRank: 1 };
  }
  if (/\besm[-_ ]?2\b|protein language model|masked language model|protein embeddings/.test(text)) {
    return { modelType: "protein_language_model", modelTypeLabel: "Protein language model", relevanceRank: 2 };
  }
  if (/protein|structure prediction|folding/.test(text)) {
    return { modelType: "protein_structure_related", modelTypeLabel: "Protein-structure related", relevanceRank: 4 };
  }
  return { modelType: "other", modelTypeLabel: "Other model", relevanceRank: 5 };
}

function projectHuggingFaceItems(data, maxResults, kind) {
  return Array.isArray(data) ? data.slice(0, count(maxResults)).map(item => {
    const id = clean(item.id || item.modelId, 180);
    const projected = {
      id,
      author: clean(item.author, 100) || (id.includes("/") ? id.split("/")[0] : ""),
      pipelineTag: clean(item.pipeline_tag, 80) || null,
      description: clean(item.cardData?.summary || item.description, 360),
      downloads: Number.isSafeInteger(item.downloads) ? Math.max(0, item.downloads) : null,
      likes: Number.isSafeInteger(item.likes) ? Math.max(0, item.likes) : null,
      lastModified: clean(item.lastModified, 40) || null,
      tags: Array.isArray(item.tags) ? item.tags.slice(0, 8).map(tag => clean(tag, 50)).filter(Boolean) : [],
      url: id && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id)
        ? "https://huggingface.co/" + id.split("/").map(encodeURIComponent).join("/") : null
    };
    return kind === "models" ? { ...projected, ...classifyProteinModel({ ...item, id }) } : projected;
  }).filter(item => item.id && item.url) : [];
}

async function searchHuggingFace({ query, maxResults, fetchImpl = globalThis.fetch, signal, kind }) {
  const q = clean(query, 160);
  if (q.length < 2) throw new Error("Enter at least two characters to search Hugging Face.");
  const denied = blocked(q);
  if (denied) return denied;
  const limit = count(maxResults);
  const makeUrl = searchQuery => {
    const url = new URL("https://huggingface.co/api/" + kind);
    url.search = new URLSearchParams({
      search: searchQuery, limit: String(limit),
      sort: "downloads", direction: "-1"
    }).toString();
    return url;
  };
  try {
    const data = await getJsonWithRetry(makeUrl(q), fetchImpl, signal, "Hugging Face");
    let items = projectHuggingFaceItems(data, limit, kind);
    const searchQueries = [q];

    // Keep searching when the exact query only finds secondary-structure or
    // generic protein models. Aggregate genuine cards from a bounded set of
    // domain aliases so full 3D predictors are not hidden by weaker matches.
    const hasDirect3dPredictor = () => items.some(item => item.modelType === "full_3d_structure_prediction");
    if (!hasDirect3dPredictor()) {
      for (const fallbackQuery of huggingFaceFallbackQueries(q, kind)) {
        if (signal?.aborted) throw new Error("Hugging Face search was cancelled.");
        if (searchQueries.some(value => value.toLowerCase() === fallbackQuery.toLowerCase())) continue;
        searchQueries.push(fallbackQuery);
        try {
          const fallbackData = await getJsonWithRetry(makeUrl(fallbackQuery), fetchImpl, signal, "Hugging Face");
          items.push(...projectHuggingFaceItems(fallbackData, limit, kind));
        } catch (error) {
          if (signal?.aborted) throw error;
          // Keep prior successful results and continue through bounded aliases.
        }
        if (hasDirect3dPredictor() && items.length >= limit * 2) break;
      }
    }

    const unique = [];
    const seen = new Set();
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      unique.push(item);
    }
    if (kind === "models") {
      unique.sort((left, right) =>
        (left.relevanceRank ?? 5) - (right.relevanceRank ?? 5) ||
        (right.downloads ?? 0) - (left.downloads ?? 0)
      );
    }
    unique.splice(limit);
    return {
      status: "available",
      query: q,
      searchQueries,
      [kind]: unique
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    const code = error?.code || "UNKNOWN";
    const messages = {
      RATE_LIMITED: "Hugging Face's API rate limit was reached. Try again later.",
      FORBIDDEN: "Hugging Face denied this public API request.",
      TEMPORARY: "Hugging Face is temporarily returning a server error.",
      NETWORK_ERROR: "ASTRA could not connect to the Hugging Face API.",
      HTTP_ERROR: "Hugging Face returned an unsuccessful API response.",
      INVALID_RESPONSE: "Hugging Face returned data ASTRA could not read."
    };
    return {
      status: code === "RATE_LIMITED" ? "rate_limited" : "unavailable",
      reason: ({
        RATE_LIMITED: "rate_limited",
        FORBIDDEN: "access_denied",
        TEMPORARY: "provider_temporary",
        NETWORK_ERROR: "network_error",
        HTTP_ERROR: "http_error",
        INVALID_RESPONSE: "invalid_response"
      })[code] || "unknown_provider_error",
      ...(Number.isInteger(error?.httpStatus) ? { httpStatus: error.httpStatus } : {}),
      ...(error?.diagnostic && typeof error.diagnostic === "object" ? { diagnostic: error.diagnostic } : {}),
      message: messages[code] || "Hugging Face search failed for an unknown reason."
    };
  }
}

export function searchHuggingFaceModels(options) {
  return searchHuggingFace({ ...options, kind: "models" });
}
export function searchHuggingFaceDatasets(options) {
  return searchHuggingFace({ ...options, kind: "datasets" });
}


function modelCardEvidenceText(data) {
  const card = data?.cardData && typeof data.cardData === "object" ? data.cardData : {};
  const fields = [
    data?.id, data?.pipeline_tag, data?.library_name, data?.config?.model_type,
    ...(Array.isArray(data?.config?.architectures) ? data.config.architectures : []),
    ...(Array.isArray(data?.tags) ? data.tags : []),
    card?.summary, card?.license, card?.language, card?.base_model,
    ...(Array.isArray(card?.datasets) ? card.datasets : []),
    ...(Array.isArray(card?.tags) ? card.tags : [])
  ];
  return fields.filter(value => typeof value === "string").map(value => clean(value, 240)).join(" ").toLowerCase();
}

function inferModelCardCapabilities(data) {
  const card = data?.cardData && typeof data.cardData === "object" ? data.cardData : {};
  const evidence = modelCardEvidenceText(data);
  const classification = classifyProteinModel({
    id: data?.id, pipeline_tag: data?.pipeline_tag,
    cardData: { summary: card.summary }, tags: data?.tags
  });
  const architectures = Array.isArray(data?.config?.architectures)
    ? data.config.architectures.slice(0, 8).map(value => clean(value, 100)).filter(Boolean) : [];
  const license = clean(card.license || data?.license, 80) || null;
  const pipeline = clean(data?.pipeline_tag, 100) || null;
  const secondaryOnly = /secondary[-_ ]structure|secondary structure prediction|alpha[- ]helix|beta[- ]sheet/.test(evidence);
  const full3dEvidence = /esmfold|alphafold|rosettafold|openfold|3d[-_ ]structure|protein[-_ ]structure[-_ ]prediction/.test(evidence);
  const structurePredictionAssessment = secondaryOnly
    ? { verdict: "secondary_structure_only_or_primary", confidence: "medium", explanation: "Metadata explicitly references secondary-structure prediction; this does not establish full atomic 3D coordinates." }
    : full3dEvidence
      ? { verdict: "full_3d_prediction_indicated", confidence: "medium", explanation: "Identifiers or metadata indicate a 3D structure-prediction model family. Verify documented output format and inference examples before treating atomic-coordinate output as confirmed." }
      : { verdict: "not_verified", confidence: "low", explanation: "Available metadata does not establish full 3D structure prediction." };
  const supportedInputs = [];
  if (/sequence|protein|fold|esm|alphafold/.test(evidence)) supportedInputs.push("Protein amino-acid sequence is indicated by the model family or tags; exact input formatting is not verified.");
  if (pipeline) supportedInputs.push("Hugging Face pipeline: " + pipeline + ".");
  if (!supportedInputs.length) supportedInputs.push("Not specified in the available public metadata.");
  const expectedOutputs = structurePredictionAssessment.verdict === "full_3d_prediction_indicated"
    ? ["3D structure prediction is indicated; exact output representation (coordinates, PDB/mmCIF, or embeddings) is not verified."]
    : structurePredictionAssessment.verdict === "secondary_structure_only_or_primary"
      ? ["Secondary-structure labels or probabilities are indicated; full 3D coordinates are not established."]
      : ["Not established by the available public metadata."];
  const inferenceRequirements = [];
  if (clean(data?.library_name, 80)) inferenceRequirements.push("Library: " + clean(data.library_name, 80) + ".");
  if (clean(data?.config?.model_type, 100)) inferenceRequirements.push("Model type: " + clean(data.config.model_type, 100) + ".");
  if (Array.isArray(data?.tags) && data.tags.some(tag => /transformers|pytorch|safetensors/i.test(String(tag)))) {
    inferenceRequirements.push("Framework/runtime tags are present; exact hardware, memory, package versions, and inference command are not confirmed.");
  }
  if (!inferenceRequirements.length) inferenceRequirements.push("Hardware, memory, package versions, and inference command are not specified in returned metadata.");
  return {
    modelType: classification.modelType,
    modelTypeLabel: classification.modelTypeLabel,
    architecture: architectures.length ? architectures : ["Not specified in available metadata."],
    supportedInputs, expectedOutputs, inferenceRequirements,
    license: license || "Not declared in returned model-card metadata.",
    access: data?.gated === true ? "gated" : data?.private === true ? "private" : "public metadata",
    structurePredictionAssessment,
    evidence: {
      pipelineTag: pipeline, library: clean(data?.library_name, 80) || null,
      modelTypeConfig: clean(data?.config?.model_type, 100) || null,
      tags: Array.isArray(data?.tags) ? data.tags.slice(0, 16).map(tag => clean(tag, 60)).filter(Boolean) : [],
      cardSummary: clean(card.summary, 700) || null,
      baseModel: clean(card.base_model, 180) || null
    }
  };
}

export async function analyzeHuggingFaceModelCard({ modelId, fetchImpl = globalThis.fetch, signal }) {
  const id = clean(modelId, 180);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id) || id.includes("..")) {
    throw new Error("Enter a valid Hugging Face model ID in owner/model format.");
  }
  const url = new URL("https://huggingface.co/api/models/" + id.split("/").map(encodeURIComponent).join("/"));
  try {
    const data = await getJsonWithRetry(url, fetchImpl, signal, "Hugging Face");
    if (!data || typeof data !== "object" || Array.isArray(data) || clean(data.id, 180) !== id) {
      return { status: "unavailable", reason: "invalid_model_metadata", message: "Hugging Face did not return matching model metadata." };
    }
    return {
      status: "available", modelId: id,
      url: "https://huggingface.co/" + id.split("/").map(encodeURIComponent).join("/"),
      downloads: Number.isSafeInteger(data.downloads) ? Math.max(0, data.downloads) : null,
      likes: Number.isSafeInteger(data.likes) ? Math.max(0, data.likes) : null,
      lastModified: clean(data.lastModified, 40) || null,
      analysis: inferModelCardCapabilities(data)
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      status: error?.code === "RATE_LIMITED" ? "rate_limited" : "unavailable",
      reason: error?.code || "unknown_provider_error",
      message: error?.code === "RATE_LIMITED" ? "Hugging Face's API rate limit was reached. Try again later." : "The public Hugging Face model card could not be retrieved."
    };
  }
}
