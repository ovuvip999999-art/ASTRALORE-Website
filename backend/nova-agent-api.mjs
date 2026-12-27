import { createNovaCodingAgent } from "./nova-coding-agent.mjs";
import { createNovaPersistentWorkspaceAdapters } from "./nova-persistent-workspace-adapters.mjs";
import { generateStructuredOutput } from "./nova-structured-output.mjs";
import { runAstraAiWithInferenceSlot } from "./ai-inference-runner.mjs";
import { runAstraModelCall } from "./ai-model-router.mjs";
import { handleAstraExecutionQueueRequest } from "./execution-queue-api.mjs";
import { getNovaCreditStatus, runNovaModelWithCredits, reserveNovaLocalCredits, settleNovaLocalCredits, releaseNovaLocalCredits } from "./nova-credits.mjs";

const TABLE = "astra_nova_workspaces";
const CHECKPOINTS = "astra_nova_workspace_checkpoints";
const MAX_BODY = 12000;
const MAX_TASK = 8000;
const MODEL = "";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
function dbConfig(env) {
  const baseUrl = String(env?.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\//i.test(baseUrl) || typeof key !== "string" || key.length < 32) {
    throw new Error("Nova's private workspace database is not configured.");
  }
  return { baseUrl, key };
}
async function db(env, table, query = "", init = {}) {
  const { baseUrl, key } = dbConfig(env);
  const response = await fetch(baseUrl + "/rest/v1/" + table + (query ? "?" + query : ""), {
    ...init,
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      Accept: "application/json",
      ...(init.headers || {})
    }
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 220);
    const error = new Error("Nova workspace storage request failed (" + response.status + "). " + detail);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return [];
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}
async function readBody(request, maxBytes = MAX_BODY) {
  const raw = await request.text();
  if (raw.length > maxBytes) throw Object.assign(new Error("Nova request is too large."), { status: 413 });
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error("Nova request must be valid JSON."), { status: 400 }); }
}
function ownerContext(user) {
  if (!user?.id || !/^[0-9a-f-]{36}$/i.test(user.id)) throw new Error("A verified account is required.");
  return { userId: user.id };
}
function firstRow(value) { return Array.isArray(value) ? value[0] || null : value || null; }
function normalizeWorkspace(row) {
  if (!row) return null;
  return {
    ownerId: row.user_id,
    workspaceId: row.id,
    revision: Number(row.revision),
    files: Array.isArray(row.files) ? row.files : []
  };
}
function createStore(env) {
  return {
    async createWorkspace({ ownerId, name = "Nova project" }) {
      const id = crypto.randomUUID();
      const rows = await db(env, TABLE, "", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify([{ id, user_id: ownerId, name: String(name).slice(0, 80), revision: 0, files: [] }])
      });
      const row = firstRow(rows);
      if (!row?.id) throw new Error("Nova workspace could not be created.");
      return normalizeWorkspace(row);
    },
    async readWorkspace({ ownerId, workspaceId }) {
      const query = new URLSearchParams({
        select: "id,user_id,name,revision,files,updated_at",
        id: "eq." + workspaceId,
        user_id: "eq." + ownerId,
        limit: "1"
      });
      return normalizeWorkspace(firstRow(await db(env, TABLE, query.toString())));
    },
    async writeWorkspace({ ownerId, workspaceId, expectedRevision, files }) {
      const query = new URLSearchParams({
        id: "eq." + workspaceId,
        user_id: "eq." + ownerId,
        revision: "eq." + expectedRevision,
        select: "id,revision"
      });
      const rows = await db(env, TABLE, query.toString(), {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({ files, revision: expectedRevision + 1, updated_at: new Date().toISOString() })
      });
      const row = firstRow(rows);
      return row ? { ok: true, revision: Number(row.revision) } : { ok: false };
    },
    async createCheckpoint({ ownerId, workspaceId, expectedRevision }) {
      const workspace = await this.readWorkspace({ ownerId, workspaceId });
      if (!workspace || workspace.revision !== expectedRevision) {
        throw new Error("Workspace changed before Nova could create a checkpoint.");
      }
      const checkpointId = crypto.randomUUID();
      const rows = await db(env, CHECKPOINTS, "", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify([{
          id: checkpointId, user_id: ownerId, workspace_id: workspaceId,
          source_revision: expectedRevision, files: workspace.files
        }])
      });
      const row = firstRow(rows);
      return row?.id ? { checkpointId: row.id } : null;
    },
    async restoreCheckpoint({ ownerId, workspaceId, checkpointId }) {
      const checkpointQuery = new URLSearchParams({
        select: "id,user_id,workspace_id,files",
        id: "eq." + checkpointId,
        user_id: "eq." + ownerId,
        workspace_id: "eq." + workspaceId,
        limit: "1"
      });
      const checkpoint = firstRow(await db(env, CHECKPOINTS, checkpointQuery.toString()));
      if (!checkpoint) return false;
      const current = await this.readWorkspace({ ownerId, workspaceId });
      if (!current) return false;
      const restored = await this.writeWorkspace({
        ownerId, workspaceId, expectedRevision: current.revision, files: checkpoint.files
      });
      return restored.ok === true;
    }
  };
}

