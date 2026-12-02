const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TERMINAL = new Set(["succeeded", "failed", "cancelled", "canceled", "expired"]);
const ACTIVE = new Set([
  "queued", "pending", "waiting", "waiting_for_worker", "worker_offline",
  "offline", "claimed", "reserved", "starting", "running", "processing", "retrying"
]);

function safeAssetUrl(value) {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function normalizedStatus(payload) {
  const value = typeof payload?.status === "string"
    ? payload.status
    : typeof payload?.job?.status === "string" ? payload.job.status : "";
  return value.trim().toLowerCase();
}

export function createQueueClient({ apiUrl, getAccessToken, fetchImpl = globalThis.fetch }) {
  if (typeof apiUrl !== "string" || !apiUrl.trim()) throw new TypeError("ASTRA API URL is required.");
  if (typeof getAccessToken !== "function") throw new TypeError("An authenticated session provider is required.");
  if (typeof fetchImpl !== "function") throw new TypeError("Fetch is unavailable.");

  const endpoint = apiUrl.trim();

  async function request(action, { signal } = {}) {
    if (!action || typeof action !== "object" || Array.isArray(action)) throw new TypeError("Invalid queue action.");
    const token = await getAccessToken();
    if (typeof token !== "string" || !token.trim()) throw new Error("Your ASTRA session expired. Sign in again.");

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token.trim()
      },
      body: JSON.stringify({ queueAction: action }),
      signal
    });
    const raw = await response.text();
    if (new TextEncoder().encode(raw).length > 65536) throw new Error("ASTRA returned an oversized queue response.");
    let payload = {};
    try { payload = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error("ASTRA returned an invalid queue response."); }
    if (!response.ok) {
      const message = typeof payload.error === "string" ? payload.error.slice(0, 240) : "ASTRA's queue is unavailable.";
      throw new Error(message);
    }
    return payload;
  }

  async function getStatus(jobId, options) {
    if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) throw new TypeError("Invalid ASTRA job ID.");
    return request({ operation: "status", jobId: jobId.toLowerCase() }, options);
  }

  async function cancel(jobId, options) {
    if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) throw new TypeError("Invalid ASTRA job ID.");
    return request({ operation: "cancel", jobId: jobId.toLowerCase() }, options);
  }

  async function getAssetUrl(jobId, options) {
    if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) throw new TypeError("Invalid ASTRA job ID.");
    const payload = await request({ operation: "asset-url", jobId: jobId.toLowerCase() }, options);
    const url = safeAssetUrl(payload.asset_url || payload.signed_url || payload.url);
    if (!url) throw new Error("ASTRA did not return a valid private asset URL.");
    const mimeType = typeof payload.mime_type === "string" ? payload.mime_type : "image/png";
    if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
      throw new Error("ASTRA returned an unsupported image type.");
    }
    return { url, mimeType };
  }

  async function waitForCompletion(jobId, {
    signal,
    pollIntervalMs = 2500,
    timeoutMs = 10 * 60 * 1000,
    onUpdate = () => {}
  } = {}) {
    if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 1000 || pollIntervalMs > 30000) {
      throw new TypeError("Queue polling interval must be between 1 and 30 seconds.");
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30 * 60 * 1000) {
      throw new TypeError("Queue timeout must be between 1 and 30 minutes.");
    }
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (signal?.aborted) throw new DOMException("Queue tracking cancelled.", "AbortError");
      const payload = await getStatus(jobId, { signal });
      const status = normalizedStatus(payload);
      if (!ACTIVE.has(status) && !TERMINAL.has(status)) {
        throw new Error("ASTRA returned an unknown generation status.");
      }
      onUpdate(status, payload);
      if (status === "succeeded") {
        const asset = await getAssetUrl(jobId, { signal });
        return { status, asset, job: payload.job || payload };
      }
      if (TERMINAL.has(status)) {
        const message = typeof payload.error === "string" ? payload.error : "The generation job did not complete.";
        throw new Error(message.slice(0, 240));
      }
      await new Promise((resolve, reject) => {
        const finish = () => {
          if (signal) signal.removeEventListener("abort", abort);
          resolve();
        };
        const abort = () => {
          clearTimeout(timer);
          if (signal) signal.removeEventListener("abort", abort);
          reject(new DOMException("Queue tracking cancelled.", "AbortError"));
        };
        const timer = setTimeout(finish, pollIntervalMs);
        if (signal) {
          if (signal.aborted) abort();
          else signal.addEventListener("abort", abort, { once: true });
        }
      });
    }
    throw new Error("ASTRA is still processing this request. Check the conversation again later.");
  }

  return Object.freeze({ request, getStatus, cancel, getAssetUrl, waitForCompletion });
}
