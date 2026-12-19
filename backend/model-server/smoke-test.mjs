const baseUrl = (process.env.ASTRA_LLM_API_URL || "http://127.0.0.1:8080/v1/chat/completions").trim();
const apiKey = process.env.ASTRA_LLM_API_KEY;
const model = process.env.ASTRA_LLM_MODEL || process.env.ASTRA_MODEL_ALIAS || "astra-text-model";

if (!apiKey || apiKey.length < 16) {
  console.error("Missing or too-short ASTRA_LLM_API_KEY.");
  process.exit(2);
}

let endpoint;
try { endpoint = new URL(baseUrl); }
catch {
  console.error("ASTRA_LLM_API_URL must be a valid URL.");
  process.exit(2);
}
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && localHosts.has(endpoint.hostname))) {
  console.error("Use HTTPS for remote endpoints; plain HTTP is allowed only for loopback testing.");
  process.exit(2);
}
if (!endpoint.pathname.endsWith("/v1/chat/completions")) {
  console.error("ASTRA_LLM_API_URL must end in /v1/chat/completions.");
  process.exit(2);
}

const origin = endpoint.origin;
const headers = { Authorization: `Bearer ${apiKey}` };

try {
  const health = await fetch(new URL("/health", origin), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10000)
  });
  if (!health.ok) {
    console.error(`Model server health check returned HTTP ${health.status}.`);
    process.exit(1);
  }

  const modelsResponse = await fetch(new URL("/v1/models", origin), {
    headers: { ...headers, Accept: "application/json" },
    signal: AbortSignal.timeout(15000)
  });
  if (!modelsResponse.ok) {
    console.error(`Model discovery returned HTTP ${modelsResponse.status}.`);
    process.exit(1);
  }
  const modelsPayload = await modelsResponse.json();
  const models = Array.isArray(modelsPayload?.data) ? modelsPayload.data : [];
  const modelFound = models.some(item =>
    item?.id === model || (Array.isArray(item?.aliases) && item.aliases.includes(model))
  );
  if (!modelFound) {
    console.error(`Configured model alias "${model}" was not found in the server model list.`);
    process.exit(1);
  }

  const started = Date.now();
  const response = await fetch(baseUrl, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "Reply with exactly: ASTRA_MODEL_SERVER_OK" }],
      max_tokens: 48,
      temperature: 0,
      stream: false
    }),
    signal: AbortSignal.timeout(120000)
  });

  if (!response.ok) {
    console.error(`Model server inference returned HTTP ${response.status}.`);
    process.exit(1);
  }

  const payload = await response.json();
  const answer = payload?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) {
    console.error("Model server returned no assistant message.");
    process.exit(1);
  }

  console.log("ASTRA text inference is healthy.");
  console.log(`Model: ${model}`);
  console.log(`Response time: ${Date.now() - started} ms`);
  console.log(`Generated text: ${answer.trim().slice(0, 160)}`);
} catch (error) {
  console.error("ASTRA model server smoke test failed:", error.message);
  process.exit(1);
}
