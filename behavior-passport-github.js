(() => {
  "use strict";
  const API = String(window.ASTRA_API_URL || "").replace(/\/+$/, "");
  const SUPABASE_URL = window.ASTRA_SUPABASE_URL;
  const SUPABASE_KEY = window.ASTRA_SUPABASE_ANON_KEY;
  const $ = id => document.getElementById(id);
  const status = $("testRunStatus");
  const connectionStatus = $("bpGithubConnectionStatus");
  const runButton = $("runAutomatedTests");
  const connectButton = $("connectGitHubForTests");
  const disconnectButton = $("disconnectGitHubForTests");
  const results = $("testRunResults");
  if (!status || !connectionStatus || !runButton || !connectButton || !results) return;

  let client = window.ASTRASupabase || null;
  let connected = false;
  let githubLogin = "";
  let authListenerRegistered = false;
  let busy = false;
  let project = null;
  let currentRuns = [];
  const AUTO_RUN_KEY = "bp-auto-test-pending";
  const ACTIVE_RUN_KEY = "bp-active-test-request";

  function say(message, tone = "") {
    status.textContent = message;
    status.dataset.tone = tone;
  }
  function renderRuns(runs) {
    currentRuns = Array.isArray(runs) ? runs.filter(run => !githubLogin || run.actor === githubLogin) : [];
    results.innerHTML = currentRuns.length ? currentRuns.slice(0, 6).map(run => {
      const label = [run.status, run.conclusion].filter(Boolean).join(" · ");
      const href = typeof run.htmlUrl === "string" && /^https:\/\/github\.com\//.test(run.htmlUrl) ? run.htmlUrl : "";
      return '<div class="bp-agent-run"><div><b>' + escapeHtml(run.displayTitle || "Automated test run") + '</b><small>' + escapeHtml(label || "Status unavailable") + ' · ' + escapeHtml(run.createdAt || "") + '</small></div>' +
        (href ? '<a href="' + href + '" target="_blank" rel="noopener noreferrer">Open report ↗</a>' : "") + '</div>';
    }).join("") : '<div class="bp-empty-inline">No automated test runs yet.</div>';
  }
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  }
  async function sessionToken() {
    if (!client && window.supabase?.createClient && SUPABASE_URL && SUPABASE_KEY) {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
      window.ASTRASupabase = client;
    }
    if (!client?.auth?.getSession) return null;
    if (!authListenerRegistered && client.auth.onAuthStateChange) {
      authListenerRegistered = true;
      client.auth.onAuthStateChange(() => { void refreshConnection(); });
    }
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    return data.session?.access_token || null;
  }
  async function api(path, options = {}) {
    if (!API) throw new Error("ASTRA API is not configured on this preview.");
    const token = await sessionToken();
    if (!token) throw new Error("Sign in to your ASTRA account first.");
    const response = await fetch(API + path, {
      method: options.method || "GET",
      headers: {
        Authorization: "Bearer " + token,
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      cache: "no-store"
    });
    let payload = {};
    try { payload = await response.json(); } catch {}
    if (!response.ok) throw new Error(payload.error || "ASTRA could not complete the GitHub operation (" + response.status + ").");
    return payload;
  }
  function updateRunButton() {
    const hasPublicRepo = !!(project?.repositoryFullName && project?.ref);
    runButton.disabled = busy || !connected || !hasPublicRepo;
    if (!hasPublicRepo) {
      say(project?.localOnly ? "Local folder source stays in this browser. Hosted automated tests currently support public GitHub repositories." : project?.sourceLabel ? "This source is not a public GitHub repository. Hosted automated tests are unavailable for it." : "Import a public GitHub repository to enable hosted automated tests.");
    }
  }
  async function refreshRuns() {
    if (!connected) { renderRuns([]); return; }
    try {
      const payload = await api("/agent/behavior-passport/tests/runs");
      const runs = payload.runs || [];
      renderRuns(runs);
      const activeId = sessionStorage.getItem(ACTIVE_RUN_KEY);
      const activeRun = activeId ? runs.find(run => (run.displayTitle || "").includes(activeId)) : null;
      if (activeRun?.status === "completed") {
        sessionStorage.removeItem(ACTIVE_RUN_KEY);
        say("Testing finished · " + (activeRun.conclusion || "completed") + ". Open the run below for the full report.", activeRun.conclusion === "success" ? "success" : "error");
      } else if (activeRun) {
        say("Testing in progress · " + (activeRun.status || "queued") + ". ASTRA will update this status automatically.", "pending");
      }
    } catch (error) {
      if (!/Sign in to your ASTRA account/.test(error.message)) say(error.message, "error");
    }
  }
  async function refreshConnection() {
    try {
      const token = await sessionToken();
      if (!token) {
        connected = false;
        connectionStatus.textContent = "Sign in to ASTRA to connect GitHub.";
        connectButton.textContent = "Sign in to ASTRA";
        connectButton.dataset.mode = "signin";
        disconnectButton.hidden = true;
        updateRunButton();
        return;
      }
      const payload = await api("/connections/github/status");
      connected = payload.connected === true;
      githubLogin = connected ? String(payload.account?.login || "") : "";
      connectionStatus.textContent = connected
        ? "GitHub connected · " + (payload.account?.login || "account authorised")
        : "GitHub is not connected to this ASTRA account.";
      connectButton.textContent = connected ? "Reconnect GitHub" : "Connect GitHub";
      connectButton.dataset.mode = "connect";
      disconnectButton.hidden = !connected;
      updateRunButton();
      await refreshRuns();
      maybeAutoRun();
    } catch (error) {
      connected = false;
      connectionStatus.textContent = error.message || "GitHub connection status is unavailable.";
      connectButton.textContent = "Connect GitHub";
      connectButton.dataset.mode = "connect";
      disconnectButton.hidden = true;
      updateRunButton();
    }
  }
  async function connectGitHub() {
    if (connectButton.dataset.mode === "signin") {
      window.location.href = "/astra.html";
      return;
    }
    connectButton.disabled = true;
    try {
      const payload = await api("/connections/github/start?return_to=workspace", { method: "POST" });
      if (!payload.authorizationUrl || !/^https:\/\/github\.com\//.test(payload.authorizationUrl)) throw new Error("ASTRA did not return a valid GitHub authorisation link.");
      window.location.assign(payload.authorizationUrl);
    } catch (error) {
      say(error.message || "Could not start GitHub authorisation.", "error");
      connectButton.disabled = false;
    }
  }
  async function disconnectGitHub() {
    if (!window.confirm("Disconnect GitHub from this ASTRA account?")) return;
    disconnectButton.disabled = true;
    try {
      await api("/connections/github/disconnect", { method: "POST" });
      connected = false;
      say("GitHub disconnected.");
      await refreshConnection();
    } catch (error) { say(error.message, "error"); }
    finally { disconnectButton.disabled = false; }
  }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function runTests() {
    if (busy || !connected || !project?.repositoryFullName || !project?.ref) return;
    busy = true;
    runButton.disabled = true;
    runButton.textContent = "Starting test run…";
    const requestId = crypto.randomUUID();
    let dispatchedSuccessfully = false;
    sessionStorage.setItem(ACTIVE_RUN_KEY, requestId);
    const label = project.repositoryFullName + " @ " + project.ref;
    try {
      const dispatch = await api("/agent/behavior-passport/tests/dispatch", {
        method: "POST",
        body: { repository: project.repositoryFullName, ref: project.ref, requestId }
      });
      dispatchedSuccessfully = true;
      say("Test run queued for " + label + ". ASTRA is waiting for GitHub Actions…", "pending");
      let matched = null;
      for (let attempt = 0; attempt < 36; attempt++) {
        await wait(5000);
        const payload = await api("/agent/behavior-passport/tests/runs?request_id=" + encodeURIComponent(requestId));
        matched = (payload.runs || []).find(run => (run.displayTitle || "").includes(requestId)) || null;
        if (matched) {
          if (matched.status === "completed") {
            sessionStorage.removeItem(ACTIVE_RUN_KEY);
            say("Testing finished · " + (matched.conclusion || "completed") + " · " + label, matched.conclusion === "success" ? "success" : "error");
            await refreshRuns();
            break;
          }
          say("Testing in progress · " + (matched.status || "queued") + " · " + label, "pending");
        }
      }
      if (!matched) say("The run was dispatched, but GitHub has not returned its run record yet. Use Refresh status to check again.", "pending");
      else if (matched.status !== "completed") say("The test run is still active. You can leave this page; GitHub Actions will continue and the report will appear here after refresh.", "pending");
      if (matched?.htmlUrl) say((matched.conclusion ? "Testing finished · " + matched.conclusion : "Test run active") + " · " + label + " · open the run below for the full report.", matched.conclusion === "success" ? "success" : "pending");
      void dispatch;
    } catch (error) {
      if (!dispatchedSuccessfully) sessionStorage.removeItem(ACTIVE_RUN_KEY);
      say(error.message || "Automated testing could not start.", "error");
    } finally {
      busy = false;
      runButton.textContent = "Run full test suite";
      updateRunButton();
    }
  }

  function maybeAutoRun() {
    if (!connected || busy || !project?.repositoryFullName || !project?.ref) return;
    let pending;
    try { pending = JSON.parse(sessionStorage.getItem(AUTO_RUN_KEY) || "null"); } catch { sessionStorage.removeItem(AUTO_RUN_KEY); return; }
    if (!pending || pending.projectId !== project.projectId || pending.repositoryFullName !== project.repositoryFullName || pending.ref !== project.ref) return;
    sessionStorage.removeItem(AUTO_RUN_KEY);
    say("Repository imported. ASTRA is starting its automated test suite…", "pending");
    void runTests();
  }

  connectButton.addEventListener("click", connectGitHub);
  disconnectButton?.addEventListener("click", disconnectGitHub);
  runButton.addEventListener("click", runTests);
  $("refreshTestRuns")?.addEventListener("click", refreshConnection);
  window.addEventListener("behavior-passport-project", event => {
    project = event.detail || null;
    updateRunButton();
  });
  window.addEventListener("behavior-passport-source-imported", event => {
    project = event.detail || null;
    if (project?.repositoryFullName && project?.ref) {
      sessionStorage.setItem(AUTO_RUN_KEY, JSON.stringify({ projectId: project.projectId, repositoryFullName: project.repositoryFullName, ref: project.ref }));
    } else {
      sessionStorage.removeItem(AUTO_RUN_KEY);
    }
    updateRunButton();
    maybeAutoRun();
  });
  project = window.BehaviorPassportProjectContext || null;
  updateRunButton();
  window.addEventListener("astra-auth-ready", refreshConnection);
  window.addEventListener("astra-auth-changed", refreshConnection);
  refreshConnection();
  window.setInterval(() => { if (connected && !busy) void refreshRuns(); }, 15000);
})();