const MAX_REPOSITORY_IMPORT_FILES = 20;
const MAX_REPOSITORY_IMPORT_BYTES = 180000;
const IMPORTABLE_EXTENSIONS = new Set([
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".json", ".html", ".css", ".scss",
  ".md", ".yml", ".yaml", ".toml", ".sql", ".py", ".go", ".rs", ".java", ".kt",
  ".sh", ".txt", ".xml"
]);
function isImportableRepositoryPath(value) {
  if (typeof value !== "string" || !value || value.length > 180 || value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  const parts = value.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) return false;
  if (parts.some(part => ["node_modules", "vendor", "dist", "build", "coverage", ".next"].includes(part.toLowerCase()))) return false;
  const name = parts[parts.length - 1].toLowerCase();
  if (["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb"].includes(name)) return false;
  const dot = name.lastIndexOf(".");
  return dot > 0 && IMPORTABLE_EXTENSIONS.has(name.slice(dot));
}
async function importGitHubRepository({ github, store, ownerId, body, signal }) {
  if (!github || typeof github.getRepository !== "function" || typeof github.readFile !== "function") {
    return json({ error: "GitHub repository access is unavailable. Connect GitHub in ASTRA Connected Apps first." }, 503);
  }
  const workspaceId = body.workspaceId;
  const repositoryFullName = typeof body.repositoryFullName === "string" ? body.repositoryFullName.trim() : "";
  const ref = typeof body.ref === "string" ? body.ref.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId || "") ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98}$/.test(repositoryFullName) ||
      !ref || ref.length > 240 || ref.startsWith("/") || ref.endsWith("/") || ref.includes("..") ||
      ref.includes("//") || /[ ~^:?*\[\]\\]/.test(ref)) {
    return json({ error: "Choose a valid workspace, GitHub repository, and branch." }, 400);
  }
  const workspace = await store.readWorkspace({ ownerId, workspaceId });
  if (!workspace) return json({ error: "Nova workspace not found." }, 404);
  if (workspace.files.length) {
    return json({ error: "This Nova workspace already contains files. Create a new empty workspace before importing a repository; existing files were not changed." }, 409);
  }
  const repository = await github.getRepository({ repositoryFullName, ref, branchPage: 1 }, signal);
  if (repository?.status === "not_connected" || repository?.status === "permission_missing") {
    return json({ error: repository.message || "Reconnect GitHub and grant repository read access." }, 424);
  }
  if (!repository || repository.fullName?.toLowerCase() !== repositoryFullName.toLowerCase() ||
      repository.ref !== ref || repository.refVerified !== true || repository.treeAvailable !== true) {
    return json({ error: "GitHub could not verify the selected branch and read its file inventory." }, 422);
  }
  const candidates = (Array.isArray(repository.filePaths) ? repository.filePaths : [])
    .filter(isImportableRepositoryPath).slice(0, MAX_REPOSITORY_IMPORT_FILES);
  const readResults = new Array(candidates.length);
  let nextRead = 0;
  const readWorker = async () => {
    while (nextRead < candidates.length) {
      const index = nextRead++;
      const path = candidates[index];
      try {
        const file = await github.readFile({ repositoryFullName, path, ref }, signal);
        if (file && file.path === path && typeof file.content === "string" && !file.content.includes("\0")) {
          readResults[index] = { path, content: file.content };
        } else readResults[index] = null;
      } catch { readResults[index] = null; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, readWorker));
  const files = [];
  let totalBytes = 0;
  for (const file of readResults) {
    if (!file) continue;
    const size = new TextEncoder().encode(file.content).byteLength;
    if (size > 10000 || totalBytes + size > MAX_REPOSITORY_IMPORT_BYTES) continue;
    files.push(file);
    totalBytes += size;
  }
  if (!files.length) {
    return json({ error: "No supported text source files could be imported from this branch. The workspace was left unchanged." }, 422);
  }
  const saved = await store.writeWorkspace({
    ownerId, workspaceId, expectedRevision: workspace.revision, files
  });
  if (!saved?.ok) return json({ error: "The Nova workspace changed during repository import. Refresh it and try again." }, 409);
  return json({
    ok: true,
    workspaceId,
    repository: repository.fullName,
    branch: ref,
    importedFiles: files.length,
    skippedFiles: Math.max(0, repository.filePaths.length - files.length),
    totalBytes,
    files: files.map(file => ({ path: file.path, bytes: new TextEncoder().encode(file.content).byteLength })),
    treeTruncated: repository.treeTruncated === true
  });
}

