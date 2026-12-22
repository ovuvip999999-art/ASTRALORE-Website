import { RUNNER_RUNTIME_LIMITS } from "./runner-runtime-contract.mjs";

const DEFAULTS = Object.freeze({
  runtime: "nodejs",
  version: "22",
  cpu: "500m",
  memory: RUNNER_RUNTIME_LIMITS.memoryMiB,
  disk: 256,
  ttl_seconds: 600,
  idle_timeout: 300,
  network: "none",
  sandbox_class: "auto",
  read_only_root: true,
  pids_limit: RUNNER_RUNTIME_LIMITS.processLimit,
  wait: true
});
const TENANT_ID = /^[A-Za-z0-9_-]{1,100}$/;
const SANDBOX_ID = /^[A-Za-z0-9-]{8,100}$/;

function configuration(env) {
  const apiUrl = String(env?.ASTRA_RUNR_API_URL || "").replace(/\/+$/, "");
  const apiKey = env?.ASTRA_RUNR_API_KEY;
  if (!/^https:\/\//i.test(apiUrl) || typeof apiKey !== "string" || apiKey.length < 32) {
    throw new Error("RunR execution provider is not configured.");
  }
  return { apiUrl: apiUrl.endsWith("/api") ? apiUrl : apiUrl + "/api", apiKey };
}

function validateTenantId(value) {
  if (typeof value !== "string" || !TENANT_ID.test(value)) {
    throw new TypeError("A trusted RunR tenant ID is required for every execution.");
  }
  return value;
}

async function responseData(response) {
  const raw = await response.text();
  let parsed = null;
  if (raw) {
    try { parsed = JSON.parse(raw); }
    catch { throw Object.assign(new Error("RunR returned an invalid response."), { code: "RUNR_INVALID_RESPONSE", retryable: response.status >= 500 }); }
  }
  if (!response.ok) {
    const error = new Error("RunR sandbox request failed (HTTP " + response.status + ").");
    error.code = response.status === 429 ? "RUNR_RATE_LIMITED" : response.status >= 500 ? "RUNR_UNAVAILABLE" : "RUNR_REQUEST_REJECTED";
    error.retryable = response.status === 429 || response.status >= 500;
    error.httpStatus = response.status;
    throw error;
  }
  return parsed?.data ?? parsed;
}


export async function resolveAstraRunrTenantId(env, userId, fetchImpl = fetch) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(userId || "")) throw new TypeError("Invalid ASTRA account ID for RunR tenant lookup.");
  const baseUrl = String(env?.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\//i.test(baseUrl) || typeof serviceKey !== "string" || serviceKey.length < 32) {
    throw new Error("ASTRA RunR tenant mapping storage is not configured.");
  }
  const params = new URLSearchParams({
    select: "runr_tenant_id,status",
    user_id: "eq." + userId,
    limit: "1"
  });
  const response = await fetchImpl(baseUrl + "/rest/v1/astra_runr_tenant_map?" + params.toString(), {
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      Accept: "application/json"
    },
    redirect: "error"
  });
  if (!response.ok) {
    const error = new Error("ASTRA RunR tenant mapping lookup failed.");
    error.code = "RUNR_TENANT_LOOKUP_FAILED";
    error.retryable = response.status >= 500 || response.status === 429;
    throw error;
  }
  const rows = await response.json();
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || row.status !== "active" || typeof row.runr_tenant_id !== "string") {
    const error = new Error("This ASTRA account does not have an active isolated execution tenant yet.");
    error.code = "RUNR_TENANT_NOT_PROVISIONED";
    error.retryable = false;
    throw error;
  }
  return validateTenantId(row.runr_tenant_id);
}

