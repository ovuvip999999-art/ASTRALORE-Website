/**
 * NOVA ACS-011 JavaScript/D1 compatibility port for ASTRA preview.
 * The original Python + SQLite + threading implementation is preserved.
 * Only deterministic registered computations enter this engine; LLM replies never do.
 */
const VERSION = "acs-011-js-port-v1";
const MIN_COST = 50_000;
const LOOKUP_PRIOR = 3_000_000;
const WRITE_PRIOR = 7_000_000;
const HORIZON = 8;
const ADMISSION_MARGIN = 0.20;
const PROBE_MARGIN = 1.15;
const CAPACITY = 256;
const controllers = new Map();

const diagnosticsTemplate = () => ({
  requests: 0, computations: 0, session_hits: 0, persistent_hits: 0,
  persistent_misses: 0, persistent_probes: 0, persistent_probe_skips: 0,
  persistent_admissions: 0, admission_skips: 0, candidate_misses: 0,
  history_first_seen: 0, history_recurrences: 0, history_updates: 0,
  recurrence_probes: 0, recurrence_probe_misses: 0, evictions: 0,
  key_generation_ns: 0, candidate_lookup_ns: 0, history_lookup_update_ns: 0,
  persistent_lookup_ns: 0, persistent_write_ns: 0, compute_ns: 0,
  low_cost_bypass_requests: 0, session_only_requests: 0, storage_initializations: 0
});

function stateFor(id) {
  if (!controllers.has(id)) controllers.set(id, {
    candidates: new Map(), persisted: new Set(), computeNs: 0,
    lookupNs: LOOKUP_PRIOR, writeNs: WRITE_PRIOR, schemaReady: false,
    diagnostics: diagnosticsTemplate()
  });
  return controllers.get(id);
}

function modeFor(s) {
  if (s.computeNs <= 0 || s.computeNs < MIN_COST) return "direct";
  const threshold = Math.max(
    s.lookupNs * PROBE_MARGIN,
    s.lookupNs + s.writeNs * (1 + ADMISSION_MARGIN) / HORIZON
  );
  return s.computeNs >= threshold ? "persistent" : "session";
}

function updateEstimate(oldValue, newValue) {
  return oldValue <= 0 ? newValue : 0.8 * oldValue + 0.2 * newValue;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}

async function keyFor(id, inputs) {
  const text = JSON.stringify(canonical({ algorithm_id: id, version: VERSION, inputs }));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
}

function primeCount(limit) {
  if (!Number.isInteger(limit) || limit < 0 || limit > 120000) {
    throw new RangeError("prime_count limit must be from 0 to 120000.");
  }
  const marked = new Uint8Array(limit + 1);
  let count = 0;
  for (let n = 2; n <= limit; n++) {
    if (marked[n]) continue;
    count++;
    if (n * n <= limit) for (let j = n * n; j <= limit; j += n) marked[j] = 1;
  }
  return count;
}

function compute(id, inputs) {
  if (id === "sum_squares") return inputs.reduce((sum, n) => sum + n * n, 0);
  if (id === "prime_count") return primeCount(inputs);
  throw new Error("Unregistered NOVA algorithm.");
}

export function parseNovaCommand(message) {
  const text = String(message || "").trim();
  if (!/^NOVA\s*:/i.test(text)) return null;
  const command = text.replace(/^NOVA\s*:\s*/i, "").trim();
  if (/^(help|\?)$/i.test(command)) return { type: "help" };
  if (/^status$/i.test(command)) return { type: "status" };

  const sum = command.match(/^sum[_ -]?squares\s+(.+)$/i);
  if (sum) {
    let inputs;
    try { inputs = JSON.parse(sum[1]); }
    catch { throw new TypeError("Use: NOVA: sum_squares [1,2,3]"); }
    if (!Array.isArray(inputs) || inputs.length > 2000 ||
        !inputs.every(n => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1e9)) {
      throw new TypeError("sum_squares accepts up to 2000 finite numbers (absolute value at most 1e9).");
    }
    return { type: "compute", algorithmId: "sum_squares", inputs };
  }

  const prime = command.match(/^prime[_ -]?count\s+(\d+)$/i);
  if (prime) {
    const limit = Number(prime[1]);
    if (!Number.isSafeInteger(limit) || limit > 120000) throw new RangeError("prime_count limit must be from 0 to 120000.");
    return { type: "compute", algorithmId: "prime_count", inputs: limit };
  }
  throw new TypeError("Unknown NOVA command. Send NOVA: help.");
}

