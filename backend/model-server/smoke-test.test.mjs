import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { execFile as execFileCallback } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const execFile = promisify(execFileCallback);
const script = resolve(dirname(fileURLToPath(import.meta.url)), "smoke-test.mjs");
const secret = "test-only-secret-with-more-than-32-characters";

async function runAgainstServer(handler, overrides = {}) {
  const server = createServer(handler);
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  try {
    return await execFile(process.execPath, [script], {
      timeout: 15000,
      env: {
        ...process.env,
        ASTRA_LLM_API_URL: "http://127.0.0.1:" + address.port + "/v1/chat/completions",
        ASTRA_LLM_API_KEY: secret,
        ASTRA_LLM_MODEL: "astra-text-model",
        ...overrides
      }
    });
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolveClose => server.close(resolveClose));
  }
}

test("smoke test verifies health, authenticated model discovery, and inference", async () => {
  const seen = [];
  const result = await runAgainstServer((request, response) => {
    seen.push({ url: request.url, authorization: request.headers.authorization });
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/health") { response.end(JSON.stringify({ status: "ok" })); return; }
    if (request.url === "/v1/models") {
      response.end(JSON.stringify({ data: [{ id: "astra-text-model", aliases: ["astra-text-model"] }] }));
      return;
    }
    if (request.url === "/v1/chat/completions") {
      let body = "";
      request.on("data", chunk => { body += chunk; });
      request.on("end", () => {
        assert.equal(JSON.parse(body).model, "astra-text-model");
        response.end(JSON.stringify({ choices: [{ message: { content: "ASTRA_MODEL_SERVER_OK" } }] }));
      });
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  assert.match(result.stdout, /ASTRA text inference is healthy/);
  assert.equal(seen.some(item => item.url === "/v1/models" && item.authorization === "Bearer " + secret), true);
  assert.equal(seen.some(item => item.url === "/v1/chat/completions" && item.authorization === "Bearer " + secret), true);
});

test("smoke test fails when the configured model alias is not served", async () => {
  await assert.rejects(runAgainstServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/health") response.end(JSON.stringify({ status: "ok" }));
    else if (request.url === "/v1/models") response.end(JSON.stringify({ data: [{ id: "different-model" }] }));
    else { response.statusCode = 404; response.end("{}"); }
  }), error => /model alias/.test(error.stderr || ""));
});

test("smoke test rejects non-loopback plain HTTP before making requests", async () => {
  await assert.rejects(execFile(process.execPath, [script], {
    timeout: 5000,
    env: { ...process.env, ASTRA_LLM_API_URL: "http://models.example.test/v1/chat/completions", ASTRA_LLM_API_KEY: secret, ASTRA_LLM_MODEL: "astra-text-model" }
  }), error => /Use HTTPS for remote endpoints/.test(error.stderr || ""));
});