import { normalizeExecutionDiagnostics } from "./execution-diagnostics.mjs";

const MAX_FILES = 5000;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const ALLOWED_CHECKS = new Set(["typecheck", "lint", "test", "build", "security"]);
const FORBIDDEN_SEGMENTS = new Set([".git", "node_modules", ".next", "dist", "coverage"]);

function ownerIdFrom(context) {
  const value = context?.userId;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) {
    throw new TypeError("Nova requires an authenticated workspace owner.");
  }
  return value;
}

function safePath(value) {
  if (typeof value !== "string" || !value || value.length > 240 ||
      value.startsWith("/") || value.includes("\\") || /[<>:"|?*\0]/.test(value)) return false;
  return value.split("/").every(part => part && part !== "." && part !== ".." &&
    !part.startsWith(".") && !FORBIDDEN_SEGMENTS.has(part.toLowerCase()));
}

function normalizeFiles(value) {
  if (!Array.isArray(value) || value.length > MAX_FILES) {
    throw new TypeError("Persistent workspace returned an invalid file manifest.");
  }
  const seen = new Set();
  let totalBytes = 0;
  const files = value.map(file => {
    if (!file || typeof file !== "object" || Array.isArray(file) ||
        Object.keys(file).some(key => !["path", "content"].includes(key)) ||
        !safePath(file.path) || typeof file.content !== "string" || file.content.includes("\0")) {
      throw new TypeError("Persistent workspace contains an unsafe file.");
    }
    const key = file.path.toLowerCase();
    if (seen.has(key)) throw new TypeError("Persistent workspace contains duplicate paths.");
    seen.add(key);
    const size = new TextEncoder().encode(file.content).byteLength;
    if (size > MAX_FILE_BYTES) throw new TypeError("Persistent workspace file exceeds the size limit.");
    totalBytes += size;
    if (totalBytes > MAX_TOTAL_BYTES) throw new TypeError("Persistent workspace exceeds the total size limit.");
    return Object.freeze({ path: file.path, content: file.content });
  });
  return Object.freeze(files);
}

function normalizeChecks(checks) {
  if (!Array.isArray(checks) || !checks.length || checks.length > ALLOWED_CHECKS.size ||
      checks.some(check => !ALLOWED_CHECKS.has(check)) || new Set(checks).size !== checks.length) {
    throw new TypeError("Nova requested an unsupported verification plan.");
  }
  return [...checks];
}

/**
 * Creates owner-scoped Nova adapters over an application's durable workspace
 * store and trusted execution service. The store must implement atomic
 * revision-checked writes and owner-scoped checkpoints. The runner must map
 * allowlisted check names to fixed commands; it must never execute model text.
 */
export function createNovaPersistentWorkspaceAdapters({
  store,
  runner,
  planTask,
  proposePatch,
  diagnoseFailures
} = {}) {
  for (const [name, fn] of Object.entries({
    "store.readWorkspace": store?.readWorkspace,
    "store.writeWorkspace": store?.writeWorkspace,
    "store.createCheckpoint": store?.createCheckpoint,
    "store.restoreCheckpoint": store?.restoreCheckpoint,
    "runner.runChecks": runner?.runChecks,
    planTask, proposePatch, diagnoseFailures
  })) {
    if (typeof fn !== "function") throw new TypeError("Missing Nova integration dependency: " + name);
  }

  async function readOwnedWorkspace(workspaceId, context, signal) {
    const ownerId = ownerIdFrom(context);
    const record = await store.readWorkspace({ ownerId, workspaceId, signal });
    if (!record || record.workspaceId !== workspaceId || record.ownerId !== ownerId ||
        !Number.isSafeInteger(record.revision) || record.revision < 0) {
      throw new Error("Workspace was not found or is not owned by the authenticated account.");
    }
    return {
      ownerId,
      revision: record.revision,
      files: normalizeFiles(record.files)
    };
  }

  return Object.freeze({
    async inspectWorkspace({ workspaceId, context, signal }) {
      const record = await readOwnedWorkspace(workspaceId, context, signal);
      return { workspaceId, revision: record.revision, files: record.files };
    },

    async planTask(args) {
      ownerIdFrom(args.context);
      return planTask(args);
    },

    async proposePatch(args) {
      ownerIdFrom(args.context);
      return proposePatch(args);
    },

    async diagnoseFailures(args) {
      ownerIdFrom(args.context);
      return diagnoseFailures(args);
    },

    async createCheckpoint({ workspaceId, workspace, context, signal }) {
      const ownerId = ownerIdFrom(context);
      if (!workspace || workspace.workspaceId !== workspaceId ||
          !Number.isSafeInteger(workspace.revision)) {
        throw new TypeError("Nova cannot checkpoint an invalid workspace snapshot.");
      }
      const checkpoint = await store.createCheckpoint({
        ownerId, workspaceId, expectedRevision: workspace.revision, signal
      });
      if (!checkpoint || typeof checkpoint.checkpointId !== "string" ||
          checkpoint.checkpointId.length < 8 || checkpoint.checkpointId.length > 160) {
        throw new Error("Persistent workspace did not create a valid checkpoint.");
      }
      return Object.freeze({ checkpointId: checkpoint.checkpointId, ownerId, workspaceId });
    },

    async applyPatch({ workspaceId, files, deletions, context, signal }) {
      const ownerId = ownerIdFrom(context);
      const current = await readOwnedWorkspace(workspaceId, context, signal);
      const incoming = normalizeFiles(files);
      const removed = Array.isArray(deletions) ? deletions : [];
      if (removed.some(path => !safePath(path)) ||
          new Set(removed.map(path => path.toLowerCase())).size !== removed.length) {
        throw new TypeError("Nova requested an unsafe workspace deletion.");
      }
      const next = new Map(current.files.map(file => [file.path.toLowerCase(), file]));
      const names = new Map(current.files.map(file => [file.path.toLowerCase(), file.path]));
      for (const path of removed) {
        next.delete(path.toLowerCase());
        names.delete(path.toLowerCase());
      }
      for (const file of incoming) {
        next.set(file.path.toLowerCase(), file);
        names.set(file.path.toLowerCase(), file.path);
      }
      const nextFiles = normalizeFiles([...next.values()]);
      const changedFiles = [...incoming.map(file => file.path), ...removed];
      const write = await store.writeWorkspace({
        ownerId, workspaceId, expectedRevision: current.revision,
        files: nextFiles, signal
      });
      if (!write || write.ok !== true || !Number.isSafeInteger(write.revision) ||
          write.revision <= current.revision) {
        throw new Error("Workspace changed concurrently; Nova's patch was not committed.");
      }
      return { ok: true, changedFiles, revision: write.revision };
    },

    async runChecks({ workspaceId, checks, context, signal }) {
      const ownerId = ownerIdFrom(context);
      const safeChecks = normalizeChecks(checks);
      const report = await runner.runChecks({ ownerId, workspaceId, checks: safeChecks, signal });
      if (!report || !Array.isArray(report.results) || report.results.length !== safeChecks.length ||
          report.results.some(item => !item || !safeChecks.includes(item.check) ||
            typeof item.ok !== "boolean") ||
          new Set(report.results.map(item => item.check)).size !== safeChecks.length) {
        throw new Error("Trusted execution service returned an invalid verification report.");
      }
      return {
        results: report.results.map(item => ({
          check: item.check,
          ok: item.ok,
          summary: typeof item.summary === "string" ? item.summary.slice(0, 2000) : "",
          ...(normalizeExecutionDiagnostics(item.diagnostics) ? { diagnostics: normalizeExecutionDiagnostics(item.diagnostics) } : {})
        }))
      };
    },

    async restoreCheckpoint({ workspaceId, checkpoint, context, signal }) {
      const ownerId = ownerIdFrom(context);
      if (!checkpoint || checkpoint.ownerId !== ownerId ||
          checkpoint.workspaceId !== workspaceId || typeof checkpoint.checkpointId !== "string") {
        throw new Error("Nova checkpoint ownership validation failed.");
      }
      const restored = await store.restoreCheckpoint({
        ownerId, workspaceId, checkpointId: checkpoint.checkpointId, signal
      });
      if (restored !== true) throw new Error("Persistent workspace rollback was not confirmed.");
      return true;
    }
  });
}

export const NOVA_PERSISTENT_WORKSPACE_LIMITS = Object.freeze({
  maxFiles: MAX_FILES,
  maxFileBytes: MAX_FILE_BYTES,
  maxTotalBytes: MAX_TOTAL_BYTES,
  allowedChecks: Object.freeze([...ALLOWED_CHECKS])
});