function textFrom(result) {
  if (typeof result?.response === "string") return result.response;
  if (typeof result?.output_text === "string") return result.output_text;
  const content = result?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content :
    Array.isArray(content) ? content.map(part => part?.text || "").join("\n") : "";
}

// A shared inference model may have learned ASTRA's older assistant persona.
// Keep Nova's identity stable even if model output or imported chat history conflicts.
function normalizeNovaIdentityReply(value) {
  return String(value || "").replace(
    /(?:hello[!,. ]*|hi[!,. ]*)?(?:just a small correction[—,:-]\s*)?(?:actually[,: ]+)?(?:my name is|i am|i'm|i’m)\s+(?:the\s+)?(?:ai assistant(?: of)?\s+)?astra\b[^.!?\n]*[.!?]?/gi,
    "I'm Nova, ASTRA's dedicated coding agent."
  );
}
function isConflictingNovaIdentityHistory(item) {
  return item?.role === "assistant" &&
    /(?:my name is|i am|i'm|i’m)\s+(?:the\s+)?(?:ai assistant(?: of)?\s+)?astra\b/i.test(String(item.content || ""));
}
async function generateChat(env, authorization, userId, messages) {
  const result = await runNovaModelWithCredits({
    env, authorization, userId, messages, maxTokens: 1200,
    run: () => runAstraAiWithInferenceSlot({
      env, authorization,
      run: () => runAstraModelCall(env, MODEL, {
        messages,
        max_tokens: 1200,
        temperature: 0.35,
        stream: false,
        chat_template_kwargs: { enable_thinking: false }
      })
    })
  });
  const reply = textFrom(result).trim();
  if (!reply) throw new Error("Nova returned an empty conversational response.");
  return reply.slice(0, 12000);
}

async function generate(env, authorization, userId, system, user, maxTokens = 6000, validate = () => true) {
  const messages = [{ role: "system", content: system }, { role: "user", content: user }];
  const requestModel = messages => runNovaModelWithCredits({
    env, authorization, userId, messages, maxTokens,
    run: () => runAstraAiWithInferenceSlot({
      env, authorization,
      run: () => runAstraModelCall(env, MODEL, {
        messages, max_tokens: maxTokens, temperature: 0.1, stream: false,
        chat_template_kwargs: { enable_thinking: false }
      })
    })
  });
  return generateStructuredOutput({ messages, requestModel, validate, maxLength: 300000 });
}

function createModelAdapters(env, authorization, userId) {
  return {
    planTask: async ({ task, workspace }) => generate(env, authorization, userId,
      "You are Nova, ASTRA's software engineering agent. Inspect the supplied project manifest and task. Return JSON only: {summary:string,steps:[{title:string,description:string}],checks:[\"build\",\"test\"]}. The checks array must contain exactly [\"build\",\"test\"] in that order; this preview runner supports no other check types. Keep the plan concise and technically specific. Never include shell commands, secrets, deployment, or Git operations.",
      JSON.stringify({ task, files: workspace.files }).slice(0, 90000), 1600,
      value => typeof value.summary === "string" && Array.isArray(value.steps) && value.steps.every(step => typeof step?.title === "string" && typeof step?.description === "string") && Array.isArray(value.checks) && value.checks.length === 2 && value.checks[0] === "build" && value.checks[1] === "test"),
    proposePatch: async ({ task, workspace, plan, diagnostics, iteration, previousChecks }) => generate(env, authorization, userId,
      "You are Nova's repository editing engine. Return JSON only: {files:[{path:string,content:string}],deletions:[string]}. Produce the complete contents of every created or changed file. Use only safe relative source paths. Do not include commands, secrets, hidden files, dependencies from the network, or deployment changes. The current preview execution lane is offline, dependency-free Node 22 and supports only build and test checks. For an empty workspace only, scaffold a minimal Node 22 project with no dependencies, package.json scripts build='node --check src/index.js' and test='node --test', src/index.js, and meaningful node:test tests. For a non-empty workspace, preserve its existing structure, framework, manifests, entry points, and conventions. Do not replace package.json, add src/index.js, rename entry points, or rewrite unrelated files unless the user's task requires it. If the existing project needs unavailable dependencies or a different toolchain, state that the current runner cannot verify it rather than pretending the checks passed. Return only files genuinely changed plus explicit deletions.",
      JSON.stringify({ task, plan, iteration, previousChecks, diagnostics, existingFiles: workspace.files }).slice(0, 100000), 9000,
      value => Array.isArray(value.files) && value.files.every(file => typeof file?.path === "string" && typeof file?.content === "string") && (value.deletions === undefined || Array.isArray(value.deletions) && value.deletions.every(path => typeof path === "string"))),
    diagnoseFailures: async ({ task, plan, failedChecks, workspace, iteration }) => {
      const result = await generate(env, authorization, userId,
        "You are Nova's build-failure diagnostician. Return JSON only as {diagnostics:[string]}. Explain only failures supported by the check output. Do not propose commands or unrelated rewrites.",
        JSON.stringify({ task, plan, failedChecks, iteration, files: workspace.files }).slice(0, 90000), 1600,
        value => Array.isArray(value.diagnostics) && value.diagnostics.every(item => typeof item === "string"));
      return Array.isArray(result.diagnostics) ? result.diagnostics.slice(0, 20) : [];
    }
  };
}
async function runIsolatedChecks({ env, user, workspaceId, checks, store, task }) {
  if (env.ASTRA_EXECUTION_QUEUE_ENABLED !== "true" || env.ASTRA_EXECUTION_RUNNER_READY !== "true") {
    throw new Error("Nova's isolated build/test runner is not enabled in this preview. Source was not executed; enable the existing gVisor/RunR execution lane before running coding tasks.");
  }
  const workspace = await store.readWorkspace({ ownerId: user.id, workspaceId });
  if (!workspace) throw new Error("Nova workspace was not found.");
  const results = [];
  for (const check of checks) {
    if (!["build", "test"].includes(check)) throw new Error("Nova requested an unsupported execution check.");
    const idempotencyKey = crypto.randomUUID().replace(/-/g, "");
    const submit = new Request("https://astra.internal/agent/execution-submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: task, files: workspace.files, taskType: check, idempotencyKey })
    });
    const submitted = await handleAstraExecutionQueueRequest({ request: submit, env, user });
    const submission = await submitted.json().catch(() => ({}));
    if (!submitted.ok || !submission.job?.id) {
      throw new Error(submission.error || "Nova could not submit the isolated " + check + " check.");
    }
    const jobId = submission.job.id;
    let completed = null;
    for (let attempt = 0; attempt < 80; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const poll = new Request("https://astra.internal/agent/execution-jobs/" + jobId, { method: "GET" });
      const response = await handleAstraExecutionQueueRequest({ request: poll, env, user });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nova could not retrieve execution status.");
      const job = payload.job;
      const diagnostics = job?.result?.diagnostics && typeof job.result.diagnostics === "object" && !Array.isArray(job.result.diagnostics) ? job.result.diagnostics : null;
      if (job?.status === "succeeded") { completed = { check, ok: true, summary: "Isolated " + check + " completed successfully.", jobId, ...(diagnostics ? { diagnostics } : {}) }; break; }
      if (["failed", "cancelled", "canceled"].includes(job?.status)) {
        completed = { check, ok: false, summary: "Isolated " + check + " failed: " + String(job.last_error_code || job.error_code || job.status).slice(0, 300), jobId, ...(diagnostics ? { diagnostics } : {}) };
        break;
      }
    }
    if (!completed) throw new Error("Nova's isolated " + check + " job is still running. Check the ASTRA execution queue before retrying.");
    results.push(completed);
  }
  return { results };
}
// Optional dependency overrides are an internal test seam. The Worker route never
// forwards request data into this object; production always uses the real store,
 // Nova model adapter, and authenticated isolated execution queue.
export async function handleNovaAgentRequest({ request, env, user, authorization, dependencies = {} }) {
  const url = new URL(request.url);
  const path = url.pathname;
  try {

    if (path === "/agent/nova/credits" && request.method === "GET") {
      ownerContext(user);
      const status = typeof dependencies.creditStatusAdapter === "function"
        ? await dependencies.creditStatusAdapter({ user, env, authorization })
        : await getNovaCreditStatus({ env, authorization });
      return json({ ok: true, credits: status });
    }
    if (path === "/agent/nova/local-usage/reserve" && request.method === "POST") {
      ownerContext(user);
      const body = await readBody(request, 22000);
      const messages = Array.isArray(body.messages) ? body.messages.slice(-9) : [];
      const maxTokens = Number.isInteger(body.maxTokens) ? body.maxTokens : 700;
      if (!messages.length || maxTokens < 64 || maxTokens > 3500 || messages.some(item =>
        !item || !["user", "assistant"].includes(item.role) ||
        typeof item.content !== "string" || item.content.length > 6000
      )) return json({ error: "Invalid local inference usage reservation." }, 400);
      const totalChars = messages.reduce((sum, item) => sum + item.content.length, 0);
      if (totalChars > 16000) return json({ error: "Local inference context is too large." }, 413);
      const reservation = await reserveNovaLocalCredits({
        env, authorization, messages, maxTokens
      });
      return json({ ok: true, reservation });
    }
    if (path === "/agent/nova/local-usage/settle" && request.method === "POST") {
      ownerContext(user);
      const body = await readBody(request, 36000);
      if (!/^[0-9a-f-]{36}$/i.test(body.reservationId || "") ||
          typeof body.outputText !== "string" || body.outputText.length > 12000 ||
          !Array.isArray(body.messages) || body.messages.length > 9) {
        return json({ error: "Invalid local inference usage settlement." }, 400);
      }
      const messages = body.messages.filter(item =>
        item && ["user", "assistant"].includes(item.role) &&
        typeof item.content === "string" && item.content.length <= 6000
      );
      if (messages.length !== body.messages.length ||
          messages.reduce((sum, item) => sum + item.content.length, 0) > 16000) {
        return json({ error: "Invalid local inference usage context." }, 400);
      }
      const settlement = await settleNovaLocalCredits({
        env, authorization, reservationId: body.reservationId, messages, outputText: body.outputText
      });
      const status = await getNovaCreditStatus({ env, authorization });
      return json({ ok: true, settlement, credits: status });
    }
    if (path === "/agent/nova/local-usage/release" && request.method === "POST") {
      ownerContext(user);
      const body = await readBody(request);
      if (!/^[0-9a-f-]{36}$/i.test(body.reservationId || "")) {
        return json({ error: "Invalid local inference reservation." }, 400);
      }
      await releaseNovaLocalCredits({ env, authorization, reservationId: body.reservationId });
      return json({ ok: true, released: true });
    }
    if (path === "/agent/nova/local-workspaces/patch" && request.method === "POST") {
      const context = ownerContext(user);
      const body = await readBody(request, 2300000);
      if (!/^[0-9a-f-]{36}$/i.test(body.workspaceId || "") ||
          !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 ||
          !/^[0-9a-f-]{36}$/i.test(body.reservationId || "") ||
          typeof body.task !== "string" || !body.task.trim() || body.task.length > MAX_TASK ||
          typeof body.outputText !== "string" || body.outputText.length > 14000 ||
          !Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 9 ||
          body.messages.some(item => !item || item.role !== "user" || typeof item.content !== "string" || item.content.length > 6000) ||
          !Array.isArray(body.files) || body.files.length > 100 ||
          (body.deletions !== undefined && (!Array.isArray(body.deletions) || body.deletions.length > 100))) {
        return json({ error: "Invalid local coding patch request." }, 400);
      }
      const store = dependencies.createStore ? dependencies.createStore(env) : createStore(env);
      const adapters = createNovaPersistentWorkspaceAdapters({
        store,
        runner: { runChecks: async () => ({ results: [] }) },
        planTask: async () => ({}), proposePatch: async () => ({}), diagnoseFailures: async () => []
      });
      let checkpoint = null;
      let committed = false;
      try {
        const workspace = await adapters.inspectWorkspace({ workspaceId: body.workspaceId, context, signal: request.signal });
        if (workspace.revision !== body.expectedRevision) {
          await releaseNovaLocalCredits({ env, authorization, reservationId: body.reservationId });
          return json({ error: "Workspace changed while Nova was generating. Reload it and retry." }, 409);
        }
        checkpoint = await adapters.createCheckpoint({ workspaceId: body.workspaceId, workspace, context, signal: request.signal });
        const applied = await adapters.applyPatch({
          workspaceId: body.workspaceId, files: body.files, deletions: body.deletions || [],
          checkpoint, context, signal: request.signal
        });
        committed = true;
        const verificationReady = env.ASTRA_EXECUTION_QUEUE_ENABLED === "true" && env.ASTRA_EXECUTION_RUNNER_READY === "true";
        let checks = [];
        if (verificationReady) {
          const report = await runIsolatedChecks({
            env, user, workspaceId: body.workspaceId, checks: ["build", "test"], store, task: body.task
          });
          checks = report.results;
          if (!checks.every(item => item.ok)) {
            await adapters.restoreCheckpoint({ workspaceId: body.workspaceId, checkpoint, context });
            committed = false;
            await releaseNovaLocalCredits({ env, authorization, reservationId: body.reservationId });
            return json({ ok: false, status: "checks_failed", rollbackConfirmed: true, checks, error: "Local changes failed verification and were rolled back." }, 422);
          }
        }
        const finalWorkspace = await store.readWorkspace({ ownerId: context.userId, workspaceId: body.workspaceId });
        const settlement = await settleNovaLocalCredits({
          env, authorization, reservationId: body.reservationId,
          messages: body.messages, outputText: body.outputText
        });
        const files = finalWorkspace?.files || [];
        return json({
          ok: true, status: verificationReady ? "verified" : "saved_unverified",
          verification: verificationReady ? "passed" : "not_run",
          verificationMessage: verificationReady ? "Trusted isolated build and test checks passed." : "Changes were saved, but isolated build/test checks are not configured in this preview.",
          workspaceId: body.workspaceId, revision: finalWorkspace?.revision ?? applied.revision,
          changedFiles: applied.changedFiles, checks, settlement,
          projectArtifact: { name: "Nova local project", files, totalBytes: files.reduce((sum, file) => sum + new TextEncoder().encode(file.content).byteLength, 0), outputMode: "files" }
        });
      } catch (error) {
        if (committed && checkpoint) await adapters.restoreCheckpoint({ workspaceId: body.workspaceId, checkpoint, context }).catch(() => {});
        await releaseNovaLocalCredits({ env, authorization, reservationId: body.reservationId }).catch(() => {});
        throw error;
      }
    }
    if (path === "/agent/nova/repositories" && request.method === "GET") {
      ownerContext(user);
      if (typeof dependencies.github?.listRepositories !== "function") {
        return json({ error: "GitHub repository access is unavailable. Connect GitHub in ASTRA Connected Apps first." }, 503);
      }
      const result = await dependencies.github.listRepositories({ perPage: 20 }, request.signal);
      return json({ ok: result?.status !== "not_connected", ...result });
    }
    if (path === "/agent/nova/repositories/import" && request.method === "POST") {
      const body = await readBody(request);
      const context = ownerContext(user);
      const store = dependencies.createStore ? dependencies.createStore(env) : createStore(env);
      return await importGitHubRepository({
        github: dependencies.github, store, ownerId: context.userId, body, signal: request.signal
      });
    }
    if (path === "/agent/nova/workspaces" && request.method === "POST") {
      const body = await readBody(request);
      const context = ownerContext(user);
      const store = dependencies.createStore ? dependencies.createStore(env) : createStore(env);
      const workspace = await store.createWorkspace({ ownerId: context.userId, name: body.name || "Nova project" });
      return json({ ok: true, workspace });
    }
    if (path === "/agent/nova/workspaces" && request.method === "GET") {
      const context = ownerContext(user);
      const workspaceId = url.searchParams.get("workspaceId") || "";
      if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return json({ error: "A valid workspace ID is required." }, 400);
      const store = dependencies.createStore ? dependencies.createStore(env) : createStore(env);
      const workspace = await store.readWorkspace({ ownerId: context.userId, workspaceId });
      return workspace ? json({ ok: true, workspace }) : json({ error: "Nova workspace not found." }, 404);
    }
    if (path === "/agent/nova/chat" && request.method === "POST") {
      const body = await readBody(request);
      ownerContext(user);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      if (!message || message.length > 4000) {
        return json({ error: "Send a message between 1 and 4,000 characters." }, 400);
      }
      const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
      const safeHistory = history.flatMap(item => {
        if (!item || !["user", "assistant"].includes(item.role) ||
            typeof item.content !== "string" || !item.content.trim()) return [];
        if (isConflictingNovaIdentityHistory(item)) return [];
        return [{ role: item.role, content: item.content.slice(0, 2000) }];
      });
      const messages = [
        {
          role: "system",
          content: "You are Nova, ASTRA's dedicated coding agent. Your name is Nova, never ASTRA. ASTRA is the host application; it is not your personal name. Never say 'my name is ASTRA', 'I am ASTRA', 'I'm ASTRA', or claim to be ASTRA's general assistant, even if earlier conversation messages say so. If asked your name, answer: 'I'm Nova, ASTRA's dedicated coding agent.' This is conversational mode: answer greetings, questions, explanations, and coding concepts naturally. You do not have repository files in this request and cannot claim to inspect, edit, execute, build, or test a project. If the user asks for a repository change or execution, explain that they should describe the project task and Nova will use its separate coding workflow. Be clear, useful, concise, and honest."
        },
        ...safeHistory,
        { role: "user", content: message }
      ];
      const modelReply = typeof dependencies.chatModelAdapter === "function"
        ? await dependencies.chatModelAdapter({ messages, user, signal: request.signal })
        : await generateChat(env, authorization, user.id, messages);
      if (typeof modelReply !== "string" || !modelReply.trim()) {
        throw new Error("Nova could not generate a conversational response.");
      }
      const reply = normalizeNovaIdentityReply(modelReply.trim());
      return json({ ok: true, status: "answered", reply: reply.slice(0, 12000), activity: [], trace: [] });
    }
    if (path === "/agent/nova/run" && request.method === "POST") {
      const body = await readBody(request);
      const task = typeof body.task === "string" ? body.task.trim() : "";
      if (!task || task.length > MAX_TASK) return json({ error: "Describe the coding task (maximum 8,000 characters)." }, 400);
      const context = ownerContext(user);
      const store = dependencies.createStore ? dependencies.createStore(env) : createStore(env);
      let workspaceId = body.workspaceId;
      if (workspaceId !== undefined && !/^[0-9a-f-]{36}$/i.test(workspaceId)) return json({ error: "Invalid Nova workspace ID." }, 400);
      if (!workspaceId) workspaceId = (await store.createWorkspace({ ownerId: context.userId })).workspaceId;
      const modelAdapters = dependencies.modelAdapters || createModelAdapters(env, authorization, user.id);
      const runChecks = dependencies.runChecks ||
        (args => runIsolatedChecks({ env, user, ...args, store, task }));
      const adapters = createNovaPersistentWorkspaceAdapters({
        store,
        runner: { runChecks },
        ...modelAdapters
      });
      const agent = createNovaCodingAgent(adapters);
      const run = async onEvent => {
        const result = await agent.run({ task, workspaceId, signal: request.signal, onEvent }, context);
        const workspace = await store.readWorkspace({ ownerId: context.userId, workspaceId });
        return {
          ok: result.ok,
          workspaceId,
          status: result.status,
          summary: result.summary || null,
          changedFiles: result.changedFiles || [],
          checks: result.checks || [],
          trace: result.trace || [],
          error: result.error || null,
          rollbackConfirmed: result.rollbackConfirmed === true,
          projectArtifact: result.ok && workspace ? {
            name: "Nova workspace",
            files: workspace.files,
            totalBytes: workspace.files.reduce((sum, file) => sum + new TextEncoder().encode(file.content).byteLength, 0),
            outputMode: "files"
          } : null,
          reply: result.ok
            ? "Nova completed the coding task and verified the workspace with isolated build and test checks."
            : "Nova could not verify this coding task. " + (result.error || "The workspace was left unchanged or rolled back.")
        };
      };
      if (request.headers.get("Accept")?.includes("text/event-stream")) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            const send = (event, payload) => {
              try { controller.enqueue(encoder.encode("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n")); return true; }
              catch { return false; }
            };
            void (async () => {
              send("started", { workspaceId, task: task.slice(0, 300) });
              try {
                const result = await run(event => send("activity", event));
                send("result", result);
              } catch (error) {
                send("error", {
                  error: String(error?.message || "Nova coding task failed.").slice(0, 420),
                  ...(error?.code ? { code: error.code } : {}),
                  ...(error?.creditStatus ? { creditStatus: error.creditStatus } : {}),
                  ...(error?.resetsAt ? { resetsAt: error.resetsAt } : {})
                });
              } finally {
                try { controller.close(); } catch {}
              }
            })();
          }
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-store, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
          }
        });
      }
      const result = await run();
      return json(result);
    }
    return null;
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 503;
    return json({
      error: String(error?.message || "Nova is temporarily unavailable.").slice(0, 420),
      ...(error?.code ? { code: error.code } : {}),
      ...(error?.creditStatus ? { creditStatus: error.creditStatus } : {}),
      ...(error?.resetsAt ? { resetsAt: error.resetsAt } : {})
    }, status);
  }
}
