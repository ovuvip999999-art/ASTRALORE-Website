import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { collectRunrWorkspace, createRunrRunnerServer, executeRunrRunnerJob, validateRunrRunnerJob } from "./runr-execution-runner.mjs";

const jobId = "22222222-2222-4222-8222-222222222222";
const userId = "11111111-1111-4111-8111-111111111111";
const leaseToken = "44444444-4444-4444-8444-444444444444";
const sandboxId = "sandbox-12345678";
const runnerToken = "runner-token-long-enough-for-integration-test";
const env = {
  ASTRA_RUNNER_TOKEN: runnerToken,
  ASTRA_CALLBACK_HOSTS: "worker.example",
  ASTRA_RUNR_API_URL: "https://runr.example.com",
  ASTRA_RUNR_API_KEY: "runr-platform-token-long-enough-for-tests"
};
const response = (data, status = 200) => new Response(data === null ? null : JSON.stringify({ data }), {
  status, headers: { "Content-Type": "application/json" }
});
function makeJob(taskType = "build") {
  const files = [
    { path: "package.json", content: JSON.stringify({
      name: "astra-runr-fixture", version: "1.0.0",
      scripts: { build: "node --check src/index.js", test: "node --test" }
    }) },
    { path: "src/index.js", content: "export const ready = true;\n" }
  ];
  const bytes = Buffer.from(JSON.stringify({ version: 1, target: "node", toolchain: "node22", files }));
  return {
    jobId, taskType, leaseToken, leaseSeconds: 120, runrTenantId: "astra-tenant-123",
    callbackUrl: "https://worker.example/internal/execution-jobs/" + jobId,
    artifact: { url: "https://dev.supabase.co/storage/v1/object/sign/source.json?token=short",
      sha256: createHash("sha256").update(bytes).digest("hex"), byteSize: bytes.length, target: "node", toolchain: "node22" },
    outputUpload: { bucket: "astra-execution-outputs", path: userId + "/" + jobId + ".zip", token: "output-upload-token-long-enough-for-tests" },
    sourceBytes: bytes
  };
}

test("RunR runner requires a trusted tenant scope and its private provider credentials", () => {
  const job = makeJob();
  assert.equal(validateRunrRunnerJob(job, env).runrTenantId, "astra-tenant-123");
  assert.throws(() => validateRunrRunnerJob({ ...job, runrTenantId: "" }, env), error => error.code === "RUNR_TENANT_SCOPE_MISSING");
  assert.throws(() => validateRunrRunnerJob(job, { ...env, ASTRA_RUNR_API_KEY: "" }), error => error.code === "RUNR_CONFIG_MISSING");
});

test("RunR runner executes only inside the mapped tenant and uploads a bounded ZIP artifact", async () => {
  const job = makeJob();
  const calls = [];
  let uploaded, completionBody;
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url));
    calls.push({ url: String(url), init });
    if (parsed.hostname === "dev.supabase.co" && !init.method) return new Response(job.sourceBytes);
    if (parsed.hostname === "runr.example.com") {
      assert.equal(init.headers["X-Tenant-ID"], "astra-tenant-123");
      assert.equal(init.headers.Authorization, "Bearer " + env.ASTRA_RUNR_API_KEY);
      if (parsed.pathname === "/api/sandboxes" && init.method === "POST") {
        const body = JSON.parse(init.body);
        assert.equal(body.network, "none");
        assert.equal(body.runtime, "nodejs");
        assert.equal(body.version, "22");
        assert.equal(body.read_only_root, true);
        assert.equal(body.files.length, 2);
        return response({ id: sandboxId, status: "running" }, 201);
      }
      if (parsed.pathname.endsWith("/exec")) {
        const body = JSON.parse(init.body);
        assert.deepEqual(body.cmd, ["npm", "run", "build"]);
        return response({ exit_code: 0, stdout: "API_KEY=runr-test-secret-value\\nbuild ok", stderr: "", timed_out: false });
      }
      if (parsed.pathname.endsWith("/files") && parsed.searchParams.get("path") === "/workspace") {
        return response({ path: "/workspace", entries: [
          { type: "file", path: "/workspace/package.json" },
          { type: "dir", path: "/workspace/dist" }
        ] });
      }
      if (parsed.pathname.endsWith("/files") && parsed.searchParams.get("path") === "/workspace/dist") {
        return response({ path: "/workspace/dist", entries: [{ type: "file", path: "/workspace/dist/index.html" }] });
      }
      if (parsed.pathname.endsWith("/files/content") && init.method !== "DELETE") {
        const file = parsed.searchParams.get("path");
        const bytes = Buffer.from(file.endsWith("package.json") ? "{}" : "<h1>built</h1>");
        return response({ path: file, size: bytes.length, content_base64: bytes.toString("base64") });
      }
      if (parsed.pathname === "/api/sandboxes/" + sandboxId && init.method === "DELETE") return response(null, 204);
    }
    if (parsed.hostname === "dev.supabase.co" && init.method === "PUT") {
      uploaded = Buffer.from(init.body);
      assert.equal(parsed.searchParams.get("token"), job.outputUpload.token);
      assert.equal(init.headers["Content-Type"], "application/zip");
      return new Response("{}", { status: 200 });
    }
    if (parsed.hostname === "worker.example") {
      const action = parsed.pathname.split("/").at(-1);
      if (action === "complete") {
        const body = JSON.parse(init.body); completionBody = body;
        assert.equal(body.output.bucket, "astra-execution-outputs");
        assert.equal(body.output.contentType, "application/zip");
        assert.ok(body.output.sha256);
      }
      return response({ ok: true });
    }
    throw new Error("Unexpected request: " + url);
  };
  const result = await executeRunrRunnerJob(job, env, {
    fetchImpl, setIntervalImpl: () => 1, clearIntervalImpl: () => {}, now: (() => { let value = 1000; return () => value += 10; })()
  });
  assert.deepEqual(result, { ok: true });
  assert.match(completionBody.diagnostics.stdout,/REDACTED/);
  assert.equal(JSON.stringify(completionBody).includes("runr-test-secret-value"),false);
  assert.ok(uploaded?.length > 22);
  assert.equal(uploaded.subarray(0, 2).toString("ascii"), "PK");
  assert.ok(calls.some(call => call.url.includes("/api/sandboxes/" + sandboxId) && call.init.method === "DELETE"));
});

