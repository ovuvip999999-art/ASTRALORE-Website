const baseUrl = (process.env.ASTRA_LLM_API_URL || "http://127.0.0.1:8080/v1/chat/completions").trim();
const apiKey = process.env.ASTRA_LLM_API_KEY;
const model = process.env.ASTRA_LLM_MODEL;

if (!apiKey) {
  console.error("Missing ASTRA_LLM_API_KEY.");
  process.exit(2);
}
if (!model) {
  console.error("Missing ASTRA_LLM_MODEL (the model identifier reported by /v1/models).");
  process.exit(2);
}

const endpoint = new URL(baseUrl);
if (!["http:", "https:"].includes(endpoint.protocol)) {
  console.error("ASTRA_LLM_API_URL must use HTTP or HTTPS for this local smoke test.");
  process.exit(2);
}

try {
  const response = await fetch(baseUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "Reply with exactly: ASTRA_MODEL_SERVER_OK" }],
      max_tokens: 32,
      temperature: 0,
      stream: false
    }),
    signal: AbortSignal.timeout(120000)
  });

  if (!response.ok) {
    console.error(`Model server returned HTTP ${response.status}.`);
    process.exit(1);
  }

  const payload = await response.json();
  const answer = payload?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) {
    console.error("Model server returned no assistant message.");
    process.exit(1);
  }

  console.log("ASTRA model server is reachable and generated a response.");
  console.log(answer.trim().slice(0, 300));
} catch (error) {
  console.error("ASTRA model server smoke test failed:", error.message);
  process.exit(1);
}
