const DEFAULTS = Object.freeze({
  runtime: "nodejs",
  cpu: "500m",
  memory: 512,
  disk: 256,
  ttl_seconds: 600,
  idle_timeout: 300,
  network: "none",
  sandbox_class: "auto",
  read_only_root: true,
  pids_limit: 64,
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
      const files = options.files ?? [];
      if (!Array.isArray(files) || files.length > 200) throw new TypeError("RunR source must contain at most 200 files.");
      let totalBytes = 0;
      for (const file of files) {
        if (!file || typeof file.path !== "string" || !file.path.startsWith("/workspace/") ||
            typeof file.content_base64 !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content_base64)) {
          throw new TypeError("RunR source file is invalid.");
        }
        totalBytes += Math.floor(file.content_base64.length * 3 / 4);
      }
      if (totalBytes > 10 * 1024 * 1024) throw new TypeError("RunR source exceeds its 10 MiB upload limit.");
      const body = { ...DEFAULTS, ...options, files };
      if (body.network !== "none" || body.read_only_root !== true || body.pids_limit > 64 ||
          body.ttl_seconds > 900 || body.cpu !== "500m" || body.memory > 1024 ||
          body.sandbox_class === "runc") {
        throw new TypeError("RunR sandbox settings exceed ASTRA's approved isolation profile.");
      }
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
          !/^\/workspace\/(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_.@+/-]+$/.test(path) ||
          typeof contentBase64 !== "string" ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) {
        throw new TypeError("Invalid RunR workspace file.");
      }
      return request("/sandboxes/" + encodeURIComponent(sandboxId) + "/files/content?path=" + encodeURIComponent(path), {
        method: "PUT", body: { content_base64: contentBase64, mode: "0644" }
      });
    },
    async listFiles(sandboxId, path = "/workspace") {
      if (!SANDBOX_ID.test(sandboxId || "") || path !== "/workspace") throw new TypeError("Invalid RunR workspace path.");
      return request("/sandboxes/" + encodeURIComponent(sandboxId) + "/files?path=" + encodeURIComponent(path));
    },
    async readFile(sandboxId, path) {
      if (!SANDBOX_ID.test(sandboxId || "") || typeof path !== "string" ||
          !/^\/workspace\/(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_.@+/-]+$/.test(path)) {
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