test("RunR runner reports a failed build through the ASTRA callback", async () => {
  const job = makeJob();
  const callbacks = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === "dev.supabase.co") return new Response(job.sourceBytes);
    if (parsed.hostname === "runr.example.com") {
      if (parsed.pathname === "/api/sandboxes") return response({ id: sandboxId, status: "running" }, 201);
      if (parsed.pathname.endsWith("/exec")) return response({ exit_code: 1, stdout: "", stderr: "failed", timed_out: false });
      if (parsed.pathname === "/api/sandboxes/" + sandboxId) return response(null, 204);
    }
    if (parsed.hostname === "worker.example") {
      callbacks.push(JSON.parse(init.body));
      return response({ ok: true });
    }
    throw new Error("Unexpected request " + url);
  };
  const result = await executeRunrRunnerJob(job, env, { fetchImpl, setIntervalImpl: () => 1, clearIntervalImpl: () => {} });
  assert.deepEqual(result, { ok: false, errorCode: "BUILD_FAILED" });
  assert.equal(callbacks[0].errorCode, "BUILD_FAILED");
  assert.match(callbacks[0].diagnostics.stderr,/failed/);
});

test("RunR runner HTTP admission authenticates jobs and enforces concurrency", async () => {
  const server = createRunrRunnerServer(env, { executeJobImpl: async () => {} });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const endpoint = "http://127.0.0.1:" + server.address().port;
  try {
    const job = makeJob();
    const unauthorized = await fetch(endpoint + "/v1/jobs", { method: "POST", body: JSON.stringify(job) });
    assert.equal(unauthorized.status, 401);
    const accepted = await fetch(endpoint + "/v1/jobs", {
      method: "POST", headers: { Authorization: "Bearer " + runnerToken, "Content-Type": "application/json" }, body: JSON.stringify(job)
    });
    assert.equal(accepted.status, 202);
    assert.equal((await fetch(endpoint + "/healthz").then(r => r.json())).provider, "runr");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("RunR output collector rejects traversal directories before following them", async () => {
  const client = {
    listFiles: async () => ({ entries: [{ type: "dir", path: "/workspace/../../outside" }] }),
    readFile: async () => { throw new Error("Must not read an unsafe path"); }
  };
  await assert.rejects(
    () => collectRunrWorkspace(client, sandboxId),
    error => error.code === "OUTPUT_PATH_REJECTED"
  );
});

test("RunR output collector rejects symlinks and validates regular-file digests", async () => {
  const symlinkClient = {
    listFiles: async () => ({ entries: [{ type: "symlink", path: "/workspace/out-link" }] }),
    readFile: async () => { throw new Error("Symlinks must never be read"); }
  };
  await assert.rejects(
    () => collectRunrWorkspace(symlinkClient, sandboxId),
    error => error.code === "OUTPUT_PATH_REJECTED"
  );

  const bytes = Buffer.from("<h1>ok</h1>");
  const client = {
    listFiles: async (_id, path) => path === "/workspace"
      ? { entries: [{ type: "dir", path: "/workspace/dist" }] }
      : { entries: [{ type: "file", path: "/workspace/dist/index.html" }] },
    readFile: async () => ({ size: bytes.length, content_base64: bytes.toString("base64") })
  };
  const files = await collectRunrWorkspace(client, sandboxId);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, "dist/index.html");
  assert.deepEqual(files[0].bytes, bytes);
});

test("RunR output collector rejects duplicate case-colliding output paths", async () => {
  const bytes = Buffer.from("x");
  const client = {
    listFiles: async () => ({ entries: [
      { type: "file", path: "/workspace/Readme.md" },
      { type: "file", path: "/workspace/README.md" }
    ] }),
    readFile: async () => ({ size: bytes.length, content_base64: bytes.toString("base64") })
  };
  await assert.rejects(
    () => collectRunrWorkspace(client, sandboxId),
    error => error.code === "OUTPUT_PATH_REJECTED"
  );
});

test("RunR output collector rejects malformed base64 file contents", async () => {
  const client = {
    listFiles: async () => ({ entries: [{ type: "file", path: "/workspace/bad.bin" }] }),
    readFile: async () => ({ size: 1, content_base64: "not-base64!" })
  };
  await assert.rejects(
    () => collectRunrWorkspace(client, sandboxId),
    error => error.code === "OUTPUT_INVALID"
  );
});