export function createRunrSandboxClient({ env, tenantId, fetchImpl = fetch } = {}) {
  const cfg = configuration(env);
  const scopedTenant = validateTenantId(tenantId);
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");

  async function request(path, { method = "GET", body, headers = {}, accept = "application/json" } = {}) {
    const url = cfg.apiUrl + path;
    const response = await fetchImpl(url, {
      method,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + cfg.apiKey,
        "X-Tenant-ID": scopedTenant,
        Accept: accept,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return responseData(response);
  }

  return Object.freeze({
    tenantId: scopedTenant,
    async createSandbox(options = {}) {
      if (!options || typeof options !== "object" || Array.isArray(options) ||
          Object.keys(options).some(key => key !== "files")) {
        throw new TypeError("RunR sandbox options are controlled by ASTRA.");
      }
      const files = options.files ?? [];
      if (!Array.isArray(files) || files.length > 200) throw new TypeError("RunR source must contain at most 200 files.");
      let totalBytes = 0;
      const safePath = /^\/workspace\/(?!\.{1,2}(?:\/|$))(?!.*\/\.{1,2}(?:\/|$))[A-Za-z0-9_.@+/-]+$/;
      const base64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
      for (const file of files) {
        if (!file || typeof file.path !== "string" || !safePath.test(file.path) ||
            typeof file.content_base64 !== "string" || !base64.test(file.content_base64)) {
          throw new TypeError("RunR source file is invalid.");
        }
        totalBytes += Math.max(0, Math.floor(file.content_base64.length * 3 / 4) - (file.content_base64.endsWith("==") ? 2 : file.content_base64.endsWith("=") ? 1 : 0));
      }
      if (totalBytes > 10 * 1024 * 1024) throw new TypeError("RunR source exceeds its 10 MiB upload limit.");
      const body = { ...DEFAULTS, files };
      return request("/sandboxes", { method: "POST", body });
    },
    async getSandbox(sandboxId) {
      if (!SANDBOX_ID.test(sandboxId || "")) throw new TypeError("Invalid RunR sandbox ID.");
      return request("/sandboxes/" + encodeURIComponent(sandboxId));
    },
    async exec(sandboxId, { cmd, cwd = "/workspace", timeout = 240 } = {}) {
      if (!SANDBOX_ID.test(sandboxId || "") || !Array.isArray(cmd) || cmd.length < 1 ||
          cmd.some(part => typeof part !== "string" || part.length > 1000) ||
          cwd !== "/workspace" || !Number.isInteger(timeout) || timeout < 1 || timeout > 240) {
        throw new TypeError("Invalid bounded RunR execution command.");
      }
      return request("/sandboxes/" + encodeURIComponent(sandboxId) + "/exec", {
        method: "POST", body: { cmd, cwd, timeout, stream: false }
      });
    },
    async writeFile(sandboxId, path, contentBase64) {
      if (!SANDBOX_ID.test(sandboxId || "") || typeof path !== "string" ||
          !/^\/workspace\/(?!\.{1,2}(?:\/|$))(?!.*\/\.{1,2}(?:\/|$))[A-Za-z0-9_.@+/-]+$/.test(path) ||
          typeof contentBase64 !== "string" ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) {
        throw new TypeError("Invalid RunR workspace file.");
      }
      return request("/sandboxes/" + encodeURIComponent(sandboxId) + "/files/content?path=" + encodeURIComponent(path), {
        method: "PUT", body: { content_base64: contentBase64, mode: "0644" }
      });
    },
    async listFiles(sandboxId, path = "/workspace") {
      if (!SANDBOX_ID.test(sandboxId || "") || typeof path !== "string" ||
          !/^\/workspace(?:\/(?!\.{1,2}(?:\/|$))(?!.*\/\.{1,2}(?:\/|$))[A-Za-z0-9_.@+/-]+)?$/.test(path)) {
        throw new TypeError("Invalid RunR workspace path.");
      }
      return request("/sandboxes/" + encodeURIComponent(sandboxId) + "/files?path=" + encodeURIComponent(path));
    },
    async readFile(sandboxId, path) {
      if (!SANDBOX_ID.test(sandboxId || "") || typeof path !== "string" ||
          !/^\/workspace\/(?!\.{1,2}(?:\/|$))(?!.*\/\.{1,2}(?:\/|$))[A-Za-z0-9_.@+/-]+$/.test(path)) {
        throw new TypeError("Invalid RunR workspace file path.");
      }
      return request("/sandboxes/" + encodeURIComponent(sandboxId) + "/files/content?path=" + encodeURIComponent(path) + "&format=json");
    },
    async deleteSandbox(sandboxId) {
      if (!SANDBOX_ID.test(sandboxId || "")) throw new TypeError("Invalid RunR sandbox ID.");
      return request("/sandboxes/" + encodeURIComponent(sandboxId), { method: "DELETE" });
    }
  });
}

export function isRunrExecutionConfigured(env) {
  try { configuration(env); return true; } catch { return false; }
}

export { DEFAULTS as ASTRA_RUNR_SANDBOX_DEFAULTS };