async function ensureSchema(env, s) {
  if (s.schemaReady) return;
  if (!env.NOVA_DB) throw new Error("Preview D1 binding NOVA_DB is missing.");
  await env.NOVA_DB.prepare("CREATE TABLE IF NOT EXISTS nova_acs011_results (cache_key TEXT PRIMARY KEY, algorithm_id TEXT NOT NULL, algorithm_version TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL)").run();
  await env.NOVA_DB.prepare("CREATE TABLE IF NOT EXISTS nova_acs011_history (cache_key TEXT PRIMARY KEY, seen_count INTEGER NOT NULL CHECK(seen_count >= 1))").run();
  s.schemaReady = true;
  s.diagnostics.storage_initializations++;
}

async function verifiedCompute(id, inputs) {
  const started = performance.now();
  const result = compute(id, inputs);
  const reference = compute(id, inputs);
  const elapsedNs = Math.max(1, Math.round((performance.now() - started) * 1e6));
  if (JSON.stringify(result) !== JSON.stringify(reference)) throw new Error("NOVA verification failed; result not cached.");
  return { result, elapsedNs };
}

function remember(s, key, result) {
  s.candidates.delete(key);
  s.candidates.set(key, result);
  while (s.candidates.size > CAPACITY) {
    s.candidates.delete(s.candidates.keys().next().value);
    s.diagnostics.evictions++;
  }
}

function diagnosticsFor(s) {
  const threshold = Math.max(s.lookupNs * PROBE_MARGIN, s.lookupNs + s.writeNs * (1 + ADMISSION_MARGIN) / HORIZON);
  return {
    ...s.diagnostics,
    candidate_entries: s.candidates.size,
    persisted_keys: s.persisted.size,
    estimated_compute_cost_ns: Math.round(s.computeNs),
    estimated_lookup_cost_ns: Math.round(s.lookupNs),
    estimated_write_cost_ns: Math.round(s.writeNs),
    minimum_compute_cost_ns: MIN_COST,
    persistent_mode_threshold_ns: Math.round(threshold),
    execution_mode: modeFor(s),
    storage_initialized: s.schemaReady
  };
}

