const $ = id => document.getElementById(id);
const state = { request: "", proposal: null, build: null, busy: false };
function setStatus(message, error = false) {
  $("status").textContent = message;
  $("status").style.color = error ? "var(--bad)" : "var(--muted)";
}
function apiUrl(path) {
  const base = typeof window.ASTRA_API_URL === "string" ? window.ASTRA_API_URL.trim() : "";
  if (!base) throw new Error("ASTRA API is not configured on this page.");
  return new URL(path, base).toString();
}
async function accessToken() {
  let client = window.ASTRASupabase;
  if (!client && window.supabase?.createClient && window.ASTRA_SUPABASE_URL && window.ASTRA_SUPABASE_ANON_KEY) {
    client = window.supabase.createClient(window.ASTRA_SUPABASE_URL, window.ASTRA_SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    window.ASTRASupabase = client;
  }
  if (!client) throw new Error("ASTRA sign-in is unavailable. Open ASTRA and sign in first.");
  const result = await client.auth.getSession();
  const token = result.data?.session?.access_token;
  if (result.error || !token) throw new Error("Sign in to ASTRA before using Software Builder.");
  return token;
}
async function request(path, token, options = {}) {
  const response = await fetch(apiUrl(path), {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "ASTRA request failed (" + response.status + ").");
  return data;
}
function showProposal(data) {
  state.proposal = data;
  $("proposal").classList.remove("hidden");
  $("project-name").textContent = data.project.name;
  $("file-count").textContent = data.project.files.length + " files · " + data.project.totalBytes + " bytes";
  $("proposal-summary").textContent = data.buildProposal.summary;
  const list = $("files");
  list.replaceChildren();
  for (const file of data.project.files) {
    const row = document.createElement("div");
    row.className = "file";
    const name = document.createElement("strong");
    name.textContent = file.path;
    const size = document.createElement("small");
    size.textContent = new TextEncoder().encode(file.content).byteLength.toLocaleString() + " bytes";
    row.append(name, size);
    list.append(row);
  }
  $("build-panel").classList.add("hidden");
}
$("generate").addEventListener("click", async () => {
  const prompt = $("project-request").value.trim();
  if (prompt.length < 8 || prompt.length > 2000) return setStatus("Describe the Node.js application in 8–2,000 characters.", true);
  $("generate").disabled = true;
  try {
    setStatus("Checking your ASTRA account…");
    const token = await accessToken();
    state.request = "Create a Node.js application: " + prompt;
    setStatus("ASTRA is designing and generating the Node project…");
    const data = await request("/agent/create-project", token, {
      method: "POST", body: JSON.stringify({ message: state.request })
    });
    if (data.ok !== true || data.target !== "node" || !Array.isArray(data.project?.files) || !data.buildProposal?.approvalToken) {
      throw new Error(data.error || "ASTRA did not return an approval-ready Node project proposal.");
    }
    showProposal(data);
    setStatus("Project proposal ready. Review the files before approving the build.");
  } catch (error) { setStatus(error.message || "Project generation failed.", true); }
  finally { $("generate").disabled = false; }
});
$("approve-build").addEventListener("click", async () => {
  if (!state.proposal || state.busy) return;
  $("approve-build").disabled = true;
  state.busy = true;
  try {
    const token = await accessToken();
    setStatus("Submitting your approved project to GitHub…");
    const data = await request("/agent/build-project", token, {
      method: "POST",
      body: JSON.stringify({
        target: "node", message: state.request,
        files: state.proposal.project.files,
        approvalToken: state.proposal.buildProposal.approvalToken
      })
    });
    state.build = data;
    $("build-panel").classList.remove("hidden");
    $("build-status").textContent = "Build dispatched";
    $("build-message").textContent = "The project was committed to a new feature branch. GitHub Actions is preparing the isolated build.";
    $("build-branch").textContent = "Branch: " + data.branch + " · Project: " + data.projectPath;
    setStatus("Build accepted. Refresh status to follow progress.");
    await refreshBuildStatus();
  } catch (error) { setStatus(error.message || "Could not start the build.", true); }
  finally { state.busy = false; $("approve-build").disabled = false; }
});
async function refreshBuildStatus() {
  if (!state.build?.branch) return;
  $("refresh-status").disabled = true;
  try {
    const token = await accessToken();
    const path = "/agent/build-status?target=node&branch=" + encodeURIComponent(state.build.branch);
    const data = await request(path, token, { method: "GET", headers: {} });
    $("build-status").textContent = data.status || "Unknown";
    $("build-message").textContent = data.message || (data.status === "succeeded" ? "Build and tests passed. Your artifact is ready." : "The isolated build has not completed yet.");
    if (data.run?.htmlUrl) {
      $("actions-link").href = data.run.htmlUrl;
      $("actions-link").classList.remove("hidden");
    }
    if (data.status === "succeeded" && data.run?.id && data.verified) {
      state.build.runId = data.run.id;
      $("download-artifact").classList.remove("hidden");
      $("build-message").textContent = "Build and tests passed. The verified Node artifact is ready to download.";
    } else {
      $("download-artifact").classList.add("hidden");
    }
    setStatus("Build status refreshed.");
  } catch (error) { setStatus(error.message || "Could not refresh build status.", true); }
  finally { $("refresh-status").disabled = false; }
}
$("refresh-status").addEventListener("click", refreshBuildStatus);
$("download-artifact").addEventListener("click", async () => {
  if (!state.build?.runId || !state.build?.branch) return;
  $("download-artifact").disabled = true;
  try {
    const token = await accessToken();
    const path = "/agent/build-download?target=node&branch=" + encodeURIComponent(state.build.branch) + "&runId=" + encodeURIComponent(state.build.runId);
    const response = await fetch(apiUrl(path), { headers: { Authorization: "Bearer " + token } });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Artifact download failed (" + response.status + ").");
    }
    const checksum = response.headers.get("X-ASTRA-SHA256") || "";
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "astra-node-build-artifacts.zip";
    document.body.append(link); link.click(); link.remove();
    URL.revokeObjectURL(url);
    $("checksum").textContent = checksum ? "SHA-256: " + checksum : "";
    setStatus("Build artifact downloaded.");
  } catch (error) { setStatus(error.message || "Artifact download failed.", true); }
  finally { $("download-artifact").disabled = false; }
});