async function runAdaptive(id, inputs, env) {
  const s = stateFor(id);
  const d = s.diagnostics;
  d.requests++;
  const mode = modeFor(s);

  if (mode === "direct") {
    const computed = await verifiedCompute(id, inputs);
    d.compute_ns += computed.elapsedNs;
    d.computations++;
    d.low_cost_bypass_requests++;
    s.computeNs = Math.max(s.computeNs, computed.elapsedNs);
    return { algorithmId: id, version: VERSION, key: null, result: computed.result, strategy: "recompute", diagnostics: diagnosticsFor(s) };
  }

  if (mode === "persistent") await ensureSchema(env, s);
  if (mode === "session") d.session_only_requests++;

  const keyStart = performance.now();
  const key = await keyFor(id, inputs);
  d.key_generation_ns += Math.max(1, Math.round((performance.now() - keyStart) * 1e6));
  const lookupStart = performance.now();

  if (s.candidates.has(key)) {
    const result = s.candidates.get(key);
    s.candidates.delete(key);
    s.candidates.set(key, result);
    d.candidate_lookup_ns += Math.max(1, Math.round((performance.now() - lookupStart) * 1e6));
    d.session_hits++;
    if (mode === "session") d.admission_skips++;
    else if (!s.persisted.has(key)) {
      const saving = HORIZON * Math.max(0, s.computeNs - s.lookupNs);
      if (saving > s.writeNs * (1 + ADMISSION_MARGIN)) {
        const writeStart = performance.now();
        await env.NOVA_DB.prepare("INSERT OR REPLACE INTO nova_acs011_results (cache_key, algorithm_id, algorithm_version, result_json, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(key, id, VERSION, JSON.stringify(result), new Date().toISOString()).run();
        const elapsed = Math.max(1, Math.round((performance.now() - writeStart) * 1e6));
        d.persistent_write_ns += elapsed;
        d.persistent_admissions++;
        s.writeNs = updateEstimate(s.writeNs, elapsed);
        s.persisted.add(key);
      } else d.admission_skips++;
    }
    return { algorithmId: id, version: VERSION, key, result, strategy: "session_reuse", diagnostics: diagnosticsFor(s) };
  }

  d.candidate_lookup_ns += Math.max(1, Math.round((performance.now() - lookupStart) * 1e6));
  d.candidate_misses++;

  if (mode === "session") {
    d.persistent_probe_skips++;
    const computed = await verifiedCompute(id, inputs);
    d.compute_ns += computed.elapsedNs;
    d.computations++;
    s.computeNs = updateEstimate(s.computeNs, computed.elapsedNs);
    remember(s, key, computed.result);
    return { algorithmId: id, version: VERSION, key, result: computed.result, strategy: "recompute", diagnostics: diagnosticsFor(s) };
  }

  const historyStart = performance.now();
  const history = await env.NOVA_DB.batch([
    env.NOVA_DB.prepare("SELECT seen_count FROM nova_acs011_history WHERE cache_key = ?").bind(key),
    env.NOVA_DB.prepare("INSERT INTO nova_acs011_history (cache_key, seen_count) VALUES (?, 1) ON CONFLICT(cache_key) DO UPDATE SET seen_count = seen_count + 1").bind(key)
  ]);
  const prior = Number(history?.[0]?.results?.[0]?.seen_count || 0);
  d.history_lookup_update_ns += Math.max(1, Math.round((performance.now() - historyStart) * 1e6));
  d.history_updates++;
  if (prior) d.history_recurrences++;
  else d.history_first_seen++;

  if (prior > 0 && s.computeNs > s.lookupNs * PROBE_MARGIN) {
    d.persistent_probes++;
    d.recurrence_probes++;
    const probeStart = performance.now();
    const cached = await env.NOVA_DB.prepare("SELECT result_json FROM nova_acs011_results WHERE cache_key = ?").bind(key).first();
    const elapsed = Math.max(1, Math.round((performance.now() - probeStart) * 1e6));
    d.persistent_lookup_ns += elapsed;
    s.lookupNs = updateEstimate(s.lookupNs, elapsed);
    if (cached) {
      const result = JSON.parse(cached.result_json);
      d.persistent_hits++;
      s.persisted.add(key);
      remember(s, key, result);
      return { algorithmId: id, version: VERSION, key, result, strategy: "persistent_reuse", diagnostics: diagnosticsFor(s) };
    }
    d.persistent_misses++;
    d.recurrence_probe_misses++;
  } else d.persistent_probe_skips++;

  const computed = await verifiedCompute(id, inputs);
  d.compute_ns += computed.elapsedNs;
  d.computations++;
  s.computeNs = updateEstimate(s.computeNs, computed.elapsedNs);
  remember(s, key, computed.result);
  return { algorithmId: id, version: VERSION, key, result: computed.result, strategy: "recompute", diagnostics: diagnosticsFor(s) };
}

export function getNovaDiagnostics() {
  return Object.fromEntries(Array.from(controllers, ([id, s]) => [id, diagnosticsFor(s)]));
}

export async function runNovaCommand(message, env) {
  const parsed = parseNovaCommand(message);
  if (!parsed) return null;
  if (parsed.type === "help") return {
    reply: "NOVA ACS-011 commands:\n• NOVA: sum_squares [1,2,3]\n• NOVA: prime_count 10000\n• NOVA: status\n\nOnly deterministic registered computations use NOVA. Generative AI replies are never cached.",
    metadata: { command: "help", engine: "ACS-011 JavaScript/D1 compatibility port" }
  };
  if (parsed.type === "status") {
    const diagnostics = getNovaDiagnostics();
    return { reply: "NOVA ACS-011 diagnostics (this Worker isolate):\n" + (Object.keys(diagnostics).length ? JSON.stringify(diagnostics, null, 2) : "No NOVA computation has run in this isolate yet."), metadata: { command: "status", diagnostics } };
  }
  const report = await runAdaptive(parsed.algorithmId, parsed.inputs, env);
  return {
    reply: "NOVA / ACS-011\nAlgorithm: " + report.algorithmId + "\nVersion: " + report.version +
      "\nStrategy: " + report.strategy + "\nResult: " + JSON.stringify(report.result) +
      "\n\nRepeat the command to test recurrence-aware reuse. Send NOVA: status for diagnostics.",
    metadata: report
  };
}
