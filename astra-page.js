
/* ASTRA V15 — Dedicated AI page */
(() => {
  const form = document.getElementById("astraForm");
  const input = document.getElementById("astraInput");
  const charCount = document.getElementById("astraCharCount");
  const MAX_USER_MESSAGE_CHARS = 80000;
  if (input) input.maxLength = MAX_USER_MESSAGE_CHARS;
  const chat = document.getElementById("astraChat");
  const welcome = document.getElementById("astraWelcome");
  const suggestions = document.getElementById("astraSuggestions");
  const status = document.getElementById("astraStatus");

  const newChat = document.getElementById("newChat");
  const documentEditorButton = document.getElementById("astraDocumentEditorButton");

  const ASTRA_LOGS_KEY = "astralore.astra.logs.v1";
  const logsDialog = document.getElementById("astraLogsDialog");
  const logsList = document.getElementById("astraLogsList");
  const logsNotice = document.getElementById("astraLogsNotice");
  const logsClearButton = document.getElementById("astraLogsClear");
  let currentActivityItems = [];
  let currentLogId = null;

  function createAstraProjectZip(files) {
    const encoder = new TextEncoder();
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
    const crc32 = bytes => {
      let crc = 0xffffffff;
      for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
      return (crc ^ 0xffffffff) >>> 0;
    };
    const chunks = [], central = [];
    let offset = 0;
    const stamp = new Date();
    const dosTime = (stamp.getHours() << 11) | (stamp.getMinutes() << 5) | Math.floor(stamp.getSeconds() / 2);
    const dosDate = ((Math.max(1980, stamp.getFullYear()) - 1980) << 9) | ((stamp.getMonth() + 1) << 5) | stamp.getDate();
    for (const file of files) {
      if (!file || typeof file.path !== "string" || typeof file.content !== "string") continue;
      const name = encoder.encode(file.path), data = encoder.encode(file.content), crc = crc32(data);
      const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true);
      local.set(name, 30); chunks.push(local, data);
      const entry = new Uint8Array(46 + name.length), cv = new DataView(entry.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
      entry.set(name, 46); central.push(entry);
      offset += local.length + data.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true);
    ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, end], { type: "application/zip" });
  }


  const ASTRA_PROJECT_ARCHIVES_KEY = "astralore.astra.project-archives.v1";
  const MAX_ASTra_PROJECT_ARCHIVES = 12;

  function readAstraProjectArchives() {
    try {
      const records = JSON.parse(localStorage.getItem(ASTRA_PROJECT_ARCHIVES_KEY) || "[]");
      return Array.isArray(records) ? records.filter(item => item && typeof item.id === "string").slice(0, MAX_ASTra_PROJECT_ARCHIVES) : [];
    } catch { return []; }
  }

  function projectArchiveId(conversationId, sequence) {
    return String(conversationId || "local") + "::assistant::" + String(sequence);
  }

  const ASTRA_ACTION_PROPOSALS_KEY = "astralore.astra.action-proposals.v1";
  function readAstraActionProposals() {
    try {
      const rows = JSON.parse(localStorage.getItem(ASTRA_ACTION_PROPOSALS_KEY) || "[]");
      return Array.isArray(rows) ? rows.filter(row => row && typeof row.id === "string").slice(0, 20) : [];
    } catch { return []; }
  }
  function saveAstraActionProposal(id, proposal) {
    if (!id || !proposal?.plan || !Array.isArray(proposal.plan.steps) || !Array.isArray(proposal.steps)) return false;
    const record = { id, proposal: { plan: proposal.plan, steps: proposal.steps }, updatedAt: new Date().toISOString() };
    try {
      const rows = readAstraActionProposals().filter(row => row.id !== id);
      localStorage.setItem(ASTRA_ACTION_PROPOSALS_KEY, JSON.stringify([record, ...rows].slice(0, 20)));
      return true;
    } catch (error) {
      console.warn("ASTRA pending action plan could not be saved", error);
      return false;
    }
  }
  function loadAstraActionProposal(id) {
    return readAstraActionProposals().find(row => row.id === id) || null;
  }
  function removeAstraActionProposal(id) {
    if (!id) return;
    try {
      localStorage.setItem(ASTRA_ACTION_PROPOSALS_KEY, JSON.stringify(readAstraActionProposals().filter(row => row.id !== id)));
    } catch {}
  }

  function saveAstraProjectArchive(id, patch) {
    if (!id || !patch || typeof patch !== "object") return false;
    const records = readAstraProjectArchives();
    const existing = records.find(item => item.id === id) || {};
    const next = { ...existing, ...patch, id, updatedAt: new Date().toISOString() };
    try {
      localStorage.setItem(ASTRA_PROJECT_ARCHIVES_KEY, JSON.stringify([next, ...records.filter(item => item.id !== id)].slice(0, MAX_ASTra_PROJECT_ARCHIVES)));
      return true;
    } catch (error) {
      console.warn("ASTRA project archive could not be saved", error);
      return false;
    }
  }

  function loadAstraProjectArchive(id) {
    return readAstraProjectArchives().find(item => item.id === id) || null;
  }

  function isExplicitStaticWebBuildRequest(message) {
    const value = String(message || "").trim();
    const creation = /\b(?:build|create|generate|make|develop)\b/i.test(value);
    const webTarget = /\b(?:website|web site|webpage|web page|landing page|static site|html site|html website|frontend)\b/i.test(value);
    const repoTarget = /\b(?:in my (?:github )?repo(?:sitory)?|inside (?:the )?repo(?:sitory)?|existing codebase|existing project|specific repo(?:sitory)?|github repo(?:sitory)?|branch\s*:|pull request)\b/i.test(value);
    return creation && webTarget && !repoTarget &&
      !/\b(?:how to|what is|explain|teach me|example of)\b/i.test(value);
  }

  function isInteractiveWebProjectRequest(message) {
    const value = String(message || "").trim();
    const directCreation = /\b(?:create|make|build|generate|develop|design)\b/i.test(value);
    // Educational wording still requests a runnable artifact when the user explicitly
    // asks to explain or demonstrate a topic WITH an interactive simulation/visual.
    const explanatoryInteractiveRequest = /\b(?:explain|teach|demonstrate|show)\b/i.test(value) &&
      /\binteractive\b/i.test(value) &&
      /\b(?:simulation|simulator|visualizer|visualiser|visualization|visualisation|experience|tool)\b/i.test(value);
    const creates = directCreation || explanatoryInteractiveRequest;
    const visualTarget = /\b(?:interactive\s+(?:experience|tool|simulation|simulator|visualizer|visualiser)|simulator|simulation|visualizer|visualiser|platformer|game|dashboard|admin(?:istration)?\s+panel|management\s+(?:system|portal|dashboard))\b/i.test(value) ||
      (/\b3d\b/i.test(value) && /\b(?:explorer|simulation|simulator|solar system)\b/i.test(value));
    const external = /\b(?:in|to|inside|on)\s+(?:my\s+)?(?:github|gitlab|repository|repo|google drive|dropbox|onedrive|notion|slack)\b/i.test(value);
    const documentDraft = /\b(?:pdf|docx|proposal|report|resume|invoice|letter|essay)\b/i.test(value);
    return creates && visualTarget && !external && !documentDraft;
  }

  async function createStaticWebProjectInChat(message, onStage, outputMode = "files") {
    const session = await window.ASTRASupabase?.auth?.getSession?.();
    const token = session?.data?.session?.access_token;
    if (!token) throw new Error("Sign in again before asking ASTRA to create a website.");
    onStage?.("Planning the website structure", "active");
    const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/create-project", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      body: JSON.stringify({ message, target: "web" })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true || data.mode !== "static-source-only" ||
        !Array.isArray(data.artifact?.files) || !data.artifact.files.length) {
      const failure = new Error(data.error || "ASTRA could not generate the website files.");
      // Preserve the server-side trace so the chat's diagnostic action can inspect
      // the actual failed stages instead of receiving only a flattened message.
      failure.code = String(data.errorCode || data.code || "STATIC_PROJECT_GENERATION_FAILED");
      failure.diagnosticId = data.diagnosticId || data.diagnosticReport?.diagnosticId || null;
      failure.diagnosticReport = data.diagnosticReport || null;
      failure.responseStatus = response.status;
      failure.requestContext = { target: "web", request: String(message || "").slice(0, 4000) };
      throw failure;
    }
    onStage?.("Generating and validating HTML, CSS and JavaScript", "completed");
    return {
      reply: outputMode === "preview"
        ? "I've created **" + String(data.artifact.name || "your website") + "**. Try it in the live preview below."
        : outputMode === "both"
          ? "I've created **" + String(data.artifact.name || "your website") + "**. Try the live preview and download the complete source files below."
          : "I've created **" + String(data.artifact.name || "your website") +
            "** with " + data.artifact.files.length + " validated source files. Download each file below and open the HTML entry point in your browser. No code was executed and nothing was deployed.",
      projectArtifact: {
        outputMode,
        files: data.artifact.files,
        totalBytes: data.artifact.summary?.totalBytes || 0,
        warnings: data.artifact.warnings || [],
        entry: data.artifact.entry || ""
      },
      projectRequest: message,
      projectPlan: null,
      activity: []
    };
  }

  async function createLocalArtifactInChat(message, onStage, outputMode = "files") {
    const session = await window.ASTRASupabase?.auth?.getSession?.();
    const token = session?.data?.session?.access_token;
    if (!token) throw new Error("Sign in again before asking ASTRA to create downloadable files.");
    onStage?.("Generating your files locally", "active");
    const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/create-artifact", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      body: JSON.stringify({ message })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true || data.mode !== "local-artifact-source-only" ||
        !Array.isArray(data.artifact?.files) || !data.artifact.files.length) {
      throw new Error(data.error || "ASTRA could not generate these files.");
    }
    onStage?.("Validating file types, paths and source content", "completed");
    return {
      reply: outputMode === "preview"
        ? "I've created **" + String(data.artifact.name || "your interactive project") + "**. Try it in the live preview below."
        : outputMode === "both"
          ? "I've created **" + String(data.artifact.name || "your project") + "**. Try the live preview and download the complete ZIP or individual files below."
          : "I've created **" + String(data.artifact.name || "your files") +
            "** with " + data.artifact.files.length + " validated files. Download the complete ZIP or individual files below. Generated code was not executed.",
      projectArtifact: {
        outputMode,
        files: data.artifact.files,
        totalBytes: data.artifact.summary?.totalCharacters || 0,
        warnings: data.artifact.warnings || [],
        entry: ""
      },
      projectRequest: message,
      projectPlan: null,
      activity: []
    };
  }

  function isExplicitNodeBuildRequest(message) {
    const value = String(message || "").trim();
    return /\b(?:build|create|generate|make|develop)\b/i.test(value) &&
      /\b(?:node(?:\.js)?|javascript\s+(?:app|application|project)|server[- ]side\s+app|cli\s+app)\b/i.test(value) &&
      !/\b(?:how\s+to|what\s+is|explain|teach\s+me|example\s+of)\b/i.test(value);
  }

  async function createNodeProjectInChat(message, onStage) {
    const session = await window.ASTRASupabase?.auth?.getSession?.();
    const token = session?.data?.session?.access_token;
    if (!token) throw new Error("Sign in again before creating a software project.");
    onStage?.("Planning the Node.js project", "active");
    const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/create-project", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      body: JSON.stringify({ message, target: "node" })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true || data.target !== "node" || !Array.isArray(data.project?.files)) {
      throw new Error(data.error || "ASTRA could not generate this Node.js project.");
    }
    onStage?.("Generating and validating project files", "completed");
    return {
      reply: "I've prepared **" + String(data.project.name || "your Node.js project") +
        "** with " + data.project.files.length + " files. Review the file list below. Nothing is committed or executed until you approve the isolated build.",
      projectArtifact: { files: data.project.files, totalBytes: data.project.totalBytes },
      projectRequest: message,
      executionProposal: data.executionProposal,
      projectPlan: null,
      activity: []
    };
  }

  async function resumeNodeBuildTracking(section, archiveId, savedBuild) {
    if (!section || !archiveId || !savedBuild?.branch || section.dataset.nodeBuildRecovery === "active") return;
    section.dataset.nodeBuildRecovery = "active";
    const statusLine = document.createElement("p");
    statusLine.style.cssText = "font-size:13px;white-space:pre-wrap;margin:10px 0";
    statusLine.textContent = "Restoring Node.js build status from GitHub…";
    section.appendChild(statusLine);
    const api = API_URL.replace(/\/+$/, "");
    const appendRunLink = run => {
      if (!run?.htmlUrl) return;
      const link = document.createElement("a");
      link.href = run.htmlUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Open GitHub build logs";
      link.style.cssText = "display:block;margin-top:8px";
      statusLine.appendChild(document.createTextNode(" "));
      statusLine.appendChild(link);
    };
    const appendVerifiedDownload = async (token, run) => {
      if (!run?.id) throw new Error("GitHub completed the build but did not return a run ID.");
      statusLine.textContent = "Build and tests passed. Verifying and restoring the ZIP artifact…";
      const query = new URLSearchParams({ target: "node", branch: savedBuild.branch, runId: String(run.id) });
      const response = await fetch(api + "/agent/build-download?" + query.toString(), {
        headers: { "Authorization": "Bearer " + token }
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        throw new Error(failure.error || "The verified project ZIP is not available yet.");
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("The verified project ZIP was empty.");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "astra-node-project-build.zip";
      link.textContent = "Download verified build artifact";
      link.style.cssText = "display:block;margin-top:10px;color:var(--astra-accent,#60a5fa);font-weight:700";
      link.addEventListener("click", () => setTimeout(() => URL.revokeObjectURL(url), 30000), { once: true });
      statusLine.appendChild(link);
      const checksum = document.createElement("small");
      checksum.textContent = "SHA-256: " + (response.headers.get("X-ASTRA-SHA256") || "unavailable");
      checksum.style.cssText = "display:block;margin-top:6px;word-break:break-all;opacity:.8";
      statusLine.appendChild(checksum);
      appendRunLink(run);
    };
    try {
      const session = await window.ASTRASupabase?.auth?.getSession?.();
      const token = session?.data?.session?.access_token;
      if (!token) {
        statusLine.textContent = "Sign in to ASTRA to restore this build's live status and verified ZIP.";
        section.dataset.nodeBuildRecovery = "needs-auth";
        return;
      }
      for (let attempt = 0; attempt < 120; attempt++) {
        if (!section.isConnected) return;
        const query = new URLSearchParams({ target: "node", branch: savedBuild.branch });
        const response = await fetch(api + "/agent/build-status?" + query.toString(), {
          headers: { "Authorization": "Bearer " + token }
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "ASTRA could not restore the GitHub build status.");
        const run = result.run || null;
        const nextBuild = {
          ...savedBuild,
          target: "node",
          runId: run?.id || savedBuild.runId || null,
          htmlUrl: run?.htmlUrl || savedBuild.htmlUrl || "",
          status: result.status || savedBuild.status || "running",
          conclusion: result.conclusion || null,
          verified: Boolean(result.verified && result.conclusion === "success")
        };
        saveAstraProjectArchive(archiveId, { savedBuild: nextBuild });
        if (result.status === "succeeded" || result.status === "failed" || result.status === "completed") {
          const succeeded = (result.status === "succeeded" || result.status === "completed") &&
            result.conclusion === "success" && result.verified && run?.id;
          if (succeeded) {
            await appendVerifiedDownload(token, run);
          } else {
            statusLine.textContent = "Build finished: " + (result.conclusion || "unsuccessful") + ". The source remains saved on its development branch.";
            appendRunLink(run);
          }
          return;
        }
        statusLine.textContent = "Node.js build is " + (result.status || "queued") + "… ASTRA will keep checking automatically.";
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
      statusLine.textContent = "The build is still running. Its branch and tracking details are saved; reopen this chat to resume checking.";
    } catch (error) {
      statusLine.textContent = "Build tracking paused: " + String(error?.message || "status unavailable");
      section.dataset.nodeBuildRecovery = "needs-retry";
    }
  }

  function buildAstraProjectPreviewDocument(files) {
    const runtime = window.ASTRAProjectPreviewRuntime;
    if (!runtime || typeof runtime.buildDocument !== "function") {
      return "<!doctype html><meta charset=utf-8><main><h1>Preview runtime unavailable</h1><p>Reload ASTRA to load the secure project preview runtime.</p></main>";
    }
    return runtime.buildDocument(files);
  }

  function renderProjectArtifactPanel(bubble, data, archiveId) {
    if (!bubble || !data?.projectArtifact || !Array.isArray(data.projectArtifact.files)) return;
        const content = bubble.querySelector(".astra-message-content") || bubble;
        const section = document.createElement("section");
        section.style.cssText = "margin-top:14px;padding:12px;border:1px solid rgba(59,130,246,.48);border-radius:12px";
        const heading = document.createElement("strong");
        if (data.projectArtifact.outputMode === "preview" || data.projectArtifact.outputMode === "both") {
          heading.textContent = "LIVE PROJECT PREVIEW";
          section.appendChild(heading);
          const previewNote = document.createElement("p");
          previewNote.textContent = "Interactive preview · generated code runs in an isolated sandbox.";
          previewNote.style.cssText = "font-size:12px;opacity:.78;margin:6px 0 10px";
          section.appendChild(previewNote);
          const preview = document.createElement("iframe");
          preview.title = "ASTRA interactive project preview";
          preview.setAttribute("sandbox", "allow-scripts allow-forms");
          preview.setAttribute("loading", "lazy");
          preview.style.cssText = "display:block;width:100%;height:440px;border:1px solid rgba(59,130,246,.38);border-radius:10px;background:#fff";
          preview.srcdoc = buildAstraProjectPreviewDocument(data.projectArtifact.files);
          const previewStatus = document.createElement("p");
          previewStatus.setAttribute("role", "status");
          previewStatus.setAttribute("aria-live", "polite");
          previewStatus.textContent = "Loading isolated project preview…";
          previewStatus.style.cssText = "font-size:12px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;margin:7px 0 0;opacity:.82";
          let previewReadyMessage = "Loading isolated project preview…";
          const previewDiagnostics = [];
          const onPreviewMessage = event => {
            if (event.source !== preview.contentWindow || event.data?.source !== "ASTRA_PROJECT_PREVIEW") return;
            const detail = String(event.data.detail || "");
            if (event.data.kind === "ready") previewReadyMessage = detail || "Preview loaded. Test the controls.";
            else if (event.data.kind === "diagnostics") previewDiagnostics.push(detail);
            else if (event.data.kind === "error") {
              previewDiagnostics.push("Runtime error: " + detail);
              previewStatus.style.color = "#d45b5b";
            }
            previewStatus.textContent = [previewReadyMessage, ...previewDiagnostics].filter(Boolean).join("\n");
          };
          window.addEventListener("message", onPreviewMessage);
          preview.addEventListener("load", () => {
            if (!preview.isConnected) window.removeEventListener("message", onPreviewMessage);
          }, { once: true });
          section.appendChild(preview);
          section.appendChild(previewStatus);
          if (data.projectArtifact.outputMode === "preview") {
            content.appendChild(section);
            return;
          }
          const fileHeading = document.createElement("strong");
          fileHeading.textContent = "DOWNLOADABLE PROJECT FILES · " + data.projectArtifact.files.length;
          fileHeading.style.cssText = "display:block;margin-top:14px";
          section.appendChild(fileHeading);
          heading.textContent = "LIVE PREVIEW + DOWNLOADS";
        } else {
          heading.textContent = "PROJECT FILES · " + data.projectArtifact.files.length;
          section.appendChild(heading);
        }
        if (data.savedBuild?.target === "node" && data.savedBuild?.branch) {
          resumeNodeBuildTracking(section, archiveId, data.savedBuild);
        }
        if (data.projectPlan && typeof data.projectPlan === "object") {
          const plan = document.createElement("div");
          plan.style.cssText = "margin:10px 0;padding:10px;border-radius:8px;background:rgba(37,99,235,.08);font-size:13px";
          const planTitle = document.createElement("strong");
          planTitle.textContent = "UNDERSTANDING & ARCHITECTURE";
          plan.appendChild(planTitle);
          const requirements = Array.isArray(data.projectPlan.requirements) ? data.projectPlan.requirements : [];
          for (const item of requirements.slice(0, 12)) {
            const line = document.createElement("p");
            line.textContent = "• " + String(item).slice(0, 220);
            line.style.margin = "5px 0";
            plan.appendChild(line);
          }
          const architecture = data.projectPlan.architecture && typeof data.projectPlan.architecture === "object" ? data.projectPlan.architecture : {};
          for (const [key, value] of Object.entries(architecture).slice(0, 10)) {
            const line = document.createElement("p");
            line.textContent = String(key) + ": " + String(value).slice(0, 220);
            line.style.margin = "5px 0";
            plan.appendChild(line);
          }
          const integrations = Array.isArray(data.projectPlan.integrations) ? data.projectPlan.integrations : [];
          for (const item of integrations.slice(0, 6)) {
            const line = document.createElement("p");
            line.textContent = "Integration: " + String(item).slice(0, 220);
            line.style.margin = "5px 0";
            plan.appendChild(line);
          }
          section.appendChild(plan);
        }
        const zipButton = document.createElement("button");
        zipButton.type = "button";
        zipButton.textContent = "Download complete project (.zip)";
        zipButton.style.cssText = "display:block;margin:10px 0;padding:9px 12px;border:1px solid var(--astra-accent,#60a5fa);border-radius:8px;background:transparent;color:inherit;cursor:pointer";
        zipButton.addEventListener("click", () => {
          const archive = createAstraProjectZip(data.projectArtifact.files);
          const archiveUrl = URL.createObjectURL(archive);
          const download = document.createElement("a");
          download.href = archiveUrl;
          download.download = "astra-project.zip";
          download.click();
          setTimeout(() => URL.revokeObjectURL(archiveUrl), 30000);
        });
        section.appendChild(zipButton);
        const fileList = document.createElement("ul");
        fileList.style.cssText = "margin:8px 0;padding-left:20px;font-size:13px;line-height:1.7";
        data.projectArtifact.files.slice(0, 40).forEach(file => {
          const item = document.createElement("li");
          const link = document.createElement("a");
          const blob = new Blob([String(file.content || "")], { type: file.mimeType || "text/plain;charset=utf-8" });
          const fileUrl = URL.createObjectURL(blob);
          link.href = fileUrl;
          link.download = String(file.path || "astra-file.txt").split("/").pop();
          link.textContent = String(file.path || "Generated file");
          link.style.cssText = "color:var(--astra-accent,#60a5fa);text-decoration:underline";
          link.addEventListener("click", () => setTimeout(() => URL.revokeObjectURL(fileUrl), 30000), { once: true });
          item.appendChild(link);
          fileList.appendChild(item);
        });
        section.appendChild(fileList);
        if (data.buildProposal?.target === "android" && data.buildProposal?.approvalToken && (!Number.isFinite(data.buildProposal.expiresAt) || data.buildProposal.expiresAt > Date.now())) {
          const buildNote = document.createElement("p");
          buildNote.textContent = "Android source is ready. Approval creates a development branch and starts an isolated APK build. ASTRA may make one bounded repair attempt if the build fails. No production deployment will occur.";
          buildNote.style.cssText = "font-size:12px;opacity:.85;margin:10px 0";
          section.appendChild(buildNote);
          const buildButton = document.createElement("button");
          buildButton.type = "button";
          buildButton.textContent = "Approve build + one repair attempt";
          buildButton.style.cssText = "display:block;margin:10px 0;padding:10px 14px;border:1px solid var(--astra-accent,#60a5fa);border-radius:8px;background:var(--astra-accent,#2563eb);color:white;cursor:pointer";
          const buildStatus = document.createElement("p");
          buildStatus.style.cssText = "font-size:13px;white-space:pre-wrap";
          buildButton.addEventListener("click", async () => {
            buildButton.disabled = true;
            buildButton.textContent = "Starting isolated build…";
            buildStatus.textContent = "Checking your signed-in session and GitHub connection…";
            try {
              const session = window.ASTRASupabase ? await window.ASTRASupabase.auth.getSession() : null;
              const token = session?.data?.session?.access_token;
              if (!token) throw new Error("Sign in again before starting the APK build.");
              const api = API_URL.replace(/\/+$/, "");
          let lastExecution = data.savedExecution?.jobId && ["build", "test"].includes(data.savedExecution.taskType)
            ? { jobId: data.savedExecution.jobId, taskType: data.savedExecution.taskType }
            : null;
              const startedResponse = await fetch(api + "/agent/build-project", {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
                body: JSON.stringify({
                  message: data.projectRequest || "",
                  files: data.projectArtifact.files,
                  approvalToken: data.buildProposal.approvalToken
                })
              });
              const started = await startedResponse.json().catch(() => ({}));
              if (!startedResponse.ok || started.ok !== true) throw new Error(started.error || "ASTRA could not start the isolated build.");
              let activeBranch = started.branch;
              saveAstraProjectArchive(archiveId, { savedBuild: { branch: activeBranch, projectPath: started.projectPath || "", status: "queued", verified: false } });
              let recoveryAttempted = false;
              let finished = false;
              let latestRun = null;
              for (let attempt = 0; attempt < 72; attempt++) {
                await new Promise(resolve => setTimeout(resolve, 5000));
                const query = new URLSearchParams({ target: "android", branch: activeBranch });
                const statusResponse = await fetch(api + "/agent/build-status?" + query.toString(), {
                  headers: { "Authorization": "Bearer " + token }
                });
                const status = await statusResponse.json().catch(() => ({}));
                if (!statusResponse.ok) throw new Error(status.error || "ASTRA could not check the build status.");
                latestRun = status.run || latestRun;
                saveAstraProjectArchive(archiveId, { savedBuild: {
                  branch: activeBranch, projectPath: started.projectPath || "",
                  runId: status.run?.id || null, htmlUrl: status.run?.htmlUrl || "",
                  status: status.status || "running", conclusion: status.conclusion || null,
                  verified: Boolean(status.verified && status.conclusion === "success")
                } });
                if (status.status === "completed") {
                  if (status.conclusion !== "success" && !recoveryAttempted && status.run?.id) {
                    recoveryAttempted = true;
                    buildStatus.textContent = "The first build failed. ASTRA is reading the build diagnostics and attempting one bounded source repair…";
                    const recoveryResponse = await fetch(api + "/agent/build-recover", {
                      method: "POST",
                      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
                      body: JSON.stringify({
                        message: data.projectRequest || "",
                        originalFiles: data.projectArtifact.files,
                        approvalToken: data.buildProposal.approvalToken,
                        branch: activeBranch,
                        projectPath: started.projectPath,
                        runId: status.run.id
                      })
                    });
                    const recovery = await recoveryResponse.json().catch(() => ({}));
                    if (!recoveryResponse.ok || recovery.ok !== true) {
                      finished = true;
                      buildStatus.textContent = recovery.error || "ASTRA could not safely repair this build. The original source and logs are preserved.";
                      if (status.run?.htmlUrl) {
                        const failedLink = document.createElement("a");
                        failedLink.href = status.run.htmlUrl;
                        failedLink.target = "_blank";
                        failedLink.rel = "noopener noreferrer";
                        failedLink.textContent = "Open failed build logs";
                        buildStatus.appendChild(document.createTextNode(" "));
                        buildStatus.appendChild(failedLink);
                      }
                      break;
                    }
                    activeBranch = recovery.branch;
                    saveAstraProjectArchive(archiveId, { savedBuild: { branch: activeBranch, projectPath: started.projectPath || "", status: "queued", verified: false } });
                    buildStatus.textContent = "ASTRA committed one bounded repair to " + activeBranch + ". Rebuilding and rerunning unit tests…";
                    continue;
                  }
                  finished = true;
                  if (status.conclusion !== "success" || !status.verified || !status.run?.id) {
                    buildStatus.textContent = "Build finished with status: " + (status.conclusion || "unknown") + ". ASTRA did not mark an APK as verified.";
                    if (status.run?.htmlUrl) {
                      const logLink = document.createElement("a");
                      logLink.href = status.run.htmlUrl;
                      logLink.target = "_blank";
                      logLink.rel = "noopener noreferrer";
                      logLink.textContent = "Open isolated build logs";
                      buildStatus.appendChild(document.createTextNode(" "));
                      buildStatus.appendChild(logLink);
                    }
                    break;
                  }
                  buildStatus.textContent = "Build succeeded and the APK signature check passed. Preparing the verified APK download…";
                  const downloadQuery = new URLSearchParams({ target: "android", branch: activeBranch, runId: String(status.run.id) });
                  const apkResponse = await fetch(api + "/agent/build-download?" + downloadQuery.toString(), {
                    headers: { "Authorization": "Bearer " + token }
                  });
                  if (!apkResponse.ok) {
                    const failure = await apkResponse.json().catch(() => ({}));
                    throw new Error(failure.error || "The APK download could not be verified.");
                  }
                  const apkBlob = await apkResponse.blob();
                  if (!apkBlob.size || apkBlob.type !== "application/vnd.android.package-archive") {
                    throw new Error("The downloaded file did not pass APK type and size verification.");
                  }
                  const apkChecksum = apkResponse.headers.get("X-ASTRA-SHA256") || "unavailable";
                  const apkUrl = URL.createObjectURL(apkBlob);
                  const apkLink = document.createElement("a");
                  apkLink.href = apkUrl;
                  apkLink.download = "ASTRA-Android-App.apk";
                  apkLink.textContent = "Download verified APK (" + (apkBlob.size / 1024 / 1024).toFixed(2) + " MB)";
                  apkLink.style.cssText = "display:block;margin-top:10px;color:var(--astra-accent,#60a5fa);font-weight:700;text-decoration:underline";
                  apkLink.addEventListener("click", () => setTimeout(() => URL.revokeObjectURL(apkUrl), 60000), { once: true });
                  buildStatus.appendChild(apkLink);
                  const checksumLine = document.createElement("small");
                  checksumLine.textContent = "SHA-256: " + apkChecksum;
                  checksumLine.style.cssText = "display:block;margin-top:6px;word-break:break-all;opacity:.8";
                  buildStatus.appendChild(checksumLine);
                  const runLink = document.createElement("a");
                  runLink.href = status.run.htmlUrl;
                  runLink.target = "_blank";
                  runLink.rel = "noopener noreferrer";
                  runLink.textContent = "View successful build and logs";
                  runLink.style.cssText = "display:block;margin-top:8px";
                  buildStatus.appendChild(runLink);
                  break;
                }
                buildStatus.textContent = "Isolated Android build is " + (status.status || "queued") + "… (" + (attempt + 1) + "/72)";
              }
              if (!finished) {
                buildStatus.textContent = "The build is still running. Your source remains on the development branch.";
                if (latestRun?.htmlUrl) {
                  const pendingLink = document.createElement("a");
                  pendingLink.href = latestRun.htmlUrl;
                  pendingLink.target = "_blank";
                  pendingLink.rel = "noopener noreferrer";
                  pendingLink.textContent = "Open current build status";
                  buildStatus.appendChild(document.createTextNode(" "));
                  buildStatus.appendChild(pendingLink);
                }
              }
              buildButton.textContent = "Build request submitted";
            } catch (error) {
              buildStatus.textContent = String(error?.message || "The APK build could not be started.");
              buildButton.disabled = false;
              buildButton.textContent = "Retry APK build";
            }
          });
          section.appendChild(buildButton);
          section.appendChild(buildStatus);
        }
        if (data.buildProposal?.target === "android" && data.buildProposal?.approvalToken && Number.isFinite(data.buildProposal.expiresAt) && data.buildProposal.expiresAt <= Date.now()) {
          const expiredNote = document.createElement("p");
          expiredNote.textContent = "Your generated source and download links were restored. This build approval has expired; ask ASTRA to prepare a fresh build approval when you're ready.";
          expiredNote.style.cssText = "font-size:12px;opacity:.85;margin:10px 0";
          section.appendChild(expiredNote);
        }
        if (data.savedBuild?.verified && data.savedBuild?.runId && data.savedBuild?.branch) {
          const savedApkButton = document.createElement("button");
          savedApkButton.type = "button";
          savedApkButton.textContent = "Download verified APK";
          savedApkButton.style.cssText = "display:block;margin:10px 0;padding:9px 12px;border:1px solid var(--astra-accent,#60a5fa);border-radius:8px;background:transparent;color:inherit;cursor:pointer";
          savedApkButton.addEventListener("click", async () => {
            savedApkButton.disabled = true;
            savedApkButton.textContent = "Preparing verified APK…";
            try {
              const session = window.ASTRASupabase ? await window.ASTRASupabase.auth.getSession() : null;
              const token = session?.data?.session?.access_token;
              if (!token) throw new Error("Sign in again to download this APK.");
              const query = new URLSearchParams({ target: "android", branch: data.savedBuild.branch, runId: String(data.savedBuild.runId) });
              const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/build-download?" + query.toString(), { headers: { "Authorization": "Bearer " + token } });
              if (!response.ok) {
                const failure = await response.json().catch(() => ({}));
                throw new Error(failure.error || "The saved APK is no longer available.");
              }
              const blob = await response.blob();
              if (!blob.size || blob.type !== "application/vnd.android.package-archive") throw new Error("The downloaded file did not pass APK verification.");
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = "ASTRA-Android-App.apk";
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 60000);
              savedApkButton.textContent = "Download verified APK";
            } catch (error) {
              savedApkButton.textContent = "APK download unavailable · retry";
              const note = document.createElement("small");
              note.textContent = String(error?.message || "APK download failed.");
              section.appendChild(note);
            } finally { savedApkButton.disabled = false; }
          });
          section.appendChild(savedApkButton);
          if (data.savedBuild.htmlUrl) {
            const savedRunLink = document.createElement("a");
            savedRunLink.href = data.savedBuild.htmlUrl;
            savedRunLink.target = "_blank";
            savedRunLink.rel = "noopener noreferrer";
            savedRunLink.textContent = "View successful build and logs";
            savedRunLink.style.cssText = "display:block;margin:8px 0";
            section.appendChild(savedRunLink);
          }
        }
        for (const file of data.projectArtifact.files) {
          if (!file || typeof file.path !== "string" || typeof file.content !== "string") continue;
          const row = document.createElement("p");
          row.style.cssText = "margin:8px 0;font-size:13px";
          const link = document.createElement("a");
          const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
          const objectUrl = URL.createObjectURL(blob);
          link.href = objectUrl;
          link.download = file.path.split("/").join("__") || "project-file.txt";
          link.textContent = "Download " + file.path;
          link.style.cssText = "color:var(--astra-accent,#60a5fa);text-decoration:underline";
          link.addEventListener("click", () => setTimeout(() => URL.revokeObjectURL(objectUrl), 30000), { once: true });
          row.appendChild(link);
          section.appendChild(row);
        }
        if (Array.isArray(data.projectArtifact.warnings) && data.projectArtifact.warnings.length) {
          const warning = document.createElement("section");
          warning.style.cssText = "margin:12px 0;padding:10px 12px;border:1px solid rgba(210,160,70,.55);border-radius:10px;background:rgba(120,80,20,.12)";
          const heading = document.createElement("strong");
          heading.textContent = "PROJECT WARNINGS · " + data.projectArtifact.warnings.length;
          warning.appendChild(heading);
          const list = document.createElement("ul");
          list.style.cssText = "margin:8px 0 0;padding-left:20px;font-size:12px;line-height:1.5";
          data.projectArtifact.warnings.slice(0, 8).forEach(item => {
            const entry = document.createElement("li");
            entry.textContent = String(item).slice(0, 240);
            list.appendChild(entry);
          });
          warning.appendChild(list);
          section.appendChild(warning);
        }
        if (data.executionProposal?.target === "node" && data.projectArtifact.files.length) {
          const note = document.createElement("p");
          note.textContent = "The project is ready. Approve an isolated build to upload its source privately to ASTRA's execution queue. No GitHub connection or deployment is required.";
          note.style.cssText = "font-size:12px;opacity:.85;margin:10px 0";
          section.appendChild(note);
          const buildButton = document.createElement("button");
          buildButton.type = "button";
          buildButton.textContent = "Approve isolated build";
          if (lastExecution) buildButton.textContent = "Resume isolated " + lastExecution.taskType + " tracking";
          buildButton.style.cssText = "display:block;margin:10px 0;padding:10px 14px;border:1px solid var(--astra-accent,#60a5fa);border-radius:8px;background:var(--astra-accent,#2563eb);color:white;cursor:pointer";
          const buildStatus = document.createElement("p");
          buildStatus.style.cssText = "font-size:13px;white-space:pre-wrap";
          const api = API_URL.replace(/\/+$/, "");
          const appendDownload = (job, taskType) => {
            const rawUrl = job?.downloadUrl;
            if (typeof rawUrl !== "string") return false;
            let url;
            try { url = new URL(rawUrl); } catch { return false; }
            if (url.protocol !== "https:" || !/(?:^|\.)supabase\.co$/i.test(url.hostname) || url.username || url.password) return false;
            const link = document.createElement("a");
            link.href = url.href;
            link.download = "astra-node-project-" + taskType + ".zip";
            link.textContent = "Download verified " + taskType + " output (.zip)";
            link.style.cssText = "display:block;margin-top:10px;color:var(--astra-accent,#60a5fa);font-weight:700;text-decoration:underline";
            link.rel = "noopener noreferrer";
            buildStatus.appendChild(link);
            const checksum = job?.result?.output?.sha256;
            if (typeof checksum === "string" && /^[a-f0-9]{64}$/i.test(checksum)) {
              const line = document.createElement("small");
              line.textContent = "SHA-256: " + checksum;
              line.style.cssText = "display:block;margin-top:6px;word-break:break-all;opacity:.8";
              buildStatus.appendChild(line);
            }
            return true;
          };
          const submitAndTrack = async (taskType, token, button) => {
            const resumeJobId = lastExecution?.taskType === taskType ? lastExecution.jobId : null;
            button.disabled = true;
            button.textContent = resumeJobId ? "Resuming execution…" : (taskType === "build" ? "Submitting build…" : "Submitting tests…");
            buildStatus.textContent = resumeJobId
              ? "Restoring the existing ASTRA execution job…"
              : "Submitting the approved project to ASTRA's private execution queue…";
            try {
              let jobId = resumeJobId;
              if (!jobId) {
                const key = window.crypto?.randomUUID?.() || (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
                const submittedResponse = await fetch(api + "/agent/execution-submit", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
                  body: JSON.stringify({
                    message: String(data.projectRequest || "Node project").slice(0, 8000),
                    taskType,
                    files: data.projectArtifact.files,
                    idempotencyKey: key
                  })
                });
                const submitted = await submittedResponse.json().catch(() => ({}));
                if (!submittedResponse.ok || submitted.ok !== true || !submitted.job?.id) {
                  throw new Error(submitted.error || submitted.routing?.reason || "ASTRA could not queue this execution task.");
                }
                jobId = submitted.job.id;
                lastExecution = { jobId, taskType };
                saveAstraProjectArchive(archiveId, {
                  savedExecution: { target: "node", jobId, taskType, status: submitted.job.status || "queued" }
                });
              }
              buildStatus.textContent = "Your job is safely queued. ASTRA will start it automatically when an execution slot becomes available.";
              let finished = false;
              let lastStatus = "queued";
              for (let attempt = 0; attempt < 240; attempt++) {
                await new Promise(resolve => setTimeout(resolve, 2500));
                const statusResponse = await fetch(api + "/agent/execution-jobs/" + encodeURIComponent(jobId), {
                  headers: { "Authorization": "Bearer " + token }
                });
                const statusData = await statusResponse.json().catch(() => ({}));
                if (!statusResponse.ok || !statusData.job) throw new Error(statusData.error || "ASTRA could not read the execution status.");
                const job = statusData.job;
                const status = String(job.status || "unknown").toLowerCase();
                lastStatus = status;
                saveAstraProjectArchive(archiveId, {
                  savedExecution: { target: "node", jobId, taskType, status }
                });
                if (status === "succeeded") {
                  finished = true;
                  lastExecution = null;
                  buildStatus.textContent = (taskType === "build" ? "Build" : "Tests") + " completed successfully.";
                  if (!appendDownload(job, taskType)) {
                    buildStatus.appendChild(document.createTextNode(" The private output download is not available yet."));
                  }
                  if (taskType === "build") {
                    const testButton = document.createElement("button");
                    testButton.type = "button";
                    testButton.textContent = "Run isolated tests";
                    testButton.style.cssText = "display:block;margin-top:12px;padding:9px 12px;border:1px solid var(--astra-accent,#60a5fa);border-radius:8px;background:transparent;color:inherit;cursor:pointer";
                    testButton.addEventListener("click", () => submitAndTrack("test", token, testButton));
                    buildStatus.appendChild(testButton);
                  }
                  button.textContent = taskType === "build" ? "Build completed" : "Tests completed";
                  break;
                }
                if (["failed", "cancelled", "canceled", "expired"].includes(status)) {
                  finished = true;
                  lastExecution = null;
                  buildStatus.textContent = (taskType === "build" ? "Build" : "Tests") + " finished: " +
                    String(job.error_code || job.last_error_code || job.result?.summary || status).slice(0, 240) +
                    ". Your original project files remain available above.";
                  button.disabled = false;
                  button.textContent = taskType === "build" ? "Retry isolated build" : "Retry isolated tests";
                  break;
                }
                if (status === "queued") {
                  buildStatus.textContent = job.queueMessage || "Your job is safely queued. ASTRA will start it automatically when an execution slot becomes available.";
                } else if (status === "running") {
                  buildStatus.textContent = job.queueMessage || ((taskType === "build" ? "Build" : "Tests") + " are running in an isolated execution slot…");
                } else {
                  buildStatus.textContent = (taskType === "build" ? "Isolated build: " : "Isolated tests: ") + status + "…";
                }
              }
              if (!finished) {
                buildStatus.textContent = lastStatus === "queued"
                  ? "Your job is still safely queued and will start automatically when capacity is available. Job ID: " + jobId + ". You can resume tracking without submitting a duplicate job."
                  : "Your job is still processing. Job ID: " + jobId + ". You can resume tracking without submitting a duplicate job.";
                button.disabled = false;
                button.textContent = "Resume queue tracking";
              }
            } catch (error) {
              buildStatus.textContent = String(error?.message || "ASTRA execution could not be completed.");
              button.disabled = false;
              button.textContent = taskType === "build" ? "Retry isolated build" : "Retry isolated tests";
            }
          };
          buildButton.addEventListener("click", async () => {
            try {
              const session = await window.ASTRASupabase?.auth?.getSession?.();
              const token = session?.data?.session?.access_token;
              if (!token) throw new Error("Sign in again before starting the isolated build.");
              await submitAndTrack(lastExecution?.taskType || "build", token, buildButton);
            } catch (error) {
              buildStatus.textContent = String(error?.message || "ASTRA could not start the isolated build.");
              buildButton.disabled = false;
              buildButton.textContent = "Retry isolated build";
            }
          });
          section.append(buildButton, buildStatus);
        }
        content.appendChild(section);  }

  function readAstraLogs() {
    try {
      const value = JSON.parse(localStorage.getItem(ASTRA_LOGS_KEY) || "[]");
      return Array.isArray(value) ? value.slice(0, 100) : [];
    } catch { return []; }
  }

  function saveAstraLog(record) {
    const logs = readAstraLogs();
    logs.unshift(record);
    try { localStorage.setItem(ASTRA_LOGS_KEY, JSON.stringify(logs.slice(0, 100))); }
    catch (error) { console.warn("ASTRA logs could not be saved", error); }
  }

  function safeLogItems(items) {
    if (!Array.isArray(items)) return [];
    return items.slice(0, 30).map(item => ({
      tool: String(item?.tool || "unknown").slice(0, 80),
      status: item?.status === "completed" ? "completed" : "unavailable",
      query: typeof item?.query === "string" ? item.query.slice(0, 800) : "",
      resultCount: Number.isInteger(item?.resultCount) ? item.resultCount : null,
      reason: typeof item?.reason === "string" ? item.reason.slice(0, 80) : "",
      providers: item?.providers && typeof item.providers === "object"
        ? Object.fromEntries(Object.entries(item.providers).slice(0, 8).map(([key,value]) => [String(key).slice(0,50),String(value).slice(0,60)]))
        : null,
      sources: Array.isArray(item?.sources) ? item.sources.slice(0, 12).map(source => ({
        title: String(source?.title || "Source").slice(0, 180),
        url: String(source?.url || "").slice(0, 2000),
        provider: String(source?.provider || "").slice(0, 60)
      })) : []
    }));
  }

  function openAstraLogs(logId = null) {
    if (!logsDialog || !logsList) return;
    currentLogId = logId;
    renderAstraLogs();
    if (!logsDialog.open) logsDialog.showModal();
  }

  function renderAstraLogs() {
    if (!logsList) return;
    logsList.replaceChildren();
    const allLogs = readAstraLogs();
    const logs = currentLogId ? allLogs.filter(log => log.id === currentLogId) : allLogs;
    if (!logs.length) {
      const empty = document.createElement("p");
      empty.className = "memory-empty";
      empty.textContent = currentLogId ? "No saved log is available for this response." : "No activity logs saved yet. Tool activity will appear here after ASTRA responds.";
      logsList.appendChild(empty);
      return;
    }
    logs.forEach(log => {
      const card = document.createElement("article");
      card.className = "astra-log-card";
      const head = document.createElement("div");
      head.className = "astra-log-card-head";
      const date = document.createElement("strong");
      date.textContent = new Date(log.createdAt).toLocaleString();
      const timing = document.createElement("small");
      timing.textContent = Number.isFinite(log.totalResponseMs) ? (log.totalResponseMs / 1000).toFixed(2) + "s response" : "Response timing unavailable";
      head.append(date, timing);
      card.appendChild(head);
      const prompt = document.createElement("p");
      prompt.className = "astra-log-prompt";
      prompt.textContent = log.prompt || "No prompt saved";
      card.appendChild(prompt);
      if (log.error) { const error=document.createElement("small"); error.className="astra-log-error"; error.textContent="Request error: "+log.error; card.appendChild(error); }
      (Array.isArray(log.items) ? log.items : []).forEach(item => {
        const row = document.createElement("section");
        row.className = "astra-log-item";
        const label = document.createElement("strong");
        const names = {web_search:"Web Search",calculator:"Calculator",text_analyze:"Text Analysis",gmail_search:"Gmail",calendar_events:"Google Calendar",github_repo_search:"GitHub Repository Search",github_repo_details:"GitHub Repository Details"};
        label.textContent = (names[item.tool] || item.tool || "Tool") + " · " + (item.status || "unknown");
        row.appendChild(label);
        if (item.query) { const query=document.createElement("small"); query.textContent="Query: "+item.query; row.appendChild(query); }
        if (Number.isInteger(item.resultCount)) { const count=document.createElement("small"); count.textContent=item.resultCount+" source(s) returned"; row.appendChild(count); }
        if (item.reason) { const reason=document.createElement("small"); reason.textContent="Reason: "+item.reason; row.appendChild(reason); }
        if (item.providers) { const providers=document.createElement("small"); providers.textContent="Providers: "+Object.entries(item.providers).map(([key,value])=>key+" "+value).join(" · "); row.appendChild(providers); }
        (Array.isArray(item.sources)?item.sources:[]).forEach(source=>{
          let url; try { url=new URL(source.url); } catch { return; }
          if (!["https:","http:"].includes(url.protocol)) return;
          const link=document.createElement("a"); link.href=url.href; link.target="_blank"; link.rel="noopener noreferrer"; link.textContent=source.title || "Source"; row.appendChild(link);
        });
        card.appendChild(row);
      });
      if (!log.items?.length) { const none=document.createElement("small"); none.textContent="No external tools were used for this answer."; card.appendChild(none); }
      logsList.appendChild(card);
    });
  }

  logsClearButton?.addEventListener("click", () => {
    if (!window.confirm("Delete all saved ASTRA activity logs from this browser?")) return;
    try { localStorage.removeItem(ASTRA_LOGS_KEY); } catch {}
    currentLogId = null;
    renderAstraLogs();
    if (logsNotice) logsNotice.textContent = "Saved logs cleared from this browser.";
  });


  const API_URL = typeof window.ASTRA_API_URL === "string"
    ? window.ASTRA_API_URL.trim()
    : "";

  if (!form || !input || !chat) return;

  document.addEventListener("astra:voice-transcript", event => {
    const transcript = typeof event.detail?.transcript === "string" ? event.detail.transcript.trim() : "";
    if (!transcript) return;
    if (busy) {
      queuedVoiceTranscript = transcript;
      return;
    }
    input.value = transcript;
    send(transcript);
  });

  if (window.ASTRAMemory) window.ASTRAMemory.ensureConversation();
  let history = window.ASTRAMemory ? window.ASTRAMemory.getCurrentMessages() : [];
  let cloudConversation = null;
  let cloudReady = false;
  let cloudInitPromise = null;
  let cloudOwnerId = null;
  let busy = false;
  let activeRequestController = null;
  let queuedVoiceTranscript = "";
  let activeAttachment = null;
  let currentDocument = null;
  let signedIn = document.body.dataset.authenticated === "true";
  const novaCapacityStatus = document.getElementById("novaCapacityStatus");
  const novaCapacityStorageKey = "astralore.nova.provider-capacity-reset.v1";
  let novaCapacityResetAt = 0;
  let novaCapacityTicker = null;
  let novaCapacityRefreshInFlight = false;
  let novaCapacityRefreshQueued = false;
  const novaStarsRemaining = document.getElementById("novaStarsRemaining");
  const novaStarsAllowance = document.getElementById("novaStarsAllowance");
  const novaStarsPlan = document.getElementById("novaStarsPlan");
  const novaStarsCooldown = document.getElementById("novaStarsCooldown");
  const novaStarsReset = document.getElementById("novaStarsReset");
  const novaStarsNotice = document.getElementById("novaStarsNotice");
  const novaStarsMeterFill = document.getElementById("novaStarsMeterFill");
  const novaStarsRefresh = document.getElementById("novaStarsRefresh");
  const novaAccountStatusBanner = document.getElementById("novaAccountStatus");
  let novaAccountResetAt = 0;
  let novaAccountStatus = null;
  let novaAccountTicker = null;
  let novaAccountRefreshInFlight = false;


  function formatNovaResetDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Not scheduled" : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  function syncNovaAccountLock() {
    const active = novaAccountResetAt > Date.now();
    if (novaStarsCooldown) novaStarsCooldown.textContent = active
      ? "Resets in " + formatNovaCapacityCountdown(novaAccountResetAt - Date.now())
      : "Available";
    if (active) {
      form?.classList.add("nova-account-locked");
      if (novaAccountStatusBanner) {
        novaAccountStatusBanner.hidden = false;
        novaAccountStatusBanner.textContent = "NOVA ACCOUNT LIMIT · YOUR STARS HAVE RUN OUT · RESET IN " +
          formatNovaCapacityCountdown(novaAccountResetAt - Date.now());
      }
      if (!busy) {
        if (input) input.disabled = true;
        const submit = form?.querySelector("button[type='submit']");
        if (submit) submit.disabled = true;
        const attach = document.getElementById("astraAttachButton");
        if (attach) attach.disabled = true;
      }
      return true;
    }
    form?.classList.remove("nova-account-locked");
    if (novaAccountStatusBanner) novaAccountStatusBanner.hidden = true;
    if (novaCapacityResetAt <= Date.now()) {
      if (!busy) {
        if (input) input.disabled = false;
        const submit = form?.querySelector("button[type='submit']");
        if (submit) submit.disabled = false;
        const attach = document.getElementById("astraAttachButton");
        if (attach) attach.disabled = false;
      }
    }
    return false;
  }

  function renderNovaStarsStatus(status) {
    if (!status) return;
    novaAccountStatus = status;
    const limit = Number(status.starLimit ?? 0);
    const remaining = Math.max(0, Number(status.remainingStars ?? 0));
    const used = Math.max(0, limit - remaining);
    const plan = String(status.plan || "free").toLowerCase();
    const resetAt = status.resetAt ? new Date(status.resetAt).getTime() : 0;
    novaAccountResetAt = status.cooldownActive && Number.isFinite(resetAt) ? resetAt : 0;
    if (novaStarsRemaining) novaStarsRemaining.textContent = remaining.toLocaleString();
    if (novaStarsAllowance) novaStarsAllowance.textContent = "of " + limit.toLocaleString() + " Stars";
    if (novaStarsPlan) novaStarsPlan.textContent = plan === "paid" ? "Paid" : "Free";
    if (novaStarsReset) novaStarsReset.textContent = novaAccountResetAt > Date.now() ? formatNovaResetDate(novaAccountResetAt) : "Not scheduled";
    if (novaStarsMeterFill) novaStarsMeterFill.style.width = (limit > 0 ? Math.min(100, (used / limit) * 100) : 0) + "%";
    if (novaStarsNotice) novaStarsNotice.textContent = novaAccountResetAt > Date.now()
      ? "Your allowance is exhausted. Nova will be available again when this account's cooldown ends."
      : "Stars are account-specific. Shared Nova provider availability is tracked separately.";
    syncNovaAccountLock();
    if (novaAccountTicker) clearInterval(novaAccountTicker);
    if (novaAccountResetAt > Date.now()) {
      novaAccountTicker = setInterval(() => {
        if (!syncNovaAccountLock()) {
          clearInterval(novaAccountTicker);
          novaAccountTicker = null;
          refreshNovaStarsStatus();
        }
        if (novaStarsReset && novaAccountResetAt > Date.now()) {
          novaStarsReset.textContent = formatNovaResetDate(novaAccountResetAt);
        }
      }, 1000);
    }
  }

  async function refreshNovaStarsStatus() {
    if (!API_URL || novaAccountRefreshInFlight) return;
    const auth = window.ASTRASupabase?.auth;
    if (!auth) return;
    novaAccountRefreshInFlight = true;
    if (novaStarsNotice) novaStarsNotice.textContent = "Loading your Stars balance…";
    try {
      const session = await auth.getSession();
      const token = session?.data?.session?.access_token;
      if (!token) {
        if (novaStarsRemaining) novaStarsRemaining.textContent = "—";
        if (novaStarsAllowance) novaStarsAllowance.textContent = "Sign in to view your allowance.";
        if (novaStarsPlan) novaStarsPlan.textContent = "—";
        if (novaStarsReset) novaStarsReset.textContent = "—";
        if (novaStarsNotice) novaStarsNotice.textContent = "Your Stars balance is private to your signed-in account.";
        novaAccountResetAt = 0;
        syncNovaAccountLock();
        return;
      }
      const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/nova/credits", {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" },
        cache: "no-store"
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.credits) throw new Error(payload.error || "Stars balance is temporarily unavailable.");
      renderNovaStarsStatus(payload.credits);
    } catch (error) {
      if (novaStarsNotice) novaStarsNotice.textContent = error.message || "Stars balance is temporarily unavailable.";
    } finally {
      novaAccountRefreshInFlight = false;
    }
  }

  function nextEstimatedNovaResetAt(now = Date.now()) {
    const reset = new Date(now);
    reset.setUTCHours(24, 0, 0, 0);
    return reset.getTime();
  }

  function formatNovaCapacityCountdown(milliseconds) {
    const total = Math.max(0, Math.ceil(milliseconds / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return [hours, minutes, seconds].map(value => String(value).padStart(2, "0")).join(":");
  }

  function renderNovaCapacityLock() {
    const remaining = novaCapacityResetAt - Date.now();
    const locked = novaCapacityResetAt > 0 && remaining > 0;
    if (!locked) {
      novaCapacityResetAt = 0;
      try { localStorage.removeItem(novaCapacityStorageKey); } catch {}
      if (novaCapacityStatus) novaCapacityStatus.hidden = true;
      form?.classList.remove("nova-capacity-locked");
      if (novaAccountResetAt > Date.now()) { syncNovaAccountLock(); return false; }
      if (!busy) {
        if (input) input.disabled = false;
        const submit = form?.querySelector("button[type='submit']");
        if (submit) submit.disabled = false;
        const attach = document.getElementById("astraAttachButton");
        if (attach) attach.disabled = false;
      }
      return false;
    }
    if (novaCapacityStatus) {
      novaCapacityStatus.hidden = false;
      novaCapacityStatus.textContent =
        "NOVA AI · SHARED DAILY USAGE LIMIT REACHED · ESTIMATED RESET IN " +
        formatNovaCapacityCountdown(remaining) + " UTC · TEXT INPUT PAUSED UNTIL RESET";
    }
    form?.classList.add("nova-capacity-locked");
    if (!busy) {
      if (input) input.disabled = true;
      const submit = form?.querySelector("button[type='submit']");
      if (submit) submit.disabled = true;
      const attach = document.getElementById("astraAttachButton");
      if (attach) attach.disabled = true;
    }
    return true;
  }

  function activateNovaCapacityLock(capacity = {}) {
    const suppliedReset = Number(capacity?.resetAt);
    novaCapacityResetAt = Number.isFinite(suppliedReset) && suppliedReset > Date.now()
      ? suppliedReset
      : nextEstimatedNovaResetAt();
    try { localStorage.setItem(novaCapacityStorageKey, String(novaCapacityResetAt)); } catch {}
    renderNovaCapacityLock();
    if (!novaCapacityTicker) {
      novaCapacityTicker = setInterval(() => {
        if (!renderNovaCapacityLock()) {
          clearInterval(novaCapacityTicker);
          novaCapacityTicker = null;
          refreshNovaProviderCapacity();
        }
      }, 1000);
    }
  }

  function clearNovaCapacityLock() {
    novaCapacityResetAt = 0;
    try { localStorage.removeItem(novaCapacityStorageKey); } catch {}
    renderNovaCapacityLock();
    if (novaCapacityTicker) {
      clearInterval(novaCapacityTicker);
      novaCapacityTicker = null;
    }
  }

  async function refreshNovaProviderCapacity() {
    if (!API_URL) return;
    if (novaCapacityRefreshInFlight) { novaCapacityRefreshQueued = true; return; }
    novaCapacityRefreshInFlight = true;
    try {
      // This endpoint exposes only shared provider availability, not account data.
      // Fetch it independently of Supabase so the countdown appears during auth boot.
      const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/nova/provider-capacity", {
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.capacity) return;
      if (data.capacity.available === false) {
        activateNovaCapacityLock(data.capacity);
      } else if (data.capacity.supported === true) {
        clearNovaCapacityLock();
      }
    } catch (error) {
      console.warn("Nova provider-capacity status is temporarily unavailable.", error);
    } finally {
      novaCapacityRefreshInFlight = false;
      if (novaCapacityRefreshQueued) {
        novaCapacityRefreshQueued = false;
        refreshNovaProviderCapacity();
      }
    }
  }

  try {
    const savedReset = Number(localStorage.getItem(novaCapacityStorageKey) || 0);
    if (savedReset > Date.now()) activateNovaCapacityLock({ resetAt: savedReset });
    else localStorage.removeItem(novaCapacityStorageKey);
  } catch {}
  // Subscribe directly to Supabase as well as the page-level auth events. The
  // auth bootstrap script can emit its one-time "astra-auth-ready" event before
  // this large page script has finished loading, so this subscription guarantees
  // an INITIAL_SESSION callback even when that custom event was missed.
  try {
    window.ASTRASupabase?.auth?.onAuthStateChange((_event, session) => {
      if (session?.access_token) refreshNovaProviderCapacity();
    });
  } catch (error) {
    console.warn("Nova provider-capacity auth subscription is unavailable.", error);
  }
  refreshNovaProviderCapacity();
  refreshNovaStarsStatus();
  novaStarsRefresh?.addEventListener("click", refreshNovaStarsStatus);
  document.querySelectorAll('[data-settings-target="stars"]').forEach(button => button.addEventListener("click", refreshNovaStarsStatus));
  setInterval(refreshNovaProviderCapacity, 60000);
  setInterval(refreshNovaStarsStatus, 60000);
  try {
    window.ASTRASupabase?.auth?.onAuthStateChange?.((_event, session) => {
      if (session?.access_token) refreshNovaStarsStatus();
      else {
        novaAccountResetAt = 0;
        novaAccountStatus = null;
        if (novaStarsRemaining) novaStarsRemaining.textContent = "—";
        if (novaStarsAllowance) novaStarsAllowance.textContent = "Sign in to view your allowance.";
        if (novaStarsPlan) novaStarsPlan.textContent = "—";
        if (novaStarsReset) novaStarsReset.textContent = "—";
        if (novaStarsNotice) novaStarsNotice.textContent = "Your Stars balance is private to your signed-in account.";
        syncNovaAccountLock();
      }
    });
  } catch (error) { console.warn("Nova Stars auth listener unavailable.", error); }
  // Nova is the single assistant and owns every conversation turn.
  // ASTRA's existing account, storage and service infrastructure remains intact.
  let agentMode = "nova";
  let novaWorkspaceId = null;
  let novaWorkspaceOwnerId = null;
  function setAgentMode() {
    agentMode = "nova";
    if (input) input.placeholder = "Message Nova or describe a coding task…";
    if (status && !busy) status.textContent = signedIn ? "NOVA · PREVIEW" : "NOVA · SIGN IN REQUIRED";
  }
  setAgentMode();
  function isNovaWorkspaceTask(message) {
    const value = String(message || "").trim();
    if (!value) return false;
    const softwareTarget = /\b(code|codebase|repo|repository|workspace|project|website|web page|landing page|static site|dashboard|admin panel|management system|portal|web app|application|app|program|script|function|component|bug|stack trace|package\.json|javascript|typescript|python|html|css|sql|api|database|react|node\.js)\b/i.test(value);
    const changeIntent = /\b(build|create|implement|edit|modify|change|update|fix|debug|repair|refactor|add|remove|delete|replace|migrate|upgrade|scaffold|run|execute|compile|test)\b/i.test(value);
    const explicitProjectBuild = /\b(build|create|scaffold|generate)\b.{0,45}\b(website|web app|application|app|project|repository|codebase)\b/i.test(value);
    return (softwareTarget && changeIntent) || explicitProjectBuild;
  }

  // Standalone HTML source files do not need a repository build runner.
  // Generate and validate their source through the static-project lane instead.
  function isStandaloneHtmlFileRequest(message) {
    const value = String(message || "").trim();
    const asksToCreate = /\b(?:create|make|generate|write|build)\b/i.test(value);
    const asksForHtmlFile = /\b(?:html|htm)\s+(?:file|page|document)\b/i.test(value) ||
      /\b(?:file|page|document)\s+(?:in|using|with)\s+html\b/i.test(value);
    const repositoryTask = /\b(?:repository|repo|codebase|workspace|pull request|branch)\b/i.test(value);
    return asksToCreate && asksForHtmlFile && !repositoryTask;
  }

  // The selected agent owns the complete conversation turn. Do not silently
  // route greetings, questions, or coding tasks back to ASTRA when Nova is selected.
  async function askNova(task, onStage, options = {}) {
    // Browser AI owns ordinary conversation turns locally. Keep this branch
    // ahead of hosted authentication/routing so simple questions never fall
    // through to the repository-only capability guard.
    if (options.mode === "chat" && window.ASTRAWebLLM?.isEnabled?.()) {
      onStage?.("Nova Browser AI · generating locally on this device", "active");
      const localResult = await window.ASTRAWebLLM.chat({
        question: task,
        history: Array.isArray(options.history) ? options.history : [],
        onToken: options.onToken,
        signal: activeRequestController?.signal
      });
      onStage?.("Nova Browser AI response received", "completed");
      return {
        ok: true,
        status: "answered",
        reply: localResult.reply,
        provider: localResult.provider || "webllm-browser",
        model: localResult.model || null,
        activity: [],
        trace: []
      };
    }
    if (window.ASTRAWebLLM?.isEnabled?.()) {
      throw new Error("Nova Browser AI currently provides local text chat only. It cannot yet inspect or modify repositories or run project checks. Turn off Browser AI to use the hosted Nova route when inference is configured.");
    }
    const sessionResult = await window.ASTRASupabase?.auth?.getSession?.();
    const token = sessionResult?.data?.session?.access_token;
    if (!token) throw new Error("Sign in to use Nova.");
    const userResult = await window.ASTRASupabase.auth.getUser();
    const userId = userResult?.data?.user?.id;
    if (typeof task !== "string" || task.length > 8000) throw new Error("Nova requests are limited to 8,000 characters.");
    if (!userId) throw new Error("Your ASTRA account could not be verified.");
    const headers = { "Content-Type": "application/json", "Authorization": "Bearer " + token };
    if (options.mode === "chat") {
      onStage?.("Nova conversational mode · no project execution required", "active");
      const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/nova/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: task,
          history: Array.isArray(options.history) ? options.history.slice(-12) : []
        }),
        signal: activeRequestController?.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const failure = new Error(data.error || "Nova conversation failed.");
        failure.code = data.code || "";
        failure.capacity = data.capacity || null;
        failure.responseStatus = response.status;
        throw failure;
      }
      onStage?.("Nova response received", "completed");
      return data;
    }
    if (novaWorkspaceOwnerId !== userId) { novaWorkspaceId = null; novaWorkspaceOwnerId = userId; }
    const storageKey = "astralore.nova.workspace.v1." + userId;
    try { novaWorkspaceId = novaWorkspaceId || localStorage.getItem(storageKey); } catch {}
    if (!novaWorkspaceId) {
      onStage?.("Creating your private Nova workspace", "active");
      const created = await fetch(API_URL.replace(/\/+$/, "") + "/agent/nova/workspaces", {
        method: "POST", headers, body: JSON.stringify({ name: "Nova coding workspace" }),
        signal: activeRequestController?.signal
      });
      const createdData = await created.json().catch(() => ({}));
      if (!created.ok || !createdData.workspace?.workspaceId) throw new Error(createdData.error || "Nova could not create your private workspace.");
      novaWorkspaceId = createdData.workspace.workspaceId;
      try { localStorage.setItem(storageKey, novaWorkspaceId); } catch {}
    }
    onStage?.("Inspecting repository workspace and planning the change", "active");
    const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/nova/run", {
      method: "POST",
      headers: { ...headers, "Accept": "text/event-stream" },
      body: JSON.stringify({ task, workspaceId: novaWorkspaceId }),
      signal: activeRequestController?.signal
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      const error = new Error(failure.error || "Nova coding request failed.");
      error.code = failure.code || "";
      error.capacity = failure.capacity || null;
      error.responseStatus = response.status;
      throw error;
    }
    let data = null;
    if (response.headers.get("content-type")?.includes("text/event-stream") && response.body?.getReader) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const labels = {
        inspect: "Inspecting repository files and project structure",
        plan: "Planning the engineering work",
        checkpoint: "Creating a rollback checkpoint",
        edit: "Applying multi-file code changes",
        verify: "Running isolated build and test checks",
        diagnose: "Analyzing failures and preparing a repair",
        rollback: "Restoring the last safe checkpoint"
      };
      const handleFrame = frame => {
        const lines = frame.split("\n");
        const eventName = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
        const dataLine = lines.find(line => line.startsWith("data:"));
        if (!dataLine) return;
        let payload;
        try { payload = JSON.parse(dataLine.slice(5).trim()); } catch { return; }
        if (eventName === "activity") {
          const label = labels[payload.stage] || "Nova · " + String(payload.stage || "working");
          onStage?.(label, payload.ok ? "completed" : "active");
          if (payload.stage === "plan" && Array.isArray(payload.steps)) {
            payload.steps.slice(0, 20).forEach((step, index) => {
              onStage?.("Plan " + (index + 1) + ": " + String(step.title || "Engineering step"), "active");
            });
          }
          if (payload.stage === "edit" && Array.isArray(payload.files)) {
            payload.files.slice(0, 20).forEach(path => onStage?.("Updating " + String(path).slice(0, 160), "completed"));
          }
          if (payload.stage === "verify" && Array.isArray(payload.checks)) {
            payload.checks.forEach(check => onStage?.(
              String(check.check || "Check") + (check.ok ? " passed" : " failed"),
              check.ok ? "completed" : "failed"
            ));
          }
        } else if (eventName === "result") {
          data = payload;
        } else if (eventName === "error") {
          const failure = new Error(payload.error || "Nova coding task failed.");
          failure.code = payload.code || "";
          failure.capacity = payload.capacity || null;
          throw failure;
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        let boundary;
        while ((boundary = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          handleFrame(frame);
        }
        if (done) break;
      }
    } else {
      data = await response.json().catch(() => ({}));
      for (const item of Array.isArray(data.trace) ? data.trace : []) {
        onStage?.("Nova · " + String(item.stage), item.ok ? "completed" : "failed");
      }
    }
    if (!data) throw new Error("Nova's live work stream ended before a final result arrived.");
    onStage?.(data.ok ? "Verified project changes are ready" : "Nova could not verify the project", data.ok ? "completed" : "failed");
    return data;
  }
  async function initializeNovaWorkspaceForUser(user) {
    const userId = user?.id;
    if (!userId || !API_URL || !window.ASTRASupabase) return null;
    if (novaWorkspaceOwnerId !== userId) {
      novaWorkspaceId = null;
      novaWorkspaceOwnerId = userId;
    }
    const storageKey = "astralore.nova.workspace.v1." + userId;
    try { novaWorkspaceId = novaWorkspaceId || localStorage.getItem(storageKey); } catch {}
    if (novaWorkspaceId) return novaWorkspaceId;
    try {
      const sessionResult = await window.ASTRASupabase.auth.getSession();
      const token = sessionResult?.data?.session?.access_token;
      if (!token) return null;
      const response = await fetch(API_URL.replace(/\/+$/, "") + "/agent/nova/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({ name: "Nova coding workspace" })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.workspace?.workspaceId) {
        throw new Error(data.error || "Nova workspace could not be connected.");
      }
      novaWorkspaceId = data.workspace.workspaceId;
      try { localStorage.setItem(storageKey, novaWorkspaceId); } catch {}
      return novaWorkspaceId;
    } catch (error) {
      console.warn("Nova workspace auto-connect is unavailable; it will retry on the first coding task.", error);
      return null;
    }
  }

  async function initializeCloudArchive() {
    if (!window.ASTRACloud || !window.ASTRASupabase) return;
    if (cloudInitPromise) return cloudInitPromise;
    cloudInitPromise = (async () => {
      try {
        const user = await window.ASTRACloud.requireUser();
        signedIn = true;
        if (cloudReady && cloudOwnerId === user.id) {
          // Supabase emits auth-changed for token refreshes too. Refresh only the
          // archive list; never clear or replace the conversation currently open.
          await refreshCloudArchive();
          return;
        }
        if (cloudOwnerId && cloudOwnerId !== user.id) {
          cloudReady = false;
          cloudConversation = null;
          history = [];
          chat.querySelectorAll(".astra-message").forEach(message => message.remove());
          if (welcome) welcome.hidden = false;
        }
        const preferredConversationId = cloudOwnerId === user.id ? cloudConversation?.id : null;
        cloudOwnerId = user.id;
        const conversations = await window.ASTRACloud.listConversations();
        cloudConversation = conversations.find(item => item.id === preferredConversationId) ||
          conversations[0] || await window.ASTRACloud.createConversation("New conversation");
        history = await window.ASTRACloud.loadMessages(cloudConversation.id);
        cloudReady = true;
        chat.querySelectorAll(".astra-message").forEach(message => message.remove());
        history.slice(-100).forEach((item, offset) => {
          const index = history.length - Math.min(history.length, 100) + offset;
          renderStoredMessage(item, index);
        });
        if (welcome) welcome.hidden = history.length > 0;
        await refreshCloudArchive();
        if (status) status.textContent = "CLOUD SYNC · " + (user.email || "SIGNED IN");
      } catch (error) {
        cloudReady = false;
        if (status) status.textContent = "LOCAL MODE · " + (error.message || "CLOUD UNAVAILABLE");
      } finally {
        cloudInitPromise = null;
      }
    })();
    return cloudInitPromise;
  }

  function createArchiveRow(item, isCloud) {
    const row = document.createElement("div");
    row.className = "archive-row";
    row.dataset.rowId = item.id;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "archive-conversation" + ((isCloud ? item.id === cloudConversation?.id : item.id === window.ASTRAMemory?.getCurrentConversationId()) ? " active" : "");
    if (isCloud) open.dataset.cloudConversationId = item.id;
    else open.dataset.conversationId = item.id;
    const title = document.createElement("span");
    title.className = "archive-conversation-title";
    title.textContent = item.title || "Conversation";
    const meta = document.createElement("small");
    meta.textContent = new Date(isCloud ? item.updated_at : item.updatedAt).toLocaleDateString();
    open.append(title, meta);
    const more = document.createElement("button");
    more.type = "button";
    more.className = "archive-more";
    more.textContent = "⋯";
    more.setAttribute("aria-label", "Conversation options");
    more.setAttribute("aria-expanded", "false");
    const menu = document.createElement("div");
    menu.className = "archive-menu";
    menu.hidden = true;
    [["edit","Rename"],["share","Share"],["delete","Delete"]].forEach(([action,label]) => {
      const option = document.createElement("button");
      option.type = "button";
      option.dataset.chatAction = action;
      option.dataset.chatId = item.id;
      option.dataset.cloud = isCloud ? "true" : "false";
      option.textContent = label;
      if (action === "delete") option.className = "archive-menu-danger";
      menu.appendChild(option);
    });
    more.addEventListener("click", event => {
      event.stopPropagation();
      const willOpen = menu.hidden;
      archiveList.querySelectorAll(".archive-menu").forEach(node => { node.hidden = true; });
      archiveList.querySelectorAll(".archive-more").forEach(node => node.setAttribute("aria-expanded","false"));
      menu.hidden = !willOpen;
      more.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });
    row.append(open, more, menu);
    return row;
  }

  async function refreshCloudArchive() {
    if (!cloudReady || !window.ASTRACloud) return;
    const query = archiveSearch ? archiveSearch.value.trim() : "";
    const conversations = await window.ASTRACloud.listConversations();
    archiveList.replaceChildren();
    const matching = query
      ? await window.ASTRACloud.searchMessages(query)
      : [];
    const ids = query ? [...new Set(matching.map(item => item.conversation_id))] : conversations.map(item => item.id);
    const shown = conversations.filter(item => ids.includes(item.id));
    if (!shown.length) {
      const empty = document.createElement("p");
      empty.className = "archive-empty";
      empty.textContent = query ? "No matching conversations." : "Your cloud conversations will appear here.";
      archiveList.appendChild(empty);
      return;
    }
    shown.forEach(item => archiveList.appendChild(createArchiveRow(item, true)));
  }

  function appendInline(parent, text) {
    const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(.+?)\*\*|~~(.+?)~~|\*(.+?)\*|`([^`]+)`/g;
    const source = String(text);
    let lastIndex = 0;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      parent.appendChild(document.createTextNode(source.slice(lastIndex, match.index)));
      if (match[1] && match[2]) {
        try {
          const url = new URL(match[2]);
          if (url.protocol === "https:" || url.protocol === "http:") {
            const link = document.createElement("a");
            link.href = url.href;
            link.textContent = match[1];
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            parent.appendChild(link);
          } else parent.appendChild(document.createTextNode(match[0]));
        } catch { parent.appendChild(document.createTextNode(match[0])); }
      } else if (match[3]) {
        const strong = document.createElement("strong");
        strong.textContent = match[3];
        parent.appendChild(strong);
      } else if (match[4]) {
        const deleted = document.createElement("del");
        deleted.textContent = match[4];
        parent.appendChild(deleted);
      } else if (match[5]) {
        const italic = document.createElement("em");
        italic.textContent = match[5];
        parent.appendChild(italic);
      } else if (match[6]) {
        const code = document.createElement("code");
        code.textContent = match[6];
        parent.appendChild(code);
      }
      lastIndex = pattern.lastIndex;
    }
    parent.appendChild(document.createTextNode(source.slice(lastIndex)));
  }

  function normalizeFlowchartLabel(value) {
    let label = String(value || "")
      .replace(/<br\s*\/?\s*>/gi, " ")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
      .replace(/([A-Za-z])([0-9])/g, "$1 $2")
      .replace(/([0-9])([A-Za-z])/g, "$1 $2")
      .replace(/[_]+/g, " ")
      .replace(/\s*[-–—]\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    // Split common biology terms even when the model emits one glued token,
    // e.g. "SunlightWaterCO2" or "ChlorophyllinThylakoids".
    const vocabulary = [
      "photosynthesis", "sunlight", "light", "energy", "water", "carbon", "dioxide",
      "chlorophyll", "thylakoids", "stroma", "glucose", "oxygen", "released",
      "produced", "absorbed", "used", "lightdependent", "reaction", "reactions",
      "calvin", "cycle", "atp", "nadph", "nadp", "adp", "co2", "h2o", "o2", "phosphate", "molecules",
      "plant", "leaf", "green", "pigment", "converted", "chemical", "stored"
    ].sort((a, b) => b.length - a.length);
    const vocabularyPattern = new RegExp("(" + vocabulary.join("|") + ")", "gi");
    label = label.replace(/^[A-Za-z0-9]+$/, token => {
      const parts = token.match(vocabularyPattern);
      if (!parts || parts.join("").toLowerCase() !== token.toLowerCase()) return token;
      return parts.join(" ");
    });

    // Restore standard chemical notation after tokenization.
    label = label
      .replace(/\bH\s*2\s*O\b/gi, "H₂O")
      .replace(/\bCO\s*2\b/gi, "CO₂")
      .replace(/\bO\s*2\b/gi, "O₂")
      .replace(/\bNAD\s*P\s*H\b/gi, "NADPH")
      .replace(/\bNAD\s*P\b/gi, "NADP")
      .replace(/\bA\s*T\s*P\b/gi, "ATP")
      .replace(/\bA\s*D\s*P\b/gi, "ADP");

    const phrases = [
      [/sunlight\s*energy/gi, "Sunlight"],
      [/water\s*H₂O/gi, "Water (H₂O)"],
      [/carbon\s*dioxide\s*CO₂/gi, "Carbon Dioxide (CO₂)"],
      [/chlorophyll\s*in\s*thylakoids/gi, "Chlorophyll in Thylakoids"],
      [/oxygen\s*O₂\s*released/gi, "Oxygen (O₂) released"]
    ];
    for (const [pattern, phrase] of phrases) label = label.replace(pattern, phrase);
    return label.replace(/\s+/g, " ").trim();
  }

  function renderMermaidDiagram(container, source) {
    const lines = String(source || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const header = lines[0]?.match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL)$/i);
    if (!header) return false;
    const nodes = new Map(), edges = [];
    // Support labeled Mermaid arrows such as A -->|mitosis| B.
    const edgePattern = /^([A-Za-z][\w-]*)(?:\[([^\]]+)\]|\{([^}]+)\}|\(([^)]+)\))?\s*(?:-->|---|-.->)\s*(?:\|([^|]*)\|\s*)?([A-Za-z][\w-]*)(?:\[([^\]]+)\]|\{([^}]+)\}|\(([^)]+)\))?$/;
    for (const line of lines.slice(1)) {
      const match = line.match(edgePattern);
      if (!match) continue;
      const from = match[1], to = match[6], edgeLabel = String(match[5] || "").trim();
      if (!nodes.has(from)) nodes.set(from, match[2] || match[3] || match[4] || from);
      if (!nodes.has(to)) nodes.set(to, match[7] || match[8] || match[9] || to);
      if (!edges.some(edge => edge[0] === from && edge[1] === to)) edges.push([from, to, edgeLabel]);
    }
    if (!edges.length || nodes.size > 36) return false;
    // Keep the main progression acyclic for layout, but preserve legitimate
    // feedback/recycling edges as an explicit loop note instead of rejecting
    // the entire Mermaid diagram.
    const layoutEdges = [];
    const reaches = (start, target) => {
      const pending = [start], seen = new Set();
      while (pending.length) {
        const current = pending.pop();
        if (current === target) return true;
        if (seen.has(current)) continue;
        seen.add(current);
        for (const [from, to] of layoutEdges) if (from === current) pending.push(to);
      }
      return false;
    };
    const feedbackEdges = [];
    for (const edge of edges) {
      if (edge[0] === edge[1] || reaches(edge[1], edge[0])) feedbackEdges.push(edge);
      else layoutEdges.push(edge);
    }
    const indegree = new Map([...nodes.keys()].map(id => [id, 0]));
    const outgoing = new Map([...nodes.keys()].map(id => [id, []]));
    for (const [from, to] of layoutEdges) { outgoing.get(from).push(to); indegree.set(to, indegree.get(to) + 1); }
    const queue = [...nodes.keys()].filter(id => indegree.get(id) === 0);
    const layer = new Map(queue.map(id => [id, 0]));
    let visited = 0;
    while (queue.length) {
      const id = queue.shift(); visited += 1;
      for (const next of outgoing.get(id)) {
        layer.set(next, Math.max(layer.get(next) || 0, (layer.get(id) || 0) + 1));
        indegree.set(next, indegree.get(next) - 1);
        if (indegree.get(next) === 0) queue.push(next);
      }
    }
    if (visited !== nodes.size) return false;
    const horizontal = /^(LR|RL)$/i.test(header[1]);
    const maxLayer = Math.max(...layer.values());
    const wrapper = document.createElement("section");
    wrapper.className = "astra-diagram-card";
    wrapper.setAttribute("role", "group");
    wrapper.setAttribute("aria-label", "Connected flowchart");
    const heading = document.createElement("div");
    heading.className = "astra-diagram-heading";
    heading.textContent = "VISUAL EXPLANATION · FLOWCHART";
    wrapper.appendChild(heading);
    const graph = document.createElement("div");
    graph.className = "astra-diagram-graph" + (horizontal ? " is-horizontal" : "");
    for (let index = 0; index <= maxLayer; index += 1) {
      const lane = document.createElement("div");
      lane.className = "astra-diagram-layer";
      lane.setAttribute("aria-label", "Flowchart stage " + (index + 1));
      const layerIds = [...nodes.keys()].filter(id => layer.get(id) === index);
      // Plus operators are semantic and topic-agnostic: ASTRA marks combined
      // inputs with + edges that converge on the same downstream node.
      const plusGroups = new Map();
      for (const [from, to, label] of edges) {
        if (label === "+" && layer.get(from) === index) {
          if (!plusGroups.has(to)) plusGroups.set(to, new Set());
          plusGroups.get(to).add(from);
        }
      }
      const plusSources = [...plusGroups.values()].find(group => group.size >= 2);
      const renderNode = (parent, id) => {
        const node = document.createElement("div");
        node.className = "astra-diagram-node";
        node.dataset.nodeId = id;
        node.textContent = normalizeFlowchartLabel(nodes.get(id));
        parent.appendChild(node);
      };
      if (plusSources) {
        const group = document.createElement("div");
        group.className = "astra-diagram-reactant-group";
        group.setAttribute("aria-label", "Inputs combined");
        let added = 0;
        for (const id of layerIds) {
          if (!plusSources.has(id)) continue;
          if (added++ > 0) {
            const plus = document.createElement("span");
            plus.className = "astra-diagram-plus";
            plus.textContent = "+";
            plus.setAttribute("aria-label", "plus");
            group.appendChild(plus);
          }
          renderNode(group, id);
        }
        lane.appendChild(group);
        layerIds.filter(id => !plusSources.has(id)).forEach(id => renderNode(lane, id));
      } else {
        layerIds.forEach(id => renderNode(lane, id));
      }
      const labels = [...new Set(edges.filter(([from, to, label]) => label && label !== "+" && layer.get(from) === index && layer.get(to) === index + 1).map(edge => edge[2]))];
      if (labels.length) {
        const labelRow = document.createElement("div");
        labelRow.className = "astra-diagram-edge-labels";
        labels.forEach(value => {
          const chip = document.createElement("span");
          chip.className = "astra-diagram-edge-label";
          chip.textContent = normalizeFlowchartLabel(value);
          labelRow.appendChild(chip);
        });
        lane.appendChild(labelRow);
      }
      graph.appendChild(lane);
      if (index < maxLayer) {
        const arrow = document.createElement("div");
        arrow.className = "astra-diagram-layer-connector";
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = horizontal ? "→" : "↓";
        graph.appendChild(arrow);
      }
    }
    wrapper.appendChild(graph);
    if (feedbackEdges.length) {
      const loopNote = document.createElement("div");
      loopNote.className = "astra-diagram-loop-note";
      loopNote.textContent = "↺ Feedback: " + feedbackEdges.map(([from, to]) => normalizeFlowchartLabel(nodes.get(from)) + " → " + normalizeFlowchartLabel(nodes.get(to))).join(" · ");
      loopNote.setAttribute("aria-label", feedbackEdges.map(([from, to]) => normalizeFlowchartLabel(nodes.get(from)) + " returns to " + normalizeFlowchartLabel(nodes.get(to))).join("; "));
      wrapper.appendChild(loopNote);
    }
    const details = document.createElement("details");
    details.className = "astra-diagram-source";
    const summary = document.createElement("summary");
    summary.textContent = "View diagram source";
    const pre = document.createElement("pre");
    pre.textContent = source;
    details.append(summary, pre);
    wrapper.appendChild(details);
    container.appendChild(wrapper);
    return true;
  }

  function appendResearchCitations(container, sources) {
    const validSources = (Array.isArray(sources) ? sources : []).slice(0, 6).map(source => {
      try {
        const url = new URL(String(source?.url || ""));
        if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
        return { url: url.href, title: String(source.title || "Source").slice(0, 180), provider: String(source.provider || "").slice(0, 40) };
      } catch { return null; }
    }).filter(Boolean);
    if (!validSources.length) return;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest("a,pre,code,button,.astra-research-sources,.astra-diagram-card")) continue;
      if (/\[\d{1,2}\]/.test(node.nodeValue || "")) textNodes.push(node);
    }
    textNodes.forEach(node => {
      const sourceText = node.nodeValue;
      const pattern = /\[(\d{1,2})\]/g;
      let match, last = 0;
      const fragment = document.createDocumentFragment();
      while ((match = pattern.exec(sourceText))) {
        const index = Number(match[1]) - 1;
        if (!validSources[index]) continue;
        fragment.appendChild(document.createTextNode(sourceText.slice(last, match.index)));
        const link = document.createElement("a");
        link.className = "astra-inline-citation";
        link.href = validSources[index].url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "[" + match[1] + "]";
        link.setAttribute("aria-label", "Open source " + match[1] + ": " + validSources[index].title);
        fragment.appendChild(link);
        last = pattern.lastIndex;
      }
      if (last) {
        fragment.appendChild(document.createTextNode(sourceText.slice(last)));
        node.parentNode?.replaceChild(fragment, node);
      }
    });
    const panel = document.createElement("details");
    panel.className = "astra-research-sources";
    panel.open = false;
    const heading = document.createElement("summary");
    heading.className = "astra-research-sources-toggle";
    heading.setAttribute("aria-label", "Expand or collapse sources");
    const title = document.createElement("span");
    title.textContent = "SOURCES (" + validSources.length + ")";
    const icon = document.createElement("span");
    icon.className = "astra-sources-chevron";
    icon.setAttribute("aria-hidden", "true");
    heading.append(title, icon);
    panel.appendChild(heading);
    const list = document.createElement("ol");
    list.className = "astra-research-sources-list";
    validSources.forEach(source => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = source.title;
      item.appendChild(link);
      if (source.provider) {
        const provider = document.createElement("small");
        provider.textContent = source.provider;
        item.appendChild(provider);
      }
      list.appendChild(item);
    });
    panel.appendChild(list);
    container.appendChild(panel);
  }


  function renderAstraChart(container, source) {
    let chart;
    try {
      if (String(source || "").length > 30000) return false;
      chart = JSON.parse(source);
    } catch { return false; }
    if (!chart || typeof chart !== "object" || !Array.isArray(chart.data) ||
        !chart.data.length || chart.data.length > 80 || !Array.isArray(chart.series) ||
        !chart.series.length || chart.series.length > 6) return false;
    const type = String(chart.chartType || "").toLowerCase();
    const normalizedType = type === "histogram" ? "bar" : type;
    if (!["bar", "line", "scatter", "pie"].includes(normalizedType)) return false;
    const xKey = String(chart.xKey || "");
    if (normalizedType !== "pie" && (!xKey || !chart.data.every(row => row && Object.prototype.hasOwnProperty.call(row, xKey)))) return false;
    const series = chart.series.filter(item => item && typeof item.dataKey === "string" &&
      chart.data.every(row => row && Object.prototype.hasOwnProperty.call(row, item.dataKey) &&
        row[item.dataKey] !== null && row[item.dataKey] !== "" && Number.isFinite(Number(row[item.dataKey]))));
    if (!series.length || (normalizedType === "pie" && series.length !== 1)) return false;
    const values = series.flatMap(item => chart.data.map(row => Number(row[item.dataKey])));
    if (!values.every(Number.isFinite) || (normalizedType === "pie" && values.some(value => value < 0))) return false;
    const width = 760, height = normalizedType === "pie" ? 380 : 420;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", String(chart.title || "Data visualization"));
    svg.style.cssText = "display:block;width:100%;height:auto;max-height:430px;overflow:visible";
    const add = (tag, attrs, text) => {
      const node = document.createElementNS(ns, tag);
      Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, String(value)));
      if (text !== undefined) node.textContent = String(text);
      svg.appendChild(node);
      return node;
    };
    const palette = ["#3987c9", "#16a085", "#e09f3e", "#d65a83", "#3987c9", "#8a9b0f"];
    add("text", { x: 28, y: 30, fill: "currentColor", "font-size": 19, "font-weight": 700 }, chart.title || "Data visualization");
    const legendY = normalizedType === "pie" ? 350 : 392;
    if (normalizedType === "pie") {
      const key = series[0].dataKey;
      const total = chart.data.reduce((sum, row) => sum + Math.max(0, Number(row[key])), 0);
      if (!(total > 0)) return false;
      let angle = -Math.PI / 2;
      const cx = 300, cy = 190, radius = 132;
      chart.data.forEach((row, index) => {
        const value = Math.max(0, Number(row[key]));
        if (!value) return;
        const next = angle + value / total * Math.PI * 2;
        const x1 = cx + radius * Math.cos(angle), y1 = cy + radius * Math.sin(angle);
        const x2 = cx + radius * Math.cos(next), y2 = cy + radius * Math.sin(next);
        const large = next - angle > Math.PI ? 1 : 0;
        add("path", { d: "M " + cx + " " + cy + " L " + x1 + " " + y1 + " A " + radius + " " + radius + " 0 " + large + " 1 " + x2 + " " + y2 + " Z", fill: palette[index % palette.length], stroke: "white", "stroke-width": 2 });
        angle = next;
      });
      chart.data.forEach((row, index) => {
        const y = 78 + index * 30;
        add("rect", { x: 500, y: y - 12, width: 12, height: 12, rx: 3, fill: palette[index % palette.length] });
        add("text", { x: 520, y, fill: "currentColor", "font-size": 13 }, String(row[xKey] ?? row.label ?? ("Item " + (index + 1))) + " · " + Number(row[key]));
      });
    } else {
      const left = 78, right = 730, top = 64, bottom = 300;
      const minValue = Math.min(0, ...values), maxValue = Math.max(0, ...values);
      const range = maxValue - minValue || 1;
      const y = value => bottom - (value - minValue) / range * (bottom - top);
      const scatterXValues = normalizedType === "scatter" ? chart.data.map(row => Number(row[xKey])) : [];
      if (normalizedType === "scatter" && !scatterXValues.every(Number.isFinite)) return false;
      const scatterMinX = normalizedType === "scatter" ? Math.min(...scatterXValues) : 0;
      const scatterRangeX = normalizedType === "scatter" ? (Math.max(...scatterXValues) - scatterMinX || 1) : 1;
      for (let tick = 0; tick <= 4; tick++) {
        const value = minValue + range * tick / 4;
        const py = y(value);
        add("line", { x1: left, y1: py, x2: right, y2: py, stroke: "currentColor", "stroke-opacity": .14, "stroke-dasharray": "3 5" });
        add("text", { x: left - 10, y: py + 4, fill: "currentColor", "font-size": 11, "text-anchor": "end" }, Number(value.toPrecision(3)).toString());
        if (normalizedType === "scatter") {
          const xValue = scatterMinX + scatterRangeX * tick / 4;
          const px = left + (right - left) * tick / 4;
          add("line", { x1: px, y1: top, x2: px, y2: bottom, stroke: "currentColor", "stroke-opacity": .10, "stroke-dasharray": "3 5" });
          add("text", { x: px, y: bottom + 22, fill: "currentColor", "font-size": 10, "text-anchor": "middle" }, Number(xValue.toPrecision(3)).toString());
        }
      }
      add("line", { x1: left, y1: bottom, x2: right, y2: bottom, stroke: "currentColor", "stroke-opacity": .5 });
      const x = index => left + (chart.data.length <= 1 ? .5 : index / (chart.data.length - 1)) * (right - left);
      const categoryX = index => left + ((index + .5) / chart.data.length) * (right - left);
      const pointX = (row, index) => normalizedType === "scatter"
        ? left + (Number(row[xKey]) - scatterMinX) / scatterRangeX * (right - left)
        : x(index);
      const groupWidth = (right - left) / chart.data.length;
      const formatValue = value => Number(value.toPrecision(4)).toString();
      if (normalizedType === "bar") {
        chart.data.forEach((row, index) => series.forEach((item, seriesIndex) => {
          const value = Number(row[item.dataKey]), baseY = y(0), valueY = y(value);
          const barWidth = Math.max(8, Math.min(72, groupWidth * .68 / series.length));
          const barX = categoryX(index) - (barWidth * series.length) / 2 + seriesIndex * barWidth;
          const bar = add("rect", { x: barX, y: Math.min(baseY, valueY), width: Math.max(4, barWidth - 6), height: Math.max(1, Math.abs(baseY - valueY)), rx: 5, fill: palette[seriesIndex % palette.length] });
          const tip = document.createElementNS(ns, "title");
          tip.textContent = String(row[xKey] ?? "Item") + ": " + formatValue(value);
          bar.appendChild(tip);
          add("text", { x: barX + (barWidth - 6) / 2, y: value >= 0 ? valueY - 9 : valueY + 17, fill: "currentColor", "font-size": 12, "font-weight": 700, "text-anchor": "middle" }, formatValue(value));
        }));
      } else {
        series.forEach((item, seriesIndex) => {
          const points = chart.data.map((row, index) => [pointX(row, index), y(Number(row[item.dataKey]))]);
          if (normalizedType === "line") add("polyline", { points: points.map(point => point.join(",")).join(" "), fill: "none", stroke: palette[seriesIndex % palette.length], "stroke-width": 3, "stroke-linecap": "round", "stroke-linejoin": "round" });
          points.forEach(([px, py], index) => {
            const value = Number(chart.data[index][item.dataKey]);
            const point = add("circle", { cx: px, cy: py, r: normalizedType === "scatter" ? 5 : 4, fill: palette[seriesIndex % palette.length], stroke: "white", "stroke-width": 1.5 });
            const tip = document.createElementNS(ns, "title");
            tip.textContent = String(chart.data[index][xKey] ?? "Point") + ": " + formatValue(value);
            point.appendChild(tip);
            if (normalizedType === "line") add("text", { x: px, y: py - 11, fill: "currentColor", "font-size": 12, "font-weight": 700, "text-anchor": "middle" }, formatValue(value));
          });
        });
      }
      if (normalizedType !== "scatter") chart.data.forEach((row, index) => {
        if (chart.data.length > 18 && index % Math.ceil(chart.data.length / 12) !== 0 && index !== chart.data.length - 1) return;
        const label = String(row[xKey] ?? "");
        add("text", { x: normalizedType === "bar" ? categoryX(index) : x(index), y: bottom + 23, fill: "currentColor", "font-size": 11, "text-anchor": "middle" }, label.length > 14 ? label.slice(0, 12) + "…" : label);
      });
      const yTitle = chart.yAxisLabel || series[0].label || series[0].dataKey;
      const xTitle = chart.xAxisLabel || xKey;
      if (yTitle) add("text", { x: 18, y: 190, fill: "currentColor", "font-size": 12, transform: "rotate(-90 18 190)", "text-anchor": "middle" }, yTitle);
      if (xTitle) add("text", { x: (left + right) / 2, y: 350, fill: "currentColor", "font-size": 12, "text-anchor": "middle" }, xTitle);
      series.forEach((item, index) => {
        const xPos = left + index * 160;
        add("rect", { x: xPos, y: legendY, width: 12, height: 12, rx: 3, fill: palette[index % palette.length] });
        add("text", { x: xPos + 18, y: legendY + 10, fill: "currentColor", "font-size": 12 }, item.label || item.dataKey);
      });
    }
    const wrapper = document.createElement("section");
    wrapper.className = "astra-data-chart";
    wrapper.style.cssText = "margin:14px 0;padding:14px;border:1px solid rgba(59,130,246,.34);border-radius:14px;background:rgba(37,99,235,.045);color:inherit;overflow:hidden";
    wrapper.setAttribute("role", "group");
    wrapper.setAttribute("aria-label", String(chart.title || "Data visualization"));
    wrapper.appendChild(svg);
    container.appendChild(wrapper);
    return true;
  }

  function renderAnswer(container, text, researchSources = []) {
  function normalizeAnswerSource(value) {
    let source = String(value ?? "");
    // Model output can arrive with HTML entities encoded more than once.
    for (let pass = 0; pass < 3; pass += 1) {
      const previous = source;
      source = source
        .replace(/&amp;/gi, "&")
        .replace(/&#x20;|&#32;|&#160;|&nbsp;/gi, " ")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">");
      if (source === previous) break;
    }
    source = source
      .replace(/\\([*_~])/g, "$1")
      .replace(/\\{4,}/g, "\\\\")
      .replace(/\bH\s*2\s*O\b/gi, "H₂O")
      .replace(/\bCO\s*2\b/gi, "CO₂")
      .replace(/\bO\s*2\b/gi, "O₂")
      .replace(/\*([.!?])\*/g, "$1");
    source = source
      .replace(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)(?=[A-Za-z0-9])/g, "$1 ")
      .replace(/([A-Z]{2,})([a-z]{2,})\b/g, "$1 $2")
      .replace(/([A-Za-z0-9])(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g, "$1 $2")
      .replace(/([.!?,;:])(?=[A-Z][a-z]|\*)/g, "$1 ");
    return source;
  }
  container.replaceChildren();
  const normalizedSource = normalizeAnswerSource(text)
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, latex) => "$$" + latex.replace(/\s*\n\s*/g, " ").trim() + "$$")
    .replace(/^\s*(?:Raw\s+)?(?:LaTeX|Math)\s+block\s*:\s*$/gim, "");
  const lines = normalizedSource.replace(/\r\n?/g, "\n").split("\n");
  let listStack = [];
  let table = null;
  let quote = null;
  let codeLines = null;
  let codeLanguage = "";
  let fenceMarker = "";
  let callout = null;
  const calloutLabels = { definition: "DEFINITION", key: "KEY TAKEAWAY", example: "EXAMPLE", steps: "STEP-BY-STEP", comparison: "COMPARISON", note: "NOTE", warning: "IMPORTANT", answer: "QUICK ANSWER" };

  const resetLists = () => { listStack = []; };
  const closeQuote = () => { quote = null; };
  const getFence = line => {
    const match = line.trim().match(/^(`{3,}|~{3,})\s*([a-zA-Z0-9_+#.-]*)\s*$/);
    return match ? { marker: match[1][0], length: match[1].length, language: match[2] || "" } : null;
  };
  const splitTableRow = line => {
    let value = line.trim().replace(/^\|/, "").replace(/\|$/, "");
    const cells = [];
    let cell = "", escaped = false;
    for (const char of value) {
      if (char === "|" && !escaped) { cells.push(cell.trim()); cell = ""; }
      else { cell += char; escaped = char === "\\" && !escaped; if (char !== "\\") escaped = false; }
    }
    cells.push(cell.trim());
    return cells;
  };
  const isTableDivider = line => splitTableRow(line).length > 1 &&
    splitTableRow(line).every(cell => /^:?-{3,}:?$/.test(cell));

  function finishCodeBlock() {
    if (["astra-chart", "json", "jsonc", ""].includes(codeLanguage.toLowerCase()) && renderAstraChart(container, codeLines.join("\n"))) {
      codeLines = null;
      codeLanguage = "";
      fenceMarker = "";
      return;
    }
    if (codeLanguage.toLowerCase() === "mermaid" && renderMermaidDiagram(container, codeLines.join("\n"))) {
      codeLines = null;
      codeLanguage = "";
      fenceMarker = "";
      return;
    }
    const wrapper = document.createElement("section");
    wrapper.className = "astra-code-block";
    const toolbar = document.createElement("div");
    toolbar.className = "astra-code-toolbar";
    const label = document.createElement("span");
    label.className = "astra-code-language";
    label.textContent = codeLanguage || "CODE";
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "astra-copy-code";
    copyButton.textContent = "Copy";
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.className = codeLanguage ? "language-" + codeLanguage.toLowerCase().replace(/[^a-z0-9_-]/g, "") : "";
    const cleanCode = codeLines.join("\n")
      .replace(/\\+(?=<\/?[A-Za-z!])/g, "")
      .replace(/\\+(?=<!DOCTYPE)/gi, "")
      .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
      .replace(/&#x20;/gi, " ").replace(/&#39;/gi, "'").replace(/&quot;/gi, '"');
    code.textContent = cleanCode;
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(cleanCode);
        copyButton.textContent = "Copied";
      } catch { copyButton.textContent = "Copy unavailable"; }
      window.setTimeout(() => { if (copyButton.isConnected) copyButton.textContent = "Copy"; }, 1800);
    });
    toolbar.append(label, copyButton);
    pre.appendChild(code);
    wrapper.append(toolbar, pre);
    container.appendChild(wrapper);
    codeLines = null;
    codeLanguage = "";
    fenceMarker = "";
  }

  function appendTableRow(cells, header = false) {
    if (!table) {
      table = document.createElement("div");
      table.className = "astra-table-wrap";
      const tableElement = document.createElement("table");
      table.appendChild(tableElement);
      container.appendChild(table);
    }
    const tableElement = table.querySelector("table");
    const row = document.createElement("tr");
    cells.forEach(value => {
      const cell = document.createElement(header ? "th" : "td");
      appendInline(cell, value.replace(/\\\|/g, "|"));
      row.appendChild(cell);
    });
    (header ? (tableElement.createTHead() || tableElement.tHead) : (tableElement.tBodies[0] || tableElement.createTBody())).appendChild(row);
  }

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    const fence = getFence(line);
    if (codeLines !== null) {
      if (fence && fence.marker === fenceMarker && fence.length >= 3) finishCodeBlock();
      else codeLines.push(line);
      return;
    }
    if (callout) {
      if (trimmed === ":::") {
        const card = document.createElement("section");
        card.className = "astra-answer-card astra-answer-card-" + callout.type;
        const header = document.createElement("div");
        header.className = "astra-answer-card-header";
        const label = document.createElement("span");
        label.className = "astra-answer-card-label";
        label.textContent = calloutLabels[callout.type] || "NOTE";
        const title = document.createElement("strong");
        title.textContent = callout.title || calloutLabels[callout.type] || "NOTE";
        header.append(label, title);
        const body = document.createElement("div");
        body.className = "astra-answer-card-body";
        card.append(header, body);
        container.appendChild(card);
        renderAnswer(body, callout.lines.join("\n"));
        callout = null;
      } else callout.lines.push(line);
      return;
    }
    if (trimmed === ":::") return; // Ignore an orphan closing delimiter.
    const cardStart = trimmed.match(/^:::(definition|key|example|steps|comparison|note|warning|answer)(?:\s+(.+))?$/i);
    if (cardStart) {
      resetLists(); table = null; closeQuote();
      callout = { type: cardStart[1].toLowerCase(), title: (cardStart[2] || "").trim(), lines: [] };
      return;
    }
    if (fence) {
      resetLists(); table = null; closeQuote();
      codeLines = []; codeLanguage = fence.language; fenceMarker = fence.marker;
      return;
    }
    if (!trimmed) { resetLists(); table = null; closeQuote(); return; }
    const cleanLine = trimmed.replace(/\\+(?=`|<|>)/g, "").replace(/^\\#/g, "#");

    if (index + 1 < lines.length && cleanLine.includes("|") && isTableDivider(lines[index + 1])) {
      resetLists(); closeQuote(); table = null;
      appendTableRow(splitTableRow(cleanLine), true);
      return;
    }
    if (table && isTableDivider(cleanLine)) return;
    if (table && cleanLine.includes("|") && !isTableDivider(cleanLine)) {
      appendTableRow(splitTableRow(cleanLine));
      return;
    }
    table = null;

    const heading = cleanLine.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      resetLists(); closeQuote();
      const level = Math.min(6, heading[1].length);
      const h = document.createElement("h" + level);
      h.className = "astra-answer-heading astra-answer-heading-" + level;
      appendInline(h, heading[2]);
      container.appendChild(h);
      return;
    }

    const quoteLine = cleanLine.match(/^>\s?(.*)$/);
    if (quoteLine) {
      resetLists();
      if (!quote) { quote = document.createElement("blockquote"); quote.className = "astra-answer-quote"; container.appendChild(quote); }
      const p = document.createElement("p"); appendInline(p, quoteLine[1]); quote.appendChild(p);
      return;
    }
    closeQuote();

    const bullet = cleanLine.match(/^([-*+] )(.+)$/);
    const numbered = cleanLine.match(/^(\s*)(\d+)[.)]\s+(.+)$/);
    const task = cleanLine.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (bullet || numbered || task) {
      const indent = Math.min(6, Math.floor((line.match(/^\s*/) || [""])[0].length / 2));
      const type = numbered ? "ol" : "ul";
      while (listStack.length > indent + 1) listStack.pop();
      if (!listStack[indent] || listStack[indent].type !== type) {
        listStack.length = indent;
        const listElement = document.createElement(type);
        if (numbered && Number(numbered[2]) !== 1) listElement.start = Number(numbered[2]);
        if (indent > 0 && listStack[indent - 1]?.lastItem) listStack[indent - 1].lastItem.appendChild(listElement);
        else container.appendChild(listElement);
        listStack[indent] = { type, element: listElement, lastItem: null };
      }
      const item = document.createElement("li");
      if (task) {
        item.className = "astra-task-item";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox"; checkbox.disabled = true; checkbox.checked = task[1].toLowerCase() === "x";
        checkbox.setAttribute("aria-label", checkbox.checked ? "Completed task" : "Incomplete task");
        item.append(checkbox, document.createTextNode(" "));
        appendInline(item, task[2]);
      } else appendInline(item, numbered ? numbered[3] : (bullet || [])[2]);
      listStack[indent].element.appendChild(item);
      listStack[indent].lastItem = item;
      return;
    }
    resetLists();

    if (/^([-*_])\1{2,}$/.test(cleanLine)) { closeQuote(); container.appendChild(document.createElement("hr")); return; }
    const paragraph = document.createElement("p");
    paragraph.className = "astra-answer-paragraph";
    appendInline(paragraph, cleanLine);
    container.appendChild(paragraph);
  });

  if (codeLines !== null) finishCodeBlock();
  if (callout && callout.lines.some(line => line.trim())) {
    const card = document.createElement("section");
    card.className = "astra-answer-card astra-answer-card-" + callout.type;
    const header = document.createElement("div");
    header.className = "astra-answer-card-header";
    const label = document.createElement("span");
    label.className = "astra-answer-card-label";
    label.textContent = calloutLabels[callout.type] || "NOTE";
    const title = document.createElement("strong");
    title.textContent = callout.title || calloutLabels[callout.type] || "NOTE";
    header.append(label, title);
    const body = document.createElement("div");
    body.className = "astra-answer-card-body";
    card.append(header, body);
    container.appendChild(card);
    renderAnswer(body, callout.lines.join("\n"));
  }
  appendResearchCitations(container, researchSources);
  let autoRendered = false;
  if (typeof window.renderMathInElement === "function") {
    try {
      window.renderMathInElement(container, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "\\(", right: "\\)", display: false },
          { left: "$", right: "$", display: false }
        ],
        throwOnError: false,
        ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"]
      });
      autoRendered = true;
    } catch (error) { console.warn("ASTRA auto math rendering failed", error); }
  }
  if (!autoRendered && window.katex?.renderToString) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const candidates = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement?.closest("pre,code,script,style,textarea,.katex")) candidates.push(node);
    }
    const mathPattern = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+)\$/g;
    candidates.forEach(node => {
      const value = node.nodeValue || "";
      let match, last = 0;
      const fragment = document.createDocumentFragment();
      while ((match = mathPattern.exec(value))) {
        fragment.appendChild(document.createTextNode(value.slice(last, match.index)));
        const tex = match[1] ?? match[2] ?? match[3] ?? match[4];
        const displayMode = match[1] !== undefined || match[2] !== undefined;
        const rendered = document.createElement(displayMode ? "div" : "span");
        rendered.className = displayMode ? "astra-math-display" : "astra-math-inline";
        try {
          rendered.innerHTML = window.katex.renderToString(tex.trim(), { displayMode, throwOnError: false });
        } catch { rendered.textContent = match[0]; }
        fragment.appendChild(rendered);
        last = mathPattern.lastIndex;
      }
      if (last) {
        fragment.appendChild(document.createTextNode(value.slice(last)));
        node.parentNode?.replaceChild(fragment, node);
      }
      mathPattern.lastIndex = 0;
    });
  }
}


  const IMAGE_JOB_MARKER_RE = /\s*\[\[ASTRA_IMAGE_JOB:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]\]\s*$/i;
  const activeImageRecoveries = new Set();

  function readImageJobId(value) {
    const match = typeof value === "string" ? value.match(IMAGE_JOB_MARKER_RE) : null;
    return match ? match[1].toLowerCase() : null;
  }

  function stripImageJobMarker(value) {
    return typeof value === "string" ? value.replace(IMAGE_JOB_MARKER_RE, "").trimEnd() : "";
  }

  function currentConversationKey() {
    return cloudConversation?.id || window.ASTRAMemory?.getCurrentConversationId() || "";
  }

  async function createAuthenticatedQueueClient() {
    const queueModule = await import("./astra-queue-client.mjs");
    return queueModule.createQueueClient({
      apiUrl: API_URL,
      getAccessToken: async () => {
        const session = window.ASTRASupabase
          ? await window.ASTRASupabase.auth.getSession()
          : null;
        return session?.data?.session?.access_token || null;
      }
    });
  }

  function appendRecoveredImage(targetBubble, asset) {
    if (!targetBubble?.isConnected || !asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.mimeType)) return false;
    const content = targetBubble.querySelector(".astra-message-content");
    if (!content || content.querySelector(".astra-generated-image")) return false;
    let url;
    try {
      url = new URL(asset.url);
      if (url.protocol !== "https:" || url.username || url.password) return false;
    } catch { return false; }
    const image = document.createElement("img");
    image.className = "astra-generated-image";
    image.alt = "Image generated by ASTRA";
    image.loading = "lazy";
    image.decoding = "async";
    image.src = url.href;
    content.appendChild(image);
    return true;
  }

  async function recoverImageJob(jobId, targetBubble = null) {
    if (!signedIn || !API_URL || activeImageRecoveries.has(jobId)) return;
    activeImageRecoveries.add(jobId);
    const conversationKey = currentConversationKey();
    try {
      const queueClient = await createAuthenticatedQueueClient();
      const completion = await queueClient.waitForCompletion(jobId, {
        pollIntervalMs: 3000,
        timeoutMs: 10 * 60 * 1000,
        onUpdate: queueStatus => {
          if (currentConversationKey() === conversationKey && status) {
            status.textContent = "RESUMING IMAGE · " + queueStatus.toUpperCase();
          }
        }
      });
      if (currentConversationKey() !== conversationKey) return;
      if (!appendRecoveredImage(targetBubble, completion.asset)) {
        addMessage("Your image is ready.", "bot", null, null, {
          url: completion.asset.url,
          mimeType: completion.asset.mimeType
        });
      }
      if (status) status.textContent = "IMAGE RESTORED · CLOUD CHAT";
    } catch (error) {
      if (currentConversationKey() !== conversationKey) return;
      if (status) status.textContent = "IMAGE JOB SAVED · REOPEN CHAT TO RETRY";
    } finally {
      activeImageRecoveries.delete(jobId);
    }
  }

  function parseArchivedAttachment(value) {
    const match = String(value || "").match(/\[(Image|File) attached: (.*?)(?: · ASTRA storage ID: ([0-9a-f-]{36}))?\]$/i);
    if (!match) return null;
    return {
      kind: match[1].toLowerCase() === "image" ? "image" : "document",
      name: match[2],
      markerIndex: match.index,
      ...(match[3] ? { nativeStorageId: match[3] } : {})
    };
  }

  async function recoverStoredImageAttachment(attachment, targetBubble) {
    if (!attachment?.nativeStorageId || attachment.kind !== "image" || !signedIn ||
        !API_URL || !window.ASTRAStorage || !window.ASTRASupabase || !targetBubble?.isConnected) return;
    const conversationKey = currentConversationKey();
    try {
      const session = await window.ASTRASupabase.auth.getSession();
      const token = session.data?.session?.access_token;
      if (!token) return;
      const blob = await window.ASTRAStorage.download(attachment.nativeStorageId, {
        apiUrl: API_URL, accessToken: token
      });
      if (currentConversationKey() !== conversationKey || !targetBubble.isConnected) return;
      const restoredFile = new File([blob], attachment.name, { type: blob.type || "image/jpeg" });
      const preview = await createImagePreview(restoredFile);
      if (currentConversationKey() !== conversationKey || !targetBubble.isConnected) return;
      const content = targetBubble.querySelector(".astra-message-content");
      if (!content || content.querySelector(".astra-user-attachment")) return;
      const image = document.createElement("img");
      image.className = "astra-user-attachment";
      image.alt = "Image attached: " + attachment.name;
      image.loading = "lazy";
      image.decoding = "async";
      image.src = preview.dataUrl;
      content.appendChild(image);
    } catch (error) {
      if (currentConversationKey() === conversationKey && status) {
        status.textContent = "ATTACHED ORIGINAL COULD NOT BE RESTORED · " + String(error?.message || "RETRY WHEN STORAGE IS ONLINE").slice(0, 80);
      }
    }
  }

  function renderStoredMessage(item, index) {
    const isUser = item.role === "user";
    const jobId = isUser ? null : readImageJobId(item.content);
    const archivedAttachment = isUser ? parseArchivedAttachment(item.content) : null;
    const bubble = addMessage(
      isUser ? item.content : stripImageJobMarker(item.content),
      isUser ? "user" : "bot", index, archivedAttachment
    );
    if (archivedAttachment?.kind === "image") recoverStoredImageAttachment(archivedAttachment, bubble);
    if (jobId && (!window.ASTRACloud || !window.ASTRASupabase || cloudReady)) recoverImageJob(jobId, bubble);
    if (!isUser) {
      const archiveId = projectArchiveId(cloudConversation?.id || currentConversationKey(), index);
      const archivedProject = loadAstraProjectArchive(archiveId);
      if (archivedProject) renderProjectArtifactPanel(bubble, archivedProject, archiveId);
      const archivedActionProposal = loadAstraActionProposal(archiveId);
      if (archivedActionProposal?.proposal) renderChatActionProposal(bubble, archivedActionProposal.proposal, archiveId);
    }
  }

  function animateAnswerText(container) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!node.nodeValue || !node.nodeValue.trim() || parent?.closest("pre, code, .katex, button, .astra-reset-countdown")) continue;
      nodes.push(node);
    }
    let characterIndex = 0;
    nodes.forEach(node => {
      const fragment = document.createDocumentFragment();
      for (const character of Array.from(node.nodeValue)) {
        const span = document.createElement("span");
        span.className = "astra-typing-char";
        span.textContent = character;
        span.style.setProperty("--char-delay", Math.min(characterIndex * 0.008, 1.35).toFixed(3) + "s");
        fragment.appendChild(span);
        characterIndex++;
      }
      node.parentNode?.replaceChild(fragment, node);
    });
    if (characterIndex) container.classList.add("astra-message-typing-animated");
  }

  function addMessage(text, who, messageIndex = null, attachmentInfo = null, generatedImage = null, availability = null, animate = false, researchSources = []) {
    if (who === "bot") text = stripImageJobMarker(text);
    const bubble = document.createElement("div");
    bubble.className = "astra-message astra-message-" + who;
    if (who === "user" && Number.isInteger(messageIndex)) {
      bubble.dataset.messageIndex = String(messageIndex);
    }

    const label = document.createElement("span");
    label.className = "astra-message-label";
    label.textContent = who === "user" ? "YOU" : "ASTRA";
    bubble.appendChild(label);

    const content = document.createElement("div");
    content.className = "astra-message-content";
    let pdfExportButton = null;

    if (who === "bot") {
      renderAnswer(content, text, researchSources);
      if (animate) animateAnswerText(content);
      if (availability?.state === "offline") {
        const resetAt = Date.parse(availability.dailyQuotaResetAt || "");
        const countdown = document.createElement("div");
        countdown.className = "astra-reset-countdown";
        countdown.setAttribute("role", "status");
        countdown.setAttribute("aria-live", "polite");
        if (Number.isFinite(resetAt)) {
          const localResetTime = new Date(resetAt).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short"
          });
          let countdownTimer = null;
          const updateCountdown = () => {
            const secondsLeft = Math.max(0, Math.ceil((resetAt - Date.now()) / 1000));
            if (secondsLeft === 0) {
              countdown.textContent = "Daily image allowance has reset. The generation server may still be offline.";
              if (countdownTimer !== null) window.clearInterval(countdownTimer);
              return;
            }
            const hours = Math.floor(secondsLeft / 3600);
            const minutes = Math.floor((secondsLeft % 3600) / 60);
            const seconds = secondsLeft % 60;
            const duration = [hours, minutes, seconds]
              .map(value => String(value).padStart(2, "0"))
              .join(":");
            countdown.textContent = "Daily image allowance resets in " + duration +
              " · " + localResetTime + ". Server availability is separate.";
          };
          updateCountdown();
          if (resetAt > Date.now()) countdownTimer = window.setInterval(updateCountdown, 1000);
        } else {
          countdown.textContent = "Daily allowance reset time unavailable. Server availability is separate.";
        }
        content.appendChild(countdown);
      }
      if (generatedImage && ["image/png", "image/jpeg", "image/webp"].includes(generatedImage.mimeType)) {
        let imageSource = "";
        if (typeof generatedImage.image === "string" && generatedImage.image.length <= 20000000) {
          imageSource = "data:" + generatedImage.mimeType + ";base64," + generatedImage.image;
        } else if (typeof generatedImage.url === "string" && generatedImage.url.length <= 4096) {
          try {
            const assetUrl = new URL(generatedImage.url);
            if (assetUrl.protocol === "https:" && !assetUrl.username && !assetUrl.password) imageSource = assetUrl.href;
          } catch {}
        }
        if (imageSource) {
          const image = document.createElement("img");
          image.className = "astra-generated-image";
          image.alt = "Image generated by ASTRA";
          image.loading = "lazy";
          image.decoding = "async";
          image.src = imageSource;
          content.appendChild(image);
        }
      }
      pdfExportButton = document.createElement("button");
      const exportButton = pdfExportButton;
      exportButton.type = "button";
      exportButton.className = "astra-message-export";
      exportButton.textContent = "DOWNLOAD AS PDF";
      exportButton.addEventListener("click", async () => {
        exportButton.disabled = true;
        exportButton.textContent = "PREPARING PDF…";
        try {
          await loadScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js", "jspdf");
          const JsPDF = window.jspdf?.jsPDF || window.jsPDF;
          if (!JsPDF) throw new Error("PDF export library is unavailable.");
          const pdf = new JsPDF({ unit: "mm", format: "a4" });
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(10);
          const plainText = String(text)
            .replace(/```[a-z0-9_-]*\n?/gi, "")
            .replace(/`/g, "")
            .replace(/^#{1,6}\s*/gm, "")
            .replace(/\*\*(.*?)\*\*/g, "$1")
            .replace(/\*(.*?)\*/g, "$1")
            .replace(/\[(.*?)\]\((.*?)\)/g, "$1 ($2)")
            .replace(/(?:&amp;)?#x20;|&#32;|&#160;|&nbsp;/gi, " ")
            .replace(/&amp;/gi, "&")
            .replace(/&quot;/gi, '"' )
            .replace(/&#39;|&apos;/gi, "'");
          const paragraphs = plainText.split("\n");
          let y = 16;
          pdf.setFontSize(15);
          pdf.text("ASTRA · ASTRALORE", 15, y);
          y += 10;
          pdf.setFontSize(10);
          for (const paragraph of paragraphs) {
            const lines = pdf.splitTextToSize(paragraph || " ", 180);
            for (const line of lines) {
              if (y > 280) { pdf.addPage(); y = 16; }
              pdf.text(line, 15, y);
              y += 5;
            }
            y += 2;
          }
          pdf.save("ASTRA-Document-" + new Date().toISOString().slice(0, 10) + ".pdf");
          exportButton.textContent = "PDF DOWNLOADED";
          if (status) status.textContent = "PDF EXPORTED";
        } catch (error) {
          exportButton.textContent = "PDF EXPORT FAILED";
          if (status) status.textContent = error.message || "PDF EXPORT FAILED";
        } finally {
          exportButton.disabled = false;
        }
      });
    } else {
      const archivedAttachment = parseArchivedAttachment(text);
      const visibleText = archivedAttachment
        ? String(text).slice(0, archivedAttachment.markerIndex).trim()
        : String(text);
      content.textContent = visibleText;
      const attachment = attachmentInfo || archivedAttachment;
      if (who === "user" && attachment) {
        if (attachment.kind === "image" && attachment.dataUrl) {
          const image = document.createElement("img");
          image.className = "astra-user-attachment";
          image.src = attachment.dataUrl;
          image.alt = "Image attached: " + attachment.name;
          content.appendChild(image);
        } else {
          const fileChip = document.createElement("div");
          fileChip.className = "astra-user-file-attachment";
          const fileIcon = document.createElement("span");
          fileIcon.className = "astra-user-file-icon";
          fileIcon.textContent = attachment.name.toLowerCase().endsWith(".pdf") ? "PDF" : "FILE";
          const fileDetails = document.createElement("span");
          fileDetails.className = "astra-user-file-details";
          const fileName = document.createElement("strong");
          fileName.textContent = attachment.name;
          const fileType = document.createElement("small");
          fileType.textContent = "Attached document";
          fileDetails.append(fileName, fileType);
          fileChip.append(fileIcon, fileDetails);
          content.appendChild(fileChip);
        }
      }
    }

    bubble.appendChild(content);
    if (who === "bot") {
      const prefs = window.ASTRAPersonality?.getSettings?.() || {};
      const answerText = String(text || "");
      const previousUserText = String(history?.[history.length - 1]?.content || "");
      const seriousContext = /\b(?:medical|diagnos|symptom|medicine|medication|suicid|self[- ]?harm|abuse|trauma|death|grief|emergency|legal|lawsuit|financial|debt|accident|injur|violence)\b/i.test(answerText + " " + previousUserText);
      const explicitGifRequest = /\b(?:send|show|display|give|share)\b.{0,35}\b(?:a\s+)?gif\b|\bgif\s+(?:please|plz)\b/i.test(previousUserText);
      const reactionAllowed = prefs.reactionMode !== "off" && !seriousContext && (explicitGifRequest || prefs.reactionMode === "smart" || prefs.reactionMode === "mixed" || (prefs.reactionMode === "requested" && /\b(?:gif|sticker|emoji|reaction|meme)\b/i.test(previousUserText)));
      const reactionHash = Array.from((answerText + " " + previousUserText).slice(0,180)).reduce((sum,ch)=>((sum*31)+ch.charCodeAt(0))>>>0,7);
      // Smart reactions should not disappear randomly. Frequency is a preference for less frequent styles, not a hard suppression gate.
      let reaction = null;
      if (reactionAllowed) {
        const combined = answerText + " " + previousUserText;
        const categories = [
          { test:/\b(thank you|thanks|appreciate|glad|great|awesome|excellent|well done|congratulat|you did it)\b/i, glyph:"🎉", label:"CELEBRATION" },
          { test:/\b(curious|interesting|wonder|how does|why does|explore|discover|mystery)\b/i, glyph:"🔎", label:"CURIOUS" },
          { test:/\b(idea|creative|imagine|design|build|create|brainstorm)\b/i, glyph:"💡", label:"IDEA SPARK" },
          { test:/\b(hello|hi there|welcome|good morning|good evening)\b/i, glyph:"👋", label:"HELLO" },
          { test:/\b(fun|funny|joke|playful|laugh)\b/i, glyph:"😄", label:"GOOD VIBES" },
          { test:/\b(understand|exactly|correct|yes|right|that.s it)\b/i, glyph:"✨", label:"GOT IT" }
        ];
        reaction = categories.find(item=>item.test.test(combined)) || (explicitGifRequest ? { glyph:"🎉", label:"REQUESTED GIF" } : { glyph:"✨", label:"ASTRA SPARK" });
      }
      if (reaction && (prefs.gifReplies || prefs.stickerReplies || prefs.emojiReplies)) {
        const strip = document.createElement("div");
        strip.className = "astra-reaction-strip";
        strip.style.setProperty("--astra-reaction-scale", (0.9 + Math.max(1,Math.min(5,Number(prefs.reactionIntensity)||3)) * 0.035).toFixed(3));
        strip.setAttribute("aria-label","ASTRA visual reaction");
        // Render a built-in animated sticker and emoji fallback. A real GIF pack
        // is not present in this branch, so never request a missing GIF URL.
        const showSticker = prefs.stickerReplies &&
          (prefs.reactionMode === "smart" || prefs.reactionMode === "mixed");
        if (showSticker) {
          const sticker = document.createElement("div");
          sticker.className = "astra-reaction-sticker";
          const glyph = document.createElement("span");
          glyph.className = "astra-reaction-sticker-glyph";
          glyph.textContent = reaction.glyph;
          const label = document.createElement("span");
          label.className = "astra-reaction-sticker-label";
          label.textContent = reaction.label;
          sticker.append(glyph,label);
          strip.appendChild(sticker);
        } else if (prefs.emojiReplies) {
          // Use one reaction treatment at a time; never duplicate the sticker
          // glyph as a second floating emoji beside the sticker.
          const emoji = document.createElement("span");
          emoji.className = "astra-reaction-emoji";
          emoji.textContent = reaction.glyph;
          strip.appendChild(emoji);
        }
        if (strip.childNodes.length) {
          // Reaction markers are internal cues, not user-facing response text.
          // Remove only bold standalone reaction labels when a visual reaction
          // is actually rendered; preserve ordinary prose mentioning these words.
          const reactionLabels = "CELEBRATION|CURIOUS|IDEA SPARK|HELLO|GOOD VIBES|GOT IT|REQUESTED GIF";
          const markerPattern = new RegExp("\\*\\*\s*(?:" + reactionLabels + ")\s*\\*\\*", "gi");
          for (const node of [...content.childNodes]) {
            if (node.nodeType === Node.TEXT_NODE) {
              node.textContent = node.textContent.replace(markerPattern, "").replace(/[ \\t]{2,}/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim();
            }
          }
          content.appendChild(strip);
        }
      }
      const actions = document.createElement("div");
      actions.className = "astra-message-actions astra-assistant-actions";

      const menuToggle = document.createElement("button");
      menuToggle.type = "button";
      menuToggle.className = "astra-message-menu-toggle";
      menuToggle.dataset.astraMenuToggle = "true";
      menuToggle.setAttribute("aria-label", "More response actions");
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.title = "More actions";
      menuToggle.innerHTML = '<span></span><span></span><span></span>';

      const menu = document.createElement("div");
      menu.className = "astra-message-action-menu";
      menu.hidden = true;
      if (pdfExportButton) {
        pdfExportButton.classList.add("astra-message-action", "astra-message-action-export-pdf");
        pdfExportButton.dataset.astraAction = "export-pdf";
        pdfExportButton.setAttribute("aria-label", "Download ASTRA response as PDF");
        pdfExportButton.textContent = "Download as PDF";
        menu.appendChild(pdfExportButton);
      }
      [["copy","Copy"],["regenerate","Regenerate"],["helpful","Helpful"],["not-helpful","Not helpful"],["logs","Logs"]].forEach(([action,labelText]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "astra-message-action astra-message-action-" + action;
        button.dataset.astraAction = action;
        button.setAttribute("aria-label", labelText + " ASTRA response");
        button.textContent = labelText;
        menu.appendChild(button);
      });

      menuToggle.addEventListener("click", event => {
        event.stopPropagation();
        const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
        menuToggle.setAttribute("aria-expanded", String(!isOpen));
        menu.hidden = isOpen;
        actions.classList.toggle("is-open", !isOpen);
      });
      actions.append(menuToggle, menu);
      bubble.appendChild(actions);
    }
    if (who === "user" && Number.isInteger(messageIndex)) {
      const actions = document.createElement("div");
      actions.className = "astra-message-actions astra-message-user-actions";
      [["edit","Edit"],["delete","Delete"],["share","Share"]].forEach(([action,labelText]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "astra-message-action astra-message-action-" + action;
        button.dataset.messageAction = action;
        button.dataset.messageIndex = String(messageIndex);
        button.textContent = labelText;
        actions.appendChild(button);
      });
      // Keep message controls outside the coloured user bubble so they
      // never overlap or visually merge with the user's text.
      chat.appendChild(bubble);
      chat.appendChild(actions);
    } else {
      chat.appendChild(bubble);
    }
    chat.scrollTop = chat.scrollHeight;

    return bubble;
  }

  // Restore the most recent conversation stored on this device.
  if (history.length) {
    history.slice(-100).forEach((item, offset) => {
      const index = history.length - Math.min(history.length, 100) + offset;
      renderStoredMessage(item, index);
    });
    if (welcome) welcome.hidden = true;
  }

  function isClearImageGenerationRequest(question) {
    if (typeof question !== "string") return false;
    const value = question.trim();
    // Code-first projects can mention artwork or visuals as implementation details.
    // Route those requests to the project builder before checking image availability.
    const codeProject = /\b(?:build|develop|code|program|implement|create|make|generate)\b[\s\S]{0,140}\b(?:game|platformer|website|web\s*app|application|app|software|project|calculator|dashboard|tool|html|css|javascript|svg|canvas)\b/i.test(value);
    if (codeProject) return false;
    const target = /\b(image|picture|illustration|artwork|drawing|wallpaper|poster|painting|thumbnail)\b/i.test(value);
    const action = /\b(create|generate|draw|make|paint|render|illustrate|produce)\b/i.test(value);
    const directPrompt = /^\s*(?:(?:a|an|the)\s+)?(?:cinematic|realistic|detailed|beautiful|stylized|digital)\s+(?:image|picture|illustration|artwork|drawing|wallpaper|poster|painting)\b/i.test(value) ||
      /\b(?:image|picture|illustration|artwork|wallpaper)\s+of\b/i.test(value);
    const informationQuestion = /\b(how|what|why|explain|tutorial|code|script|example)\b/i.test(value) && /\?\s*$/.test(value);
    return target && (action || directPrompt) && !informationQuestion;
  }

  async function verifyPrivateImageBackend() {
    const healthUrl = new URL("/health/creative", API_URL).href;
    const response = await fetch(healthUrl, { method: "GET", headers: { "Accept": "application/json" } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.apiVersion !== "astra-private-queue-v1" ||
        payload.imageGeneration !== "private-queue") {
      throw new Error("ASTRA image generation is paused while its private GPU Worker update is pending. No image request was sent.");
    }
    if (payload.enabled !== true) {
      throw new Error("ASTRA's self-hosted image engine is paused until its GPU worker and safety checks are verified. No image request was sent.");
    }
  }

  async function askAstra(question, attachment = null, onToken = null, onActivity = null, signal = null, onProgress = null) {
    if (!signedIn) throw new Error("Sign in to use ASTRA.");
    const browserInferenceEnabled = window.ASTRAWebLLM?.isEnabled?.() === true;
    if (!browserInferenceEnabled && !API_URL) throw new Error("ASTRA's live connection is not configured.");

    // Explicitly enabled WebLLM mode keeps model inference on the visitor's device.
    // Attachments are not silently forwarded to the hosted API in local mode.
    if (browserInferenceEnabled) {
      if (attachment) throw new Error("Nova Browser AI currently supports text-only conversations. Turn off Browser AI in Settings before sending an attachment to ASTRA's connected services.");
      if (!window.ASTRAWebLLM.isAvailable?.()) throw new Error("No usable WebGPU adapter is available. Browser AI is off; continue using the connected ASTRA chat.");
      if (status) status.textContent = "NOVA · LOCAL BROWSER MODEL";
      const localResult = await window.ASTRAWebLLM.chat({
        question,
        history: history.slice(-13, -1),
        onToken,
        signal
      });
      if (status) status.textContent = "NOVA · ON-DEVICE · " + String(localResult.model || "WEBLLM").slice(0, 48);
      return {
        reply: localResult.reply,
        provider: localResult.provider,
        model: localResult.model,
        localInference: true
      };
    }

    const sessionResult = window.ASTRASupabase ? await window.ASTRASupabase.auth.getSession() : { data: { session: null } };
    const accessToken = sessionResult.data?.session?.access_token;
    let storedOriginalPath = attachment?.storagePath || null;
    if (attachment?.kind === "document" && attachment.originalFile && !attachment.storageBankLocal && !attachment.nativeStorageId &&
        /\.pdf$/i.test(attachment.name) && window.ASTRASupabase && cloudConversation?.id) {
      try {
        const userResult = await window.ASTRASupabase.auth.getUser();
        const userId = userResult.data?.user?.id;
        if (userId) {
          const safeName = attachment.name.replace(/[^a-z0-9._-]+/gi, "-").slice(-100);
          storedOriginalPath = userId + "/" + cloudConversation.id + "/" + crypto.randomUUID() + "-" + safeName;
          const upload = await window.ASTRASupabase.storage
            .from("astra-original-documents")
            .upload(storedOriginalPath, attachment.originalFile, {
              contentType: "application/pdf", upsert: false
            });
          if (upload.error) throw upload.error;
          attachment.storagePath = storedOriginalPath;
          if (currentDocument?.name === attachment.name) currentDocument.storagePath = storedOriginalPath;
        }
      } catch (storageError) {
        storedOriginalPath = null;
        if (status) status.textContent = "PDF ORIGINAL NOT CLOUD-SAVED · APPLY STORAGE SETUP";
      }
    }
    // Stream on browsers with Fetch streams; keep the JSON path for older Android WebViews.
    const requestStreaming = typeof ReadableStream !== "undefined" &&
      typeof TextDecoder !== "undefined" &&
      !/;\s*wv\)/i.test(navigator.userAgent || "");
    let requestMemories = [];
    if (signedIn && cloudReady && window.ASTRACloud) {
      try { requestMemories = (await window.ASTRACloud.listMemories()).map(item => item.text); }
      catch (memoryError) { console.warn("ASTRA account memory could not be loaded", memoryError); }
    } else if (!signedIn && window.ASTRAMemory) {
      requestMemories = window.ASTRAMemory.getMemories().map(item => item.text);
    }
    const progressStartedAt = Date.now() - 1500;
    const seenProgressEvents = new Set();
    let progressPollBusy = false;
    const pollChatProgress = async () => {
      if (progressPollBusy || typeof onProgress !== "function" || !accessToken) return;
      progressPollBusy = true;
      try {
        const feed = await fetch(API_URL.replace(/\/+$/, "") + "/operations/events?limit=30", {
          headers: { "Authorization": "Bearer " + accessToken, "Accept": "application/json" },
          cache: "no-store"
        });
        if (!feed.ok) return;
        const payload = await feed.json().catch(() => ({}));
        for (const event of (Array.isArray(payload.events) ? payload.events : []).reverse()) {
          const createdAt = Date.parse(event.createdAt || "");
          if (!event.id || seenProgressEvents.has(event.id) || !Number.isFinite(createdAt) || createdAt < progressStartedAt) continue;
          if (event.component !== "chat_tools" || !["agent_plan_started","agent_plan_completed","agent_plan_failed"].includes(event.eventType)) continue;
          seenProgressEvents.add(event.id);
          try { onProgress(event); } catch {}
        }
      } catch {} finally { progressPollBusy = false; }
    };
    const progressTimer = typeof window.setInterval === "function"
      ? window.setInterval(pollChatProgress, 1100) : null;
    let response;
    try {
      response = await fetch(API_URL, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { "Authorization": "Bearer " + accessToken } : {})
      },
      body: JSON.stringify({
        message: question,
        responseLanguage: window.ASTRAVoice?.getResponseLanguage?.() || "hinglish",
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        personality: window.ASTRAPersonality?.getSettings?.() || null,
        image: attachment?.kind === "image" ? { name: attachment.name, mimeType: attachment.mimeType, data: attachment.dataUrl.split(",")[1] } : null,
        document: attachment?.kind === "document" ? { name: attachment.name, mimeType: attachment.mimeType, text: attachment.text, ...(storedOriginalPath ? { storagePath: storedOriginalPath } : {}), ...(attachment.nativeStorageId ? { nativeStorageId: attachment.nativeStorageId } : {}) } : null,
        history: history.slice(-13, -1).map(item => ({
          ...item,
          content: stripImageJobMarker(item.content)
        })),
        memory: requestMemories,
        conversationId: cloudConversation?.id || null,
        stream: requestStreaming
      })
      });
    } finally {
      if (progressTimer !== null) window.clearInterval(progressTimer);
      await pollChatProgress();
    }

    let data = {};
    if (response.ok && response.headers.get("content-type")?.includes("text/event-stream")) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let streamedReply = "";
      let streamError = null;
      let streamCompleted = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const frames = pending.split(/\r?\n\r?\n/);
        pending = frames.pop() || "";
        for (const frame of frames) {
          for (const line of frame.split(/\r?\n/)) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload) continue;
            let event;
            try { event = JSON.parse(payload); } catch { continue; }
            if (event.type === "activity" && Array.isArray(event.items)) {
              if (typeof onActivity === "function") onActivity(event.items);
            } else if (event.type === "token" && typeof event.text === "string") {
              streamedReply += event.text;
              if (typeof onToken === "function") onToken(streamedReply);
            } else if (event.type === "done" && event.metadata && typeof event.metadata === "object") {
              data = { ...event.metadata, reply: streamedReply };
              streamCompleted = true;
            } else if (event.type === "error") {
              streamError = event.error || "ASTRA's response was interrupted.";
            }
          }
        }
      }
      pending += decoder.decode();
      if (pending.trim()) {
        for (const line of pending.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const event = JSON.parse(payload);
            if (event.type === "activity" && Array.isArray(event.items) && typeof onActivity === "function") onActivity(event.items);
            if (event.type === "done" && event.metadata) {
              data = { ...event.metadata, reply: streamedReply };
              streamCompleted = true;
            }
            if (event.type === "error") streamError = event.error || "ASTRA's response was interrupted.";
          } catch {}
        }
      }
      if (!streamedReply.trim()) throw new Error(streamError || "ASTRA returned an empty streamed response.");
      if (streamError || !streamCompleted) {
        data = { ...data, reply: streamedReply, complete: false, continuationAvailable: true, interrupted: true, streamError };
      } else {
        data.reply = streamedReply;
      }
    } else {
      data = await response.json().catch(() => ({}));
    }

    if (!response.ok) {
      throw new Error(
        data.error || "ASTRA couldn't connect. Please try again."
      );
    }

    if ((!data.reply || typeof data.reply !== "string") &&
        !data.queueJob && !data.queueRequest) {
      throw new Error("ASTRA returned an empty response. Please try again.");
    }

    return data;
  }

  async function sendDocumentAction(operation, documentData = null) {
    if (!signedIn || !cloudReady || !cloudConversation?.id) {
      await initializeCloudArchive();
    }
    if (!cloudConversation?.id || !API_URL) throw new Error("Open a signed-in cloud conversation first.");
    const sessionResult = await window.ASTRASupabase.auth.getSession();
    const accessToken = sessionResult.data?.session?.access_token;
    if (!accessToken) throw new Error("Your session expired. Sign in again.");
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + accessToken },
      body: JSON.stringify({
        conversationId: cloudConversation.id,
        documentAction: { operation, ...(documentData ? (operation === "plan-edit" ? { payload: documentData } : { document: documentData }) : {}) }
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Document storage request failed.");
    return data;
  }

  async function openDocumentEditor() {
    if (!signedIn) throw new Error("Sign in to edit cloud documents.");
    if (!cloudReady) await initializeCloudArchive();
    if (!cloudConversation?.id) throw new Error("No active cloud conversation is available.");
    if (currentDocument && !currentDocument.conversationId) {
      currentDocument = { ...currentDocument, conversationId: cloudConversation.id };
    }
    let documentData = currentDocument?.conversationId === cloudConversation.id ? currentDocument : null;
    if (!documentData) {
      const result = await sendDocumentAction("load");
      documentData = result.document;
      if (!documentData) {
        if (status) status.textContent = "NO SAVED DOCUMENT IN THIS CONVERSATION";
        return;
      }
      currentDocument = { ...documentData, conversationId: cloudConversation.id };
      if (status) status.textContent = "DOCUMENT RESTORED · " + String(documentData.name).slice(0, 48);
    }
    if (!window.ASTRADocumentEditor) throw new Error("The document editor did not load. Refresh and try again.");
    let restoredOriginal = currentDocument?.originalFile || null;
    if (!restoredOriginal && documentData.nativeStorageId && /\.pdf$/i.test(documentData.name || "") && window.ASTRAStorage && window.ASTRASupabase && API_URL) {
      const session = await window.ASTRASupabase.auth.getSession();
      const token = session.data?.session?.access_token;
      if (token) {
        const blob = await window.ASTRAStorage.download(documentData.nativeStorageId, { apiUrl: API_URL, accessToken: token });
        restoredOriginal = new File([blob], documentData.name, { type: documentData.mimeType || "application/pdf" });
        currentDocument = { ...currentDocument, originalFile: restoredOriginal, nativeStorageId: documentData.nativeStorageId };
      }
    }
    window.ASTRADocumentEditor.open({ ...documentData, originalFile: restoredOriginal }, async updatedDocument => {
      const result = await sendDocumentAction("save", {
        name: updatedDocument.name,
        mimeType: updatedDocument.mimeType,
        text: updatedDocument.text,
        storagePath: updatedDocument.storagePath || currentDocument?.storagePath || null,
        nativeStorageId: updatedDocument.nativeStorageId || currentDocument?.nativeStorageId || null,
        editorState: updatedDocument.editorState || { annotations: [] }
      });
      if (result.documentPersistenceStatus !== "SAVED") throw new Error("Cloud storage did not confirm the save.");
      currentDocument = { ...updatedDocument, nativeStorageId: updatedDocument.nativeStorageId || currentDocument?.nativeStorageId || null, conversationId: cloudConversation.id };
      if (activeAttachment?.kind === "document" && activeAttachment.name === updatedDocument.name) {
        activeAttachment.text = updatedDocument.text;
      }
      if (status) status.textContent = "DOCUMENT SAVED · " + String(updatedDocument.name).slice(0, 48);
    }, async (instruction, pageText, pageNumber) => {
      return await sendDocumentAction("plan-edit", { instruction, pageText, pageNumber });
    });
  }

  if (documentEditorButton) {
    documentEditorButton.addEventListener("click", async () => {
      documentEditorButton.disabled = true;
      try {
        await openDocumentEditor();
      } catch (error) {
        if (status) status.textContent = "DOCUMENT EDITOR · " + String(error?.message || error).slice(0, 100);
      } finally {
        documentEditorButton.disabled = false;
      }
    });
  }

  const fileInput = document.getElementById("astraFileInput");
  const attachButton = document.getElementById("astraAttachButton");
  const attachmentPreview = document.getElementById("astraAttachmentPreview");
  const attachmentThumb = document.getElementById("astraAttachmentThumb");
  const attachmentName = document.getElementById("astraAttachmentName");
  const attachmentKind = document.getElementById("astraAttachmentKind");
  const removeAttachment = document.getElementById("astraRemoveAttachment");
  const MAX_FILE_BYTES = 500 * 1000 * 1000;
  const MAX_EXTRACTED_CHARS = 250000;
  let lastPdfDiagnostic = null;

  function clearAttachment() {
    activeAttachment = null;
    if (fileInput) fileInput.value = "";
    if (attachmentPreview) attachmentPreview.hidden = true;
    if (attachmentThumb) { attachmentThumb.hidden = true; attachmentThumb.removeAttribute("src"); }
  }
  async function deleteNativeAttachment(uploadId) {
    if (!uploadId || !window.ASTRAStorage || !window.ASTRASupabase || !API_URL) return false;
    try {
      const session = await window.ASTRASupabase.auth.getSession();
      const token = session.data?.session?.access_token;
      if (!token) return false;
      await window.ASTRAStorage.remove(uploadId, { apiUrl: API_URL, accessToken: token });
      return true;
    } catch (error) {
      console.warn("ASTRA could not clean up an unused native upload.", String(error?.message || error).slice(0, 120));
      return false;
    }
  }
  async function getNativeUploadSession(file, ownerId) {
    const identity = [ownerId || "unknown-account", file.name, file.size, file.lastModified, file.type].join("\\n");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
    const key = "astra-upload:" + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    try {
      let uploadId = localStorage.getItem(key);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId || "")) {
        uploadId = crypto.randomUUID();
        localStorage.setItem(key, uploadId);
      }
      return { uploadId, key };
    } catch {
      return { uploadId: crypto.randomUUID(), key: null };
    }
  }
  async function createImagePreview(file) {
    if (typeof createImageBitmap !== "function") throw new Error("This browser cannot safely prepare an image preview.");
    const bitmap = await createImageBitmap(file);
    try {
      const pixels = bitmap.width * bitmap.height;
      if (!Number.isSafeInteger(pixels) || pixels < 1 || pixels > 100_000_000) {
        throw new Error("This image has too many pixels for safe browser preview. Please resize it and retry.");
      }
      let scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      let canvas = document.createElement("canvas");
      let blob = null;
      for (let attempt = 0; attempt < 7; attempt++) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image preview canvas is unavailable.");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", Math.max(0.52, 0.84 - attempt * 0.06)));
        if (blob && blob.size <= 2_800_000) break;
        scale *= 0.78;
      }
      canvas.width = 0;
      canvas.height = 0;
      if (!blob || blob.size > 2_800_000) throw new Error("Could not create a small enough AI image preview. Please resize the image and retry.");
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read the prepared image preview."));
        reader.readAsDataURL(blob);
      });
      return { dataUrl, mimeType: "image/jpeg", previewBytes: blob.size };
    } finally {
      bitmap.close?.();
    }
  }

  function loadScriptOnce(src, globalName) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-astra-lib="' + globalName + '"]');
      const script = existing || document.createElement("script");
      if (!existing) {
        script.src = src;
        script.async = true;
        script.dataset.astraLib = globalName;
        document.head.appendChild(script);
      }
      script.addEventListener("load", () => window[globalName] ? resolve(window[globalName]) : reject(new Error("Document library failed to initialise.")), { once: true });
      script.addEventListener("error", () => reject(new Error("Could not load the document reader. Check your internet connection.")), { once: true });
    });
  }

  async function extractDocument(file) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".csv")) {
      return await file.text();
    }
    if (lower.endsWith(".pdf") || file.type === "application/pdf") {
      lastPdfDiagnostic = null;
      const pdfjs = await loadScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", "pdfjsLib");
      pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const pageLimit = Math.min(pdf.numPages, 120);
      const pages = [];
      for (let pageNo = 1; pageNo <= pageLimit; pageNo++) {
        const page = await pdf.getPage(pageNo);
        const content = await page.getTextContent();
        const textItems = content.items
          .filter(item => item.str && item.str.trim())
          .map(item => ({
            text: item.str.trim(),
            x: item.transform[4],
            y: item.transform[5],
            height: Math.abs(item.transform[3]) || 10,
            width: item.width || 0
          }))
          .sort((a, b) => b.y - a.y || a.x - b.x);

        const lines = [];

        for (const item of textItems) {
          let line = lines.find(
            existing => Math.abs(existing.y - item.y) <=
              Math.max(2, Math.min(existing.height, item.height) * 0.35)
          );

          if (!line) {
            line = { y: item.y, height: item.height, items: [] };
            lines.push(line);
          }

          line.items.push(item);
        }

        lines.sort((a, b) => b.y - a.y);

        const pageText = lines.map(line => {
          line.items.sort((a, b) => a.x - b.x);
          let result = "";
          let previousEnd = null;

          for (const item of line.items) {
            if (previousEnd !== null) {
              const gap = item.x - previousEnd;
              result += gap > 24 ? " | " : gap > 5 ? " " : "";
            }
            result += item.text;
            previousEnd = item.x + item.width;
          }

          return result;
        }).join("\n");

        pages.push("[Page " + pageNo + "]\n" + pageText);
        if (pages.join("\n").length >= MAX_EXTRACTED_CHARS) break;
      }
      if (pdf.numPages > pageLimit) pages.push("[Only the first " + pageLimit + " pages were extracted.]");
      const extractedText = pages.join("\n").slice(0, MAX_EXTRACTED_CHARS);
      const meaningful = extractedText.replace(/\[Page \d+\]/g, "").replace(/\s/g, "");
      const readable = (meaningful.match(/[\p{L}\p{N}\p{P}]/gu) || []).length;
      const replacementChars = (meaningful.match(/\uFFFD/g) || []).length;
      const readableRatio = meaningful.length ? readable / meaningful.length : 0;
      if (meaningful.length < 40 || readableRatio < 0.58 || replacementChars / Math.max(1, meaningful.length) > 0.01) {
        const report = {
          pdfjs: { status: "READY", version: pdfjs.version || "unknown", pageCount: pdf.numPages },
          textLayer: { status: "LOW_QUALITY", charCount: meaningful.length, readableRatio: Number(readableRatio.toFixed(3)), replacementChars },
          ocr: { library: "Tesseract.js", status: "PENDING", language: "eng", renderScale: 2.5, passes: ["AUTO", "SPARSE_TEXT_THRESHOLD"], pagesRendered: 0, pagesProcessed: 0, pages: [] },
          failureStage: null,
          error: null
        };
        if (status) status.textContent = "PDF TEXT LAYER UNREADABLE · STARTING OCR";
        let worker = null;
        let activeStage = "TESSERACT_LOAD_OR_INIT";
        const ocrPages = [];
        try {
          const Tesseract = await loadScriptOnce("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js", "Tesseract");
          report.ocr.status = "LIBRARY_LOADED";
          worker = await Tesseract.createWorker("eng");
          report.ocr.status = "READY";
          const ocrLimit = Math.min(pdf.numPages, 12);

          // Build a high-contrast black-and-white variant for documents with faint
          // text, coloured backgrounds, or thin table lines. Otsu thresholding
          // chooses the cutoff from the page's own grayscale histogram.
          const makeThresholdCanvas = sourceCanvas => {
            const width = sourceCanvas.width;
            const height = sourceCanvas.height;
            const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
            const source = sourceContext.getImageData(0, 0, width, height);
            const gray = new Uint8Array(width * height);
            const histogram = new Uint32Array(256);
            for (let i = 0, p = 0; i < source.data.length; i += 4, p++) {
              const value = Math.round(
                0.299 * source.data[i] + 0.587 * source.data[i + 1] + 0.114 * source.data[i + 2]
              );
              gray[p] = value;
              histogram[value]++;
            }

            const total = gray.length;
            let sum = 0;
            for (let i = 0; i < 256; i++) sum += i * histogram[i];
            let backgroundWeight = 0;
            let backgroundSum = 0;
            let bestVariance = -1;
            let threshold = 180;
            for (let i = 0; i < 256; i++) {
              backgroundWeight += histogram[i];
              if (!backgroundWeight) continue;
              const foregroundWeight = total - backgroundWeight;
              if (!foregroundWeight) break;
              backgroundSum += i * histogram[i];
              const meanBackground = backgroundSum / backgroundWeight;
              const meanForeground = (sum - backgroundSum) / foregroundWeight;
              const variance = backgroundWeight * foregroundWeight *
                (meanBackground - meanForeground) * (meanBackground - meanForeground);
              if (variance > bestVariance) {
                bestVariance = variance;
                threshold = i;
              }
            }

            const processed = document.createElement("canvas");
            processed.width = width;
            processed.height = height;
            const processedContext = processed.getContext("2d");
            if (!processedContext) throw new Error("Preprocessing canvas unavailable");
            const output = processedContext.createImageData(width, height);
            for (let p = 0; p < total; p++) {
              const value = gray[p] > threshold ? 255 : 0;
              const offset = p * 4;
              output.data[offset] = value;
              output.data[offset + 1] = value;
              output.data[offset + 2] = value;
              output.data[offset + 3] = 255;
            }
            processedContext.putImageData(output, 0, 0);
            return processed;
          };

          const confidenceOf = result =>
            Number.isFinite(result?.data?.confidence) ? result.data.confidence : null;
          const rawTextOf = result => String(result?.data?.text || "").trim();
          const textOf = result => {
            const words = Array.isArray(result?.data?.words)
              ? result.data.words.filter(word => word && typeof word.text === "string" && word.text.trim() && word.bbox)
              : [];
            if (!words.length) return rawTextOf(result);
            const ordered = words.map(word => ({
              text: word.text.trim(),
              x0: Number(word.bbox.x0),
              x1: Number(word.bbox.x1),
              y: (Number(word.bbox.y0) + Number(word.bbox.y1)) / 2,
              height: Math.max(1, Number(word.bbox.y1) - Number(word.bbox.y0))
            })).filter(word => Number.isFinite(word.x0) && Number.isFinite(word.x1) && Number.isFinite(word.y));
            if (!ordered.length) return rawTextOf(result);
            ordered.sort((a, b) => a.y - b.y || a.x0 - b.x0);
            const lines = [];
            for (const word of ordered) {
              let line = lines.find(item => Math.abs(item.y - word.y) <= Math.max(5, Math.min(item.height, word.height) * 0.55));
              if (!line) {
                line = { y: word.y, height: word.height, words: [] };
                lines.push(line);
              }
              line.words.push(word);
              line.y = line.words.reduce((sum, item) => sum + item.y, 0) / line.words.length;
              line.height = Math.max(line.height, word.height);
            }
            return lines.sort((a, b) => a.y - b.y).map(line => {
              const row = line.words.sort((a, b) => a.x0 - b.x0);
              let output = "";
              let previousEnd = null;
              for (const word of row) {
                if (previousEnd !== null) {
                  const gap = word.x0 - previousEnd;
                  output += gap > Math.max(24, line.height * 1.6) ? " | " : gap > 2 ? " " : "";
                }
                output += word.text;
                previousEnd = word.x1;
              }
              return output;
            }).join("\n");
          };
          const scoreOf = result => {
            if (!result) return -1;
            const confidence = confidenceOf(result);
            return confidence === null ? (textOf(result).length ? 0 : -1) : confidence;
          };

          for (let pageNo = 1; pageNo <= ocrLimit; pageNo++) {
            if (status) status.textContent = "OCR READING PAGE " + pageNo + " OF " + ocrLimit;
            const page = await pdf.getPage(pageNo);
            const viewport = page.getViewport({ scale: 2.5 });
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext("2d", { willReadFrequently: true });
            if (!context) throw new Error("Canvas 2D context unavailable on page " + pageNo);
            activeStage = "PAGE_RENDER";
            await page.render({ canvasContext: context, viewport }).promise;
            report.ocr.pagesRendered++;

            const attempts = [];
            let standardResult = null;
            let standardError = null;
            activeStage = "OCR_RECOGNITION";
            try {
              await worker.setParameters({ tessedit_pageseg_mode: "3" });
              standardResult = await worker.recognize(canvas);
              attempts.push({
                mode: "AUTO",
                charCount: textOf(standardResult).length,
                confidence: confidenceOf(standardResult)
              });
            } catch (error) {
              standardError = String(error?.message || error).slice(0, 180);
              attempts.push({ mode: "AUTO", error: standardError });
            }

            let enhancedResult = null;
            let enhancedError = null;
            let thresholdCanvas = null;
            try {
              thresholdCanvas = makeThresholdCanvas(canvas);
              await worker.setParameters({ tessedit_pageseg_mode: "11" });
              enhancedResult = await worker.recognize(thresholdCanvas);
              attempts.push({
                mode: "SPARSE_TEXT_THRESHOLD",
                charCount: textOf(enhancedResult).length,
                confidence: confidenceOf(enhancedResult)
              });
            } catch (error) {
              enhancedError = String(error?.message || error).slice(0, 180);
              attempts.push({ mode: "SPARSE_TEXT_THRESHOLD", error: enhancedError });
            }

            if (!standardResult && !enhancedResult) {
              throw new Error("OCR failed on page " + pageNo +
                " (AUTO: " + (standardError || "no result") +
                "; SPARSE_TEXT_THRESHOLD: " + (enhancedError || "no result") + ")");
            }

            const selected = scoreOf(enhancedResult) > scoreOf(standardResult)
              ? enhancedResult
              : standardResult;
            const pageText = textOf(selected);
            const confidence = confidenceOf(selected);
            report.ocr.pagesProcessed++;
            report.ocr.pages.push({
              page: pageNo,
              charCount: pageText.length,
              confidence,
              selectedPass: selected === enhancedResult ? "SPARSE_TEXT_THRESHOLD" : "AUTO",
              attempts
            });
            if (pageText) {
              const qualityLabel = confidence !== null && confidence < 60 ? " · LOW OCR CONFIDENCE · VERIFY" : "";
              ocrPages.push("[Page " + pageNo + " · OCR · confidence " + (confidence === null ? "unknown" : Math.round(confidence) + "/100") + qualityLabel + "]\n" + pageText);
            }

            if (thresholdCanvas) {
              thresholdCanvas.width = 0;
              thresholdCanvas.height = 0;
            }
            canvas.width = 0;
            canvas.height = 0;
          }
          report.ocr.status = "COMPLETED";
        } catch (error) {
          report.failureStage = activeStage;
          report.error = String(error?.message || error).slice(0, 300);
        } finally {
          if (worker) {
            try { await worker.terminate(); }
            catch (error) {
              if (!report.error) report.error = "Tesseract worker termination: " + String(error?.message || error).slice(0, 200);
            }
          }
        }

        const ocrText = ocrPages.join("\n\n").slice(0, MAX_EXTRACTED_CHARS);
        const ocrMeaningful = ocrText.replace(/\[Page [^\]]+\]/g, "").replace(/\s/g, "");
        const ocrReadable = (ocrMeaningful.match(/[\p{L}\p{N}\p{P}]/gu) || []).length;
        const ocrReadableRatio = ocrMeaningful.length ? ocrReadable / ocrMeaningful.length : 0;
        const confidences = report.ocr.pages.map(item => item.confidence).filter(Number.isFinite);
        report.ocr.averageConfidence = confidences.length
          ? Number((confidences.reduce((sum, value) => sum + value, 0) / confidences.length).toFixed(1))
          : null;
        report.ocr.totalCharacters = ocrMeaningful.length;
        report.ocr.readableRatio = Number(ocrReadableRatio.toFixed(3));
        report.ocr.pagesNotProcessed = Math.max(0, pdf.numPages - report.ocr.pagesProcessed);

        if (!report.failureStage && (ocrMeaningful.length < 40 || ocrReadableRatio < 0.70 ||
            (report.ocr.averageConfidence !== null && report.ocr.averageConfidence < 45))) {
          report.failureStage = "OCR_QUALITY_CHECK";
          report.error = "OCR completed but the extracted text did not meet readability thresholds.";
        }
        if (report.failureStage) {
          const diagnostic = JSON.stringify(report);
          throw new Error("PDF extraction failed. Diagnostic report: " + diagnostic);
        }
        // Keep successful OCR diagnostics available to the upload UI so that
        // quality can be reviewed even when extraction passes its thresholds.
        lastPdfDiagnostic = report;
        if (pdf.numPages > report.ocr.pagesProcessed) {
          ocrPages.push("[OCR processed " + report.ocr.pagesProcessed + " of " + pdf.numPages + " pages. Remaining pages were not processed.]");
        }
        return ocrPages.join("\n\n").slice(0, MAX_EXTRACTED_CHARS);
      }
      // Surface diagnostics for the normal embedded-text path too. Previously,
      // successful PDFs that bypassed OCR produced no report in the chat.
      lastPdfDiagnostic = {
        pdfjs: { status: "READY", version: pdfjs.version || "unknown", pageCount: pdf.numPages },
        textLayer: {
          status: "USED",
          charCount: meaningful.length,
          readableRatio: Number(readableRatio.toFixed(3)),
          replacementChars
        },
        ocr: { status: "NOT_RUN", reason: "Embedded PDF text passed the existing readability gate." },
        extractionPath: "PDF_TEXT_LAYER",
        totalCharacters: extractedText.length
      };
      return extractedText;
    }
    if (lower.endsWith(".docx")) {
      const mammoth = await loadScriptOnce("https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js", "mammoth");
      const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
      const parsed = new DOMParser().parseFromString(result.value || "", "text/html");
      const output = [];
      const root = parsed.body;

      function collectDocumentNode(node) {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const tag = node.tagName.toLowerCase();

        if (tag === "table") {
          output.push("[TABLE]");
          Array.from(node.querySelectorAll("tr")).forEach((row, rowIndex) => {
            const cells = Array.from(row.children)
              .filter(cell => ["td", "th"].includes(cell.tagName.toLowerCase()))
              .map(cell => cell.textContent.replace(/\s+/g, " ").trim());
            if (cells.length) output.push("Row " + (rowIndex + 1) + ": " + cells.join(" | "));
          });
          output.push("[/TABLE]");
          return;
        }

        if (["p", "h1", "h2", "h3", "h4", "li"].includes(tag)) {
          const value = node.textContent.replace(/\s+/g, " ").trim();
          if (value) output.push((tag.startsWith("h") ? "[" + tag.toUpperCase() + "] " : "") + value);
          return;
        }

        Array.from(node.children).forEach(collectDocumentNode);
      }

      Array.from(root.children).forEach(collectDocumentNode);
      return output.join("\n").slice(0, MAX_EXTRACTED_CHARS);
    }
    if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
      const XLSX = await loadScriptOnce("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js", "XLSX");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const output = [];
      for (const sheetName of workbook.SheetNames) {
        output.push("SHEET: " + sheetName);
        output.push(XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]));
        if (output.join("\n").length >= MAX_EXTRACTED_CHARS) break;
      }
      return output.join("\n").slice(0, MAX_EXTRACTED_CHARS);
    }
    throw new Error("Supported files: PDF, DOCX, XLSX, XLS, CSV, TXT and MD.");
  }

  async function autoSaveAttachmentToBank(file) {
    const bank = window.ASTRAStorageBank;
    if (file?.astraStorageBankLocal) return "already-stored";
    if (!bank || typeof bank.saveFile !== "function") return "not-connected";
    const state = bank.getState();
    if (!state || !state.available) return "not-connected";
    try {
      const result = await bank.saveFile(file, "files/" + file.name);
      if (attachmentKind) {
        attachmentKind.textContent += result.backupStatus === "verified"
          ? " · saved to device + backup"
          : " · saved locally; backup pending";
      }
      return "saved";
    } catch (error) {
      return "failed: " + String(error?.message || "Please check Storage Bank permission.");
    }
  }

  if (attachButton && fileInput) {
    attachButton.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const accountFileLimit = 70_000_000; // Storage Bank policy: one 70 MB maximum for every account.
      if (file.size > accountFileLimit || file.size > MAX_FILE_BYTES) {
        if (status) status.textContent = "FILE TOO LARGE · YOUR PLAN LIMIT IS " + Math.floor(accountFileLimit / 1_000_000) + " MB";
        clearAttachment();
        return;
      }
      const lower = file.name.toLowerCase();
      const isImage = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
      let nativeStorage = null;
      let uploadSession = null;
      try {
        if (isImage) {
          if (!file.astraStorageBankLocal && window.ASTRAStorage && window.ASTRASupabase && API_URL) {
            const session = await window.ASTRASupabase.auth.getSession();
            const token = session.data?.session?.access_token;
            if (token) {
              uploadSession = await getNativeUploadSession(file, session.data?.session?.user?.id);
              if (status) status.textContent = "SAVING ORIGINAL IMAGE TO ASTRA STORAGE · 0%";
              try {
                nativeStorage = await window.ASTRAStorage.upload(file, {
                  apiUrl: API_URL, accessToken: token, uploadId: uploadSession.uploadId,
                  onProgress: progress => { if (status) status.textContent = "ASTRA IMAGE STORAGE · " + progress.percent + "%"; }
                });
                if (uploadSession.key) localStorage.removeItem(uploadSession.key);
               } catch (storageError) {
                if (file.size > 10 * 1024 * 1024) throw storageError;
                if (status) status.textContent = "NATIVE STORAGE OFFLINE · PREPARING AI PREVIEW";
              }
            }
          }
          if (file.size > 10 * 1024 * 1024 && !nativeStorage && !file.astraStorageBankLocal) {
            throw new Error("Large images require ASTRA native storage. The storage node is not connected yet.");
          }
          if (status) status.textContent = "PREPARING IMAGE PREVIEW · ORIGINAL REMAINS UNCHANGED";
          const preview = await createImagePreview(file);
          activeAttachment = {
            kind: "image", name: file.name, mimeType: preview.mimeType, originalMimeType: file.type,
            dataUrl: preview.dataUrl, previewBytes: preview.previewBytes, originalFile: file,
            ...(nativeStorage ? { nativeStorageId: nativeStorage.uploadId } : {}),
            ...(file.astraStorageBankLocal ? { storageBankLocal: true } : {})
          };
          if (attachmentThumb) { attachmentThumb.src = activeAttachment.dataUrl; attachmentThumb.hidden = false; }
          if (attachmentName) attachmentName.textContent = file.name;
          if (attachmentKind) attachmentKind.textContent = "AI preview ready · original " + Math.ceil(file.size / 1_000_000) + " MB" + (nativeStorage ? " · saved in ASTRA Storage" : "");
          if (attachmentPreview) attachmentPreview.hidden = false;
          const localSave = await autoSaveAttachmentToBank(file);
          if (status) status.textContent = localSave === "saved" || localSave === "already-stored"
            ? "IMAGE READY · ASTRA CAN ANALYSE IT · SAVED LOCALLY"
            : localSave === "not-connected"
              ? "IMAGE READY · CONNECT STORAGE BANK ONCE TO AUTO-SAVE"
              : "IMAGE READY · LOCAL AUTO-SAVE FAILED: " + String(localSave).slice(7, 120);
          return;
        }
        if (!file.astraStorageBankLocal && window.ASTRAStorage && window.ASTRASupabase && API_URL) {
          const session = await window.ASTRASupabase.auth.getSession();
          const token = session.data?.session?.access_token;
          if (token) {
            uploadSession = await getNativeUploadSession(file, session.data?.session?.user?.id);
            if (status) status.textContent = "SAVING ORIGINAL TO ASTRA STORAGE · 0%";
            try {
              nativeStorage = await window.ASTRAStorage.upload(file, { apiUrl: API_URL, accessToken: token, uploadId: uploadSession.uploadId,
                onProgress: progress => { if (status) status.textContent = "ASTRA STORAGE · " + progress.percent + "%"; } });
              if (uploadSession.key) localStorage.removeItem(uploadSession.key);

            } catch (storageError) {
              if (file.size > 10 * 1024 * 1024) throw storageError;
              if (status) status.textContent = "NATIVE STORAGE OFFLINE · USING STANDARD ATTACHMENT";
            }
          }
        }
        if (file.size > 10 * 1024 * 1024 && !nativeStorage && !file.astraStorageBankLocal) throw new Error("Large files require ASTRA native storage. The storage node is not connected yet.");
        if (status) status.textContent = "READING DOCUMENT · PLEASE WAIT";
        const extracted = await extractDocument(file);
        if (!extracted.trim()) throw new Error("No readable text was found. Scanned PDFs and image-only documents need OCR, which is not available yet.");
        activeAttachment = { kind: "document", name: file.name, mimeType: file.type || "application/octet-stream", text: extracted, originalFile: file, ...(nativeStorage ? { nativeStorageId: nativeStorage.uploadId } : {}), ...(file.astraStorageBankLocal ? { storageBankLocal: true } : {}) };
        currentDocument = { ...activeAttachment, conversationId: cloudConversation?.id || null };
        if (lastPdfDiagnostic) {
          addMessage(
            "PDF extraction diagnostics (text-layer or OCR path). Use Copy code to share this report for troubleshooting.\n\n```json\n" +
              JSON.stringify(lastPdfDiagnostic, null, 2) +
              "\n```",
            "bot"
          );
        }
        if (attachmentThumb) { attachmentThumb.hidden = true; attachmentThumb.removeAttribute("src"); }
        if (attachmentName) attachmentName.textContent = file.name;
        if (attachmentKind) attachmentKind.textContent = "Text extracted · up to " + MAX_EXTRACTED_CHARS.toLocaleString() + " characters";
        if (attachmentPreview) attachmentPreview.hidden = false;
        const localSave = await autoSaveAttachmentToBank(file);
        if (status) status.textContent = localSave === "saved" || localSave === "already-stored"
          ? "DOCUMENT READY · ASTRA CAN READ IT · SAVED LOCALLY"
          : localSave === "not-connected"
            ? "DOCUMENT READY · CONNECT STORAGE BANK ONCE TO AUTO-SAVE"
            : "DOCUMENT READY · LOCAL AUTO-SAVE FAILED: " + String(localSave).slice(7, 120);
      } catch (error) {
        const abandonedUploadId = error?.uploadId || nativeStorage?.uploadId || null;
        clearAttachment();
        if (abandonedUploadId) void deleteNativeAttachment(abandonedUploadId);
        const message = String(error?.message || "COULD NOT READ THIS FILE");
        const diagnosticMarker = "Diagnostic report: ";
        const diagnosticIndex = message.indexOf(diagnosticMarker);
        if (diagnosticIndex >= 0) {
          const rawDiagnostic = message.slice(diagnosticIndex + diagnosticMarker.length);
          let formattedDiagnostic = rawDiagnostic;
          try {
            formattedDiagnostic = JSON.stringify(JSON.parse(rawDiagnostic), null, 2);
          } catch {}
          addMessage(
            "PDF extraction failed. The complete diagnostic report is below. Use the Copy code button to send it here.\n\n```json\n" +
              formattedDiagnostic +
              "\n```",
            "bot"
          );
          if (status) status.textContent = "PDF DIAGNOSTIC READY · USE COPY CODE";
        } else if (status) {
          status.textContent = message.slice(0, 120);
        }
      }
    });
  }
  document.addEventListener("astra:storage-bank-use-file", event => {
    const storedFile = event.detail?.file;
    if (!(storedFile instanceof Blob) || !fileInput) {
      if (status) status.textContent = "COULD NOT LOAD THIS STORAGE BANK FILE INTO CHAT";
      return;
    }
    if (typeof DataTransfer !== "function") {
      if (status) status.textContent = "THIS BROWSER CANNOT PASS A STORED FILE INTO THE CHAT ATTACHMENT PICKER";
      return;
    }
    try {
      Object.defineProperty(storedFile, "astraStorageBankLocal", { value: true });
      const transfer = new DataTransfer();
      transfer.items.add(storedFile);
      fileInput.files = transfer.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      if (status) status.textContent = "LOADING LOCAL FILE FOR ASTRA · " + storedFile.name;
    } catch (error) {
      if (status) status.textContent = String(error?.message || "COULD NOT LOAD LOCAL FILE").slice(0, 140);
    }
  });

  if (removeAttachment) removeAttachment.addEventListener("click", () => {
    const abandonedUploadId = activeAttachment?.nativeStorageId || null;
    clearAttachment();
    if (abandonedUploadId) void deleteNativeAttachment(abandonedUploadId);
  });

  async function resolveStorageBankFileReference(message) {
    const candidates = String(message || "").match(/[A-Za-z0-9_./-]+\.(?:pdf|docx|xlsx|xls|csv|txt|md|png|jpe?g|webp)\b/gi) || [];
    if (!candidates.length) return { matched: false };
    const bank = window.ASTRAStorageBank;
    if (!bank || typeof bank.listFiles !== "function" || typeof bank.readFile !== "function") {
      return { matched: true, error: "I found a filename in your message, but ASTRA Storage Bank is not connected on this website. Reconnect it in ASTRA Chat and try again." };
    }
    try {
      const state = typeof bank.getState === "function" ? bank.getState() : null;
      if (!state || !state.available) {
        return { matched: true, error: "I found a filename in your message, but ASTRA cannot currently access your Storage Bank. Reconnect the folder permission and try again." };
      }
      const files = await bank.listFiles();
      const normalize = value => String(value || "").split(String.fromCharCode(92)).join("/").split("/").filter(Boolean).join("/").toLowerCase();
      for (const candidate of candidates) {
        const wanted = normalize(candidate);
        const basename = wanted.split("/").pop();
        const matches = files.filter(item => {
          const path = normalize(item.path || item.name);
          // A dashboard/index path may include a Storage Bank root prefix.
          // Explicit paths should match either exactly or as a complete trailing path.
          return path === wanted || (wanted.includes("/") && path.endsWith("/" + wanted)) || (!wanted.includes("/") && path.split("/").pop() === basename);
        });
        if (matches.length > 1) {
          return { matched: true, error: "I found more than one file named “" + basename + "”. Please reference its full Storage Bank path, such as \`files/" + basename + "\`." };
        }
        if (!matches.length) continue;
        const entry = matches[0];
        const blob = await bank.readFile(entry.path || entry.name);
        const fileName = entry.name || String(entry.path || candidate).split("/").pop();
        const mimeType = entry.mimeType || blob.type || "application/octet-stream";
        const file = new File([blob], fileName, { type: mimeType });
        Object.defineProperty(file, "astraStorageBankLocal", { value: true });
        if (file.size > 70_000_000) {
          return { matched: true, error: "“" + fileName + "” exceeds ASTRA’s 70 MB per-file processing limit." };
        }
        if (["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          const preview = await createImagePreview(file);
          activeAttachment = {
            kind: "image", name: file.name, mimeType: preview.mimeType,
            originalMimeType: file.type, dataUrl: preview.dataUrl,
            previewBytes: preview.previewBytes, originalFile: file, storageBankLocal: true
          };
          if (attachmentThumb) { attachmentThumb.src = preview.dataUrl; attachmentThumb.hidden = false; }
          if (attachmentName) attachmentName.textContent = file.name;
          if (attachmentKind) attachmentKind.textContent = "Loaded from ASTRA Storage Bank · ready for analysis";
        } else {
          const extracted = await extractDocument(file);
          if (!extracted.trim()) {
            return { matched: true, error: "ASTRA found “" + fileName + "”, but could not extract readable text from it. Scanned PDFs may need OCR." };
          }
          activeAttachment = {
            kind: "document", name: file.name, mimeType: file.type || "application/octet-stream",
            text: extracted, originalFile: file, storageBankLocal: true
          };
          currentDocument = { ...activeAttachment, conversationId: cloudConversation?.id || null };
          if (attachmentThumb) { attachmentThumb.hidden = true; attachmentThumb.removeAttribute("src"); }
          if (attachmentName) attachmentName.textContent = file.name;
          if (attachmentKind) attachmentKind.textContent = "Loaded from ASTRA Storage Bank · " + extracted.length.toLocaleString() + " characters extracted";
        }
        if (attachmentPreview) attachmentPreview.hidden = false;
        return { matched: true, attachment: activeAttachment };
      }
      const wantedName = normalize(candidates[0]).split("/").pop();
      const indexedPaths = files
        .filter(item => normalize(item.path || item.name).split("/").pop() === wantedName)
        .map(item => normalize(item.path || item.name));
      const indexDetail = indexedPaths.length
        ? " Chat currently indexes: " + indexedPaths.join(", ") + "."
        : " Chat's current index contains no file with the name “" + wantedName + "”.";
      return { matched: true, error: "I couldn't find the requested path “" + candidates[0] + "” in Chat's Storage Bank index." + indexDetail + " The dashboard and Chat may be using different folder handles; no file was attached." };
    } catch (error) {
      return { matched: true, error: "ASTRA found a Storage Bank file reference but couldn't read the file: " + String(error?.message || "Check folder permission.") };
    }
  }

  function isCodeProjectCreationRequest(message) {
    const value = String(message || "").trim();
    const documentDraft = /\b(?:pdf|docx|word document|proposal|report|resume|cv|invoice|letter|essay|white paper)\b/i.test(value) &&
      /\b(?:create|make|build|generate|write|draft|prepare|export)\b/i.test(value);
    if (documentDraft) return false;
    const creates = /\b(?:create|make|build|generate|develop|design|code|program|implement|explain)\b/i.test(value);
    const target = /\b(?:game|platformer|website|web\s*app|webpage|application|app|calculator|dashboard|simulator|simulation|interactive\s+(?:tool|project|experience|demo)|quiz|tool|black\s*hole|visuali[sz]er)\b/i.test(value);
    const external = /\b(?:in|to|inside|on)\s+(?:my\s+)?(?:github|gitlab|repository|repo|google drive|dropbox|onedrive|notion|slack)\b/i.test(value);
    const asksForInteractiveVisual = /\b(?:interactive|visual)\b/i.test(value) && /\b(?:simulation|simulator|visualization|visualiser|visualizer)\b/i.test(value);
    const explanation = /\b(?:how to|what is|explain|teach me|example of)\b/i.test(value) && !asksForInteractiveVisual && !/\b(?:make|create|build|generate)\b/i.test(value);
    return creates && target && !external && !explanation;
  }

  function classifyCreationOutputMode(message) {
    const value = String(message || "").trim();
    const explicitBoth = /\b(?:both|in chat and (?:as|in|with) (?:a )?(?:download|file)|(?:preview|show|display).{0,55}(?:download|file)|(?:download|file).{0,55}(?:preview|chat))\b/i.test(value);
    const explicitPreview = /\b(?:in chat|inside (?:this|the) chat|directly (?:in|inside) (?:this )?chat|right here|live preview|interactive preview|show it here|no (?:files|downloads))\b/i.test(value) ||
      /\blive\b[^.!?\n]{0,40}\bpreview\b/i.test(value);
    // File mentions inside explicit negative instructions describe what NOT to
    // deliver; they must not override a request for an in-chat preview.
    const positiveFileIntent = value.replace(/\b(?:do not|don't|never|no)\b[^.!?\n]{0,180}\b(?:files?|downloads?|source code|zip)\b[^.!?\n]*(?:[.!?]|$)/gi, " ");
    const explicitFiles = /\b(?:download|downloadable|zip|files?|source code|complete project|full project|all files|offline|deliver|package|export)\b/i.test(positiveFileIntent) ||
      /\b[\w.-]+\.(?:html?|css|m?js|cjs|ts|tsx|jsx|py|csv|md|json|xml|svg|sql|ya?ml|toml)\b/i.test(positiveFileIntent);
    const detailed = value.length > 280 ||
      /\b(?:complete|full|multiple levels|keyboard controls|mobile controls|technical requirements|game[- ]over|victory screen|responsive layout|offline)\b/i.test(value) ||
      (value.match(/\b(?:include|must|should|with|support|ensure)\b/gi) || []).length >= 3;
    if (explicitBoth) return "both";
    if (explicitPreview && !explicitFiles) return "preview";
    return explicitFiles || detailed ? "files" : "preview";
  }

  function isStandaloneLocalArtifactRequest(message) {
    const value = String(message || "").trim();
    const documentDraft = /\b(?:pdf|docx|word document|proposal|report|resume|cv|invoice|letter|essay|white paper)\b/i.test(value) &&
      /\b(?:create|make|generate|write|draft|prepare|export)\b/i.test(value);
    if (documentDraft) return false;
    const asksForInteractiveVisual = /\b(?:interactive|visual)\b/i.test(value) && /\b(?:simulation|simulator|visualization|visualiser|visualizer)\b/i.test(value);
    const asksToCreate = /\b(create|make|generate|write|export|prepare|build)\b/i.test(value) || asksForInteractiveVisual;
    const namesArtifact = /\b(html file|css file|javascript file|typescript file|python file|script file|csv file|markdown file|text file|json file|xml file|svg file|sql file|yaml file|toml file|downloadable file|source file)\b/i.test(value) || /\b[\w.-]+\.(?:html?|css|m?js|cjs|ts|tsx|jsx|py|csv|md|json|xml|svg|sql|ya?ml|toml)\b/i.test(value);
    const explicitlyExternal = /\b(?:in|to|inside|on)\s+(?:my\s+)?(?:github|gitlab|repository|repo|google drive|dropbox|onedrive|notion|slack)\b/i.test(value);
    const asksForExplanation = /\b(?:how to|what is|explain|teach me|example of)\b/i.test(value) && !asksForInteractiveVisual && !/\b(?:make|create|build|generate)\b/i.test(value);
    return (asksToCreate && (namesArtifact || isCodeProjectCreationRequest(value))) && !explicitlyExternal && !asksForExplanation;
  }

  async function requestChatAgentPlan(message) {
    // Explanations and how-to questions must never be interpreted as account actions.
    if (/^(?:(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:explain|describe|teach)\b|(?:can|could|would)\s+you\s+tell me\s+how\b|why\b|how\s+(?:does|do|is|are|can|could|would|to)\b|what\s+(?:is|are|does|do|happens)\b)/i.test(String(message || "").trim())) return null;
    const documentDraft = /\b(?:pdf|docx|word document|proposal|report|resume|cv|invoice|letter|essay|white paper)\b/i.test(String(message || "")) &&
      /\b(?:create|make|generate|write|draft|prepare|export)\b/i.test(String(message || ""));
    if (documentDraft) return null;
    // Self-contained artifact creation must not be converted into connected-app actions.
    if (isExplicitStaticWebBuildRequest(message) || isInteractiveWebProjectRequest(message) || isStandaloneLocalArtifactRequest(message)) return null;
    // Route read-only GitHub diagnostics to the connected-app planner.
    // "Do not create files" must never accidentally trigger project generation.
    const githubReadOnlyIntent = /\b(github|repository|repo)\b/i.test(message) &&
      /\b(read-only|read only|diagnostic|inspect|branches|branch names|repository metadata|read the file)\b/i.test(message);
    // Coding requests now use the connected-repository agent. ASTRA must inspect and edit
    // the user's authorized GitHub project rather than silently generating a standalone ZIP.
    const codingProjectIntent = !githubReadOnlyIntent &&
      /\b(create|make|build|generate|write|implement|develop)\b/i.test(message) &&
      /\b(website|web site|webpage|web page|web app|web application|landing page|frontend|android|apk|mobile app|calculator|software|codebase|source code)\b/i.test(message);
    const actionVerb=/\b(create|make|build|draft|compose|write|add|schedule|plan|search|find|read|summarize|update|edit|delete|remove|open|close|comment|review|test|run|deploy|publish|commit|push|pull|merge|install|connect|upload|download|fix|debug|refactor|implement|improve|optimize|modify|rewrite)\b/i;
    const appOrResource=/\b(github|gitlab|repository|repo|pull request|issue|gmail|e-?mail|calendar|event|meeting|drive|document|file|slack|notion|trello|linear|database|project|model|workflow|connected app)\b/i;
    const recent=history.slice(-6);
    const latestHasIntent=(actionVerb.test(message)&&appOrResource.test(message))||codingProjectIntent;
    const lastRecent=recent.at(-1), previousRecent=recent.at(-2);
    const awaitingDetails=lastRecent?.role==="assistant"&&typeof lastRecent.content==="string"&&
      /\b(?:before I can|to proceed|please provide|which (?:date|time|recipient|subject)|what (?:date|time|recipient|subject))\b/i.test(lastRecent.content)&&/\?\s*$/.test(lastRecent.content.trim());
    const isShortClarification=typeof message==="string"&&message.length>0&&message.length<=240&&!/\b(thanks|thank you|thx|hello|hi|hey|good morning|good evening|bye)\b/i.test(message);
    const priorIntent=awaitingDetails&&isShortClarification&&previousRecent?.role==="user"&&typeof previousRecent.content==="string"&&actionVerb.test(previousRecent.content)&&appOrResource.test(previousRecent.content);
    const hasGitHubCodeContext=history.slice(-5,-1).some(item=>item?.role==="assistant"&&typeof item.content==="string"&&item.content.startsWith("GITHUB FILE CONTEXT"));
    const codeFollowUp=hasGitHubCodeContext&&actionVerb.test(message);
    if(!latestHasIntent&&!priorIntent&&!codeFollowUp) return null;
    const session=window.ASTRASupabase?await window.ASTRASupabase.auth.getSession():null, token=session?.data?.session?.access_token;
    if(!token) return {handled:true,reply:"Sign in before asking ASTRA to create connected-app items."};
    const response=await fetch(API_URL.replace(/\/+$/,"")+"/agent/plan",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({message,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC",history:recent.map(item=>({role:item.role,content:String(item.content||"").slice(0,9000)}))})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok&&!result.handled) throw new Error(result.error||"ASTRA could not prepare the connected-app action.");
    return result;
  }
  function renderChatActionProposal(bubble,proposal,archiveId=null) {
    if(!bubble||!proposal||!proposal.plan||!Array.isArray(proposal.plan.steps)||!Array.isArray(proposal.steps)||proposal.steps.length<1||proposal.steps.length>5)return;
    const content=bubble.querySelector(".astra-message-content")||bubble,card=document.createElement("section");
    card.className="astra-chat-action-card";card.style.cssText="margin-top:14px;padding:14px;border:1px solid #3b82f6;border-radius:14px;background:rgba(37,99,235,.12)";
    if(archiveId)card.dataset.actionProposalId=archiveId;
    const heading=document.createElement("strong");heading.textContent="ASTRA ACTION PLAN · "+proposal.steps.length+" STEP"+(proposal.steps.length===1?"":"S");
    const description=document.createElement("p");description.textContent="Review every step and its exact inputs. Nothing changes until you approve this complete plan.";description.style.cssText="font-size:13px;line-height:1.5;color:#bfdbfe";
    card.append(heading,description);
    proposal.steps.forEach((step,index)=>{
      const section=document.createElement("section");section.style.cssText="margin-top:12px;padding-top:10px;border-top:1px solid #355b88";
      const label=document.createElement("strong");label.textContent=(index+1)+". "+String(step.actionName||step.actionId||"Registered action")+" · "+String(step.appId||"app");
      const summary=document.createElement("p");summary.textContent=String(step.description||"").slice(0,500);summary.style.cssText="font-size:12px;color:#bfdbfe";
      const details=document.createElement("pre");details.textContent=JSON.stringify(step.actionInput,null,2);details.style.cssText="max-height:180px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:10px;border-radius:9px;background:#111827;color:#dbeafe;font-size:12px";
      section.append(label,summary,details);card.appendChild(section);
    });
    content.appendChild(card);
    if(!window.ASTRA||typeof window.ASTRA.executeApprovedAction!=="function"){const p=document.createElement("p");p.textContent="Secure approval is unavailable. Refresh ASTRA; no action was executed.";card.appendChild(p);return;}
    const liveProgress = document.createElement("section");
    liveProgress.className = "astra-inline-work-progress";
    liveProgress.setAttribute("aria-live", "polite");
    const liveHeading = document.createElement("strong");
    liveHeading.textContent = "LIVE WORK";
    const liveList = document.createElement("ol");
    liveProgress.append(liveHeading, liveList);
    card.appendChild(liveProgress);
    const progressRows = new Map();
    proposal.steps.forEach((step, index) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = String(step.actionName || step.actionId || "Agent action");
      const state = document.createElement("small");
      state.textContent = "Waiting for approval";
      row.append(name, state);
      liveList.appendChild(row);
      progressRows.set(step.actionId, { row, state, index });
    });
    const updateLiveProgress = event => {
      const action = Array.isArray(event?.details?.actions) ? event.details.actions[0] : null;
      if (!action?.id) return;
      const entry = progressRows.get(action.id);
      if (!entry) return;
      entry.row.dataset.state = event.status || "started";
      entry.state.textContent = event.status === "started" ? "In progress" :
        event.status === "succeeded" ? "Completed" :
        event.status === "failed" ? "Failed" : "Waiting";
    };
    window.ASTRA.executeApprovedAction({plan:proposal.plan,approvalHost:card,message:proposal.message,onProgress:updateLiveProgress}).then(async result=>{
      const p=document.createElement("p");p.setAttribute("aria-live","polite");
      if(!result){p.textContent="Cancelled. No connected-app action was executed.";removeAstraActionProposal(archiveId);}
      else if(result.ok){p.textContent="ASTRA completed "+result.results.length+" of "+proposal.steps.length+" approved plan step(s). Review the returned repository context below before requesting the next coding change.";removeAstraActionProposal(archiveId);}
      else {const failed=result.results?.find(item=>!item.ok);p.textContent="ASTRA stopped safely: "+(failed?.error||"a plan step did not complete")+". Later steps were not run.";}
      card.appendChild(p);
      if(result?.ok&&Array.isArray(result.results)){
        const githubContext=result.results.filter(item=>item?.appId==="github"&&item.ok&&item.output&&typeof item.output==="object");
        const contextEntries=[];
        for(const item of githubContext){
          const output=item.output;
          if(item.action==="github_read_file"&&typeof output.content==="string"){
            const step=proposal.steps.find(candidate=>candidate.actionId===item.action&&candidate.actionInput?.path===output.path);
            contextEntries.push("GITHUB FILE CONTEXT · "+String(output.repository||"repository")+"/"+String(output.path||"file")+"\nBRANCH/REF: "+String(step?.actionInput?.ref||"not specified")+"\nCURRENT BLOB SHA: "+String(output.sha||"unavailable")+"\n\n"+output.content);
          }else if(item.action==="github_list_repositories"&&Array.isArray(output.repositories)){
            contextEntries.push("CONNECTED GITHUB REPOSITORIES\n"+output.repositories.slice(0,20).map(repo=>String(repo.fullName||repo.name||"repository")+" · default branch: "+String(repo.defaultBranch||"unknown")+" · "+(repo.permissions?.push?"write access":"read access")).join("\n"));
          }else if(item.action==="github_get_repository"){
            const branches=Array.isArray(output.branches)?output.branches.slice(0,20).map(name=>"  - "+String(name).slice(0,120)):[];
            const permissions=output.permissions&&typeof output.permissions==="object"?output.permissions:{};
            const details=[
              "GITHUB REPOSITORY DETAILS",
              "Repository: "+String(output.fullName||"unknown"),
              "Visibility: "+(output.private===true?"Private":"Public"),
              "Default branch: "+String(output.defaultBranch||"unknown"),
              "Description: "+String(output.description||"(none)"),
              "Permissions: "+["read="+(permissions.pull===true),"write="+(permissions.push===true),"admin="+(permissions.admin===true)].join(", "),
              "Branch page: "+String(Number.isInteger(output.branchPage)?output.branchPage:1)+" · "+String(branches.length)+" branches shown",
              "Branches:",
              ...(branches.length?branches:["  (No branch names returned.)"]),
              "More branches available: "+(output.hasMoreBranches===true?"yes":"no"),
              ...(output.hasMoreBranches===true?["Next page: "+String((Number.isInteger(output.branchPage)?output.branchPage:1)+1)]:[]),
              "Branch listing available: "+(output.branchListingAvailable===false?"no":"yes"),
              ...(output.ref?["Requested branch: "+String(output.ref),"Exact branch verified: "+(output.refVerified===true?"yes":"no")]:[]),
              ...(output.ref?["Recursive file inventory: "+(output.treeAvailable===true?"available":"unavailable")]:[]),
              ...(output.ref&&output.treeAvailable===true?[
                "Tracked files"+(output.treeTruncated===true?" (first 40; inventory truncated)":"")+":",
                ...(Array.isArray(output.filePaths)&&output.filePaths.length?output.filePaths.slice(0,40).map(path=>"  - "+String(path).slice(0,180)):["  (No tracked file paths returned.)"])
              ]:output.ref?["File inventory could not be retrieved for this branch."]:[])
            ];
            contextEntries.push(details.join("\n"));
          }
        }
        const contextText=contextEntries.join("\n\n---\n\n").slice(0,9000);
        if(contextText){
          const contextBubble=addMessage(contextText,"bot");
          const contextContent=contextBubble?.querySelector(".astra-message-content")||contextBubble;
          if(contextContent){const pre=document.createElement("pre");pre.textContent=contextText;pre.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:520px;overflow:auto;padding:12px;border:1px solid #355b88;border-radius:9px;background:#111827;color:#dbeafe;font-size:12px";contextContent.replaceChildren(pre);}
          const contextSequence=history.length;
          history.push({role:"assistant",content:contextText});
          let contextPersisted=false;
          if(window.ASTRACloud&&cloudReady&&cloudConversation?.id){
            try{
              await window.ASTRACloud.appendMessages(cloudConversation,[
                {role:"assistant",content:contextText,sequence_no:contextSequence}
              ]);
              await refreshCloudArchive();
              contextPersisted=true;
            }catch(saveError){
              console.warn("ASTRA GitHub repository context cloud save failed",saveError);
            }
          }
          if(window.ASTRAMemory){
            const localSaved=window.ASTRAMemory.saveCurrentMessages(history)===true;
            contextPersisted=contextPersisted||localSaved;
          }
          if(!contextPersisted){
            const persistenceNotice=document.createElement("p");
            persistenceNotice.textContent="Repository results are visible now, but ASTRA could not save them to this conversation. Keep this chat open and retry the repository inspection.";
            persistenceNotice.setAttribute("role","status");
            card.appendChild(persistenceNotice);
          }
        }
      }
      if(result?.ok&&Array.isArray(result.results)&&typeof window.ASTRA?.downloadBuildArtifact==="function"){
        result.results.forEach(item=>{
          const output=item?.output;
          if(item?.action!=="github_list_build_artifacts"||!Array.isArray(output?.artifacts))return;
          output.artifacts.filter(artifact=>artifact&&artifact.expired!==true&&Number.isSafeInteger(artifact.id)&&typeof artifact.downloadPath==="string").forEach(artifact=>{
            const button=document.createElement("button");button.type="button";button.textContent="DOWNLOAD · "+String(artifact.name||"BUILD ARTIFACT").slice(0,80);
            button.style.cssText="display:block;margin-top:8px;padding:9px 12px;border-radius:8px;cursor:pointer";
            button.addEventListener("click",async()=>{button.disabled=true;button.textContent="PREPARING DOWNLOAD…";try{await window.ASTRA.downloadBuildArtifact({repositoryFullName:output.repository,runId:output.runId,artifactId:artifact.id,downloadPath:artifact.downloadPath,fileName:artifact.name});button.textContent="DOWNLOAD STARTED";}catch(error){button.disabled=false;button.textContent="DOWNLOAD FAILED · RETRY";const note=document.createElement("p");note.textContent=error.message||"Artifact download failed.";card.appendChild(note);}});
            card.appendChild(button);
          });
        });
      }
    }).catch(error=>{const p=document.createElement("p");p.textContent=error.message||"The approved plan failed. Check Connected Apps for status.";card.appendChild(p);});
  }

  async function send(text) {
    if (renderNovaCapacityLock()) {
      if (status) status.textContent = "NOVA PAUSED · WAIT FOR THE PROVIDER RESET COUNTDOWN";
      return;
    }
    if (!signedIn) {
      const accountDialog = document.getElementById("astraAccountDialog");
      if (accountDialog && !accountDialog.open && typeof accountDialog.showModal === "function") accountDialog.showModal();
      if (status) status.textContent = "SIGN IN REQUIRED";
      return;
    }
    if (busy) return;
    if (!activeAttachment) {
      const fileReference = await resolveStorageBankFileReference(text);
      if (fileReference.matched && fileReference.error) {
        if (status) status.textContent = fileReference.error.slice(0, 180);
        addMessage(fileReference.error, "bot");
        return;
      }
    }
    const rawMessage = typeof text === "string" ? text : "";
    if (rawMessage.length > MAX_USER_MESSAGE_CHARS) {
      if (status) status.textContent = "MESSAGE TOO LONG · LIMIT IS 80,000 CHARACTERS";
      return;
    }
    const message = rawMessage.trim() || (activeAttachment?.kind === "image" ? "Please analyse the attached image and describe what you can see." : activeAttachment?.kind === "document" ? "Please read the attached document and summarise its contents." : "");
    if (!message && !activeAttachment) return;

    // Do not send a document request until the authenticated cloud conversation is ready.
    // The auth-ready event and cloud archive initialization are asynchronous.
    if (window.ASTRACloud && window.ASTRASupabase && !cloudReady) {
      await initializeCloudArchive();
    }
    if (activeAttachment?.kind === "document" && (!cloudReady || !cloudConversation?.id)) {
      if (status) status.textContent = "CLOUD CONVERSATION NOT READY · DOCUMENT NOT SENT";
      return;
    }

    busy = true;
    activeRequestController = new AbortController();
    input.disabled = true;

    const sendButton = form.querySelector("button[type='submit']");
    if (sendButton) {
      sendButton.disabled = false;
      sendButton.textContent = "■";
      sendButton.setAttribute("aria-label", "Stop ASTRA response");
      sendButton.title = "Stop response";
    }
    input.placeholder = "ASTRA is thinking…";
    if (status) status.textContent = "ASTRA IS THINKING";

    if (welcome) welcome.hidden = true;

    const userSequence = history.length;
    const attachmentForSend = activeAttachment;
    if (attachmentForSend?.kind === "document") {
      currentDocument = { ...attachmentForSend, conversationId: cloudConversation?.id || null };
    }
    const archivedMessage = message + (attachmentForSend ? (message ? "\n" : "") + "[" + (attachmentForSend.kind === "image" ? "Image" : "File") + " attached: " + attachmentForSend.name + (attachmentForSend.nativeStorageId ? " · ASTRA storage ID: " + attachmentForSend.nativeStorageId : "") + "]" : "");
    addMessage(message, "user", userSequence, attachmentForSend);
    input.value = "";
    clearAttachment();
    resizeComposer();
    history.push({ role: "user", content: archivedMessage });
    if (window.ASTRAMemory && !cloudReady) window.ASTRAMemory.saveCurrentMessages(history);
    if (window.ASTRACloud && cloudReady && cloudConversation) {
      try {
        await window.ASTRACloud.appendMessages(cloudConversation, [
          { role: "user", content: archivedMessage, sequence_no: userSequence }
        ]);
      } catch (saveError) {
        if (status) status.textContent = "CLOUD SAVE ISSUE · " + (saveError.message || "RETRY LATER");
      }
    }

    currentActivityItems = [];
    const typing = addMessage("", "bot");
    typing.classList.add("astra-message-loading");
    const thinkingDots = document.createElement("span");
    thinkingDots.className = "astra-thinking-dots";
    thinkingDots.setAttribute("role", "status");
    thinkingDots.setAttribute("aria-label", "ASTRA is responding");
    thinkingDots.innerHTML = "<span></span><span></span><span></span>";
    typing.appendChild(thinkingDots);
    const activityPanel = document.createElement("div");
    activityPanel.className = "astra-activity-panel astra-live-work-panel";
    activityPanel.setAttribute("aria-live", "polite");
    const workHeading = document.createElement("strong");
    workHeading.textContent = "NOVA IS WORKING";
    const workList = document.createElement("ol");
    workList.className = "astra-live-work-steps";
    const workRows = new Map();
    const addWorkStep = (id, label, state = "active") => {
      let entry = workRows.get(id);
      if (!entry) {
        const row = document.createElement("li");
        row.dataset.step = id;
        const name = document.createElement("span");
        name.textContent = label;
        const marker = document.createElement("small");
        row.append(name, marker);
        workList.appendChild(row);
        entry = { row, marker, name };
        workRows.set(id, entry);
      } else {
        entry.name.textContent = label;
      }
      entry.row.dataset.state = state;
      entry.marker.textContent = state === "completed" ? "DONE" : state === "failed" ? "FAILED" : "WORKING";
      if (chat && chat.scrollHeight - chat.scrollTop - chat.clientHeight < 180) {
        requestAnimationFrame(() => chat.scrollTo({ top: chat.scrollHeight, behavior: "smooth" }));
      }
      return entry.row;
    };
    addWorkStep("understanding", "Understanding your request", "completed");
    addWorkStep("routing", "Selecting the right ASTRA tools for this task", "active");
    activityPanel.append(workHeading, workList);
    // Keep progress independent from the transient typing bubble so it paints and
    // updates throughout the request, even while the assistant bubble is replaced.
    chat.appendChild(activityPanel);
    const toolActivityList = document.createElement("div");
    toolActivityList.className = "astra-live-work-tools";
    // Tool payload details stay internal; the chat shows real Nova work stages.
    const showActivity = items => {
      currentActivityItems = safeLogItems(items);
      addWorkStep("context", "Checking conversation context and available tools", "completed");
      toolActivityList.replaceChildren();
      const heading = document.createElement("strong");
      heading.textContent = "TOOLS ACTUALLY USED";
      toolActivityList.appendChild(heading);
      if (!Array.isArray(items) || !items.length) {
        const line = document.createElement("div");
        line.textContent = "No external tools used for this answer.";
        activityPanel.appendChild(line);
        activityPanel.appendChild(toolActivityList);
        return;
      }
      items.forEach(item => {
        const row = document.createElement("div");
        row.className = "astra-activity-item";
        const toolNames = {
          web_search: "Web Search",
          calculator: "Calculator",
          text_analyze: "Text Analysis",
          gmail_search: "Gmail",
          calendar_events: "Google Calendar",
          github_repo_search: "GitHub Repository Search",
          github_repo_details: "GitHub Repository Details"
        };
        const label = document.createElement("span");
        label.textContent = (toolNames[item.tool] || "Connected tool") + " · " + (item.status === "completed" ? "completed" : "unavailable");
        row.appendChild(label);
        if (item.tool === "web_search" && item.query) {
          const query = document.createElement("small");
          query.textContent = "Query: " + String(item.query).slice(0, 800);
          row.appendChild(query);
        }
        if (item.tool === "web_search" && Number.isInteger(item.resultCount)) {
          const count = document.createElement("small");
          count.textContent = item.resultCount + " source(s) returned";
          row.appendChild(count);
        }
        if (item.tool === "web_search" && item.status !== "completed" && item.reason) {
          const reasonLabels = {
            rate_limited: "A search provider rate limit was reached",
            provider_error: "A search provider returned an error",
            timeout: "Web research timed out",
            network_error: "A provider connection failed",
            no_valid_results: "No usable sources were returned",
            restricted_query: "This request cannot be sent to web search"
          };
          const reason = document.createElement("small");
          reason.textContent = reasonLabels[item.reason] || "Web research unavailable";
          row.appendChild(reason);
        }
        if (item.tool === "web_search" && item.providers) {
          const providers = document.createElement("small");
          const names = { google_search: "Google Search", tavily: "Tavily" };
          providers.textContent = "Providers: " + Object.entries(item.providers)
            .map(([key, value]) => (names[key] || key) + " " + value.replaceAll("_", " "))
            .join(" · ");
          row.appendChild(providers);
        }
        if (item.tool === "web_search" && typeof item.searchSuggestionsHtml === "string" && item.searchSuggestionsHtml.length) {
          const suggestions = document.createElement("iframe");
          suggestions.title = "Google Search suggestions";
          suggestions.setAttribute("sandbox", "");
          suggestions.referrerPolicy = "no-referrer";
          suggestions.loading = "lazy";
          suggestions.style.width = "100%";
          suggestions.style.height = "112px";
          suggestions.style.border = "0";
          suggestions.style.borderRadius = "8px";
          suggestions.style.background = "transparent";
          suggestions.srcdoc = item.searchSuggestionsHtml.slice(0, 5000);
          row.appendChild(suggestions);
        }
        if (Array.isArray(item.sources)) item.sources.slice(0, 4).forEach(source => {
          let url;
          try { url = new URL(source.url); } catch { return; }
          if (!["https:", "http:"].includes(url.protocol)) return;
          const link = document.createElement("a");
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = String(source.title || "Source").slice(0, 180) + (source.provider ? " · " + String(source.provider).slice(0, 40) : "");
          row.appendChild(link);
        });
        toolActivityList.appendChild(row);
      });
      activityPanel.appendChild(toolActivityList);
    };
    const setActivityPhase = message => {
      if (/Generating response/i.test(message)) {
        addWorkStep("context", "Checking conversation context and available tools", "completed");
        addWorkStep("response", "Generating ASTRA's response", "active");
      } else if (/Response received/i.test(message)) {
        for (const [id, entry] of workRows) {
          entry.row.dataset.state = "completed";
          entry.marker.textContent = "DONE";
        }
      }
    };
    const updateWorkProgress = event => {
      const action = Array.isArray(event?.details?.actions) ? event.details.actions[0] : null;
      if (!action?.id) return;
      const toolNames = {
        web_search: "Searching the web",
        github_repo_search: "Searching GitHub repositories",
        github_repo_details: "Inspecting GitHub repository",
        gmail_search: "Searching Gmail",
        calendar_events: "Checking Google Calendar",
        calculator: "Running calculation",
        text_analyze: "Analyzing text",
        npm_package_search: "Searching npm packages",
        gitlab_project_search: "Searching GitLab projects",
        arxiv_paper_search: "Searching research papers",
        huggingface_model_search: "Searching AI models",
        huggingface_dataset_search: "Searching AI datasets"
      };
      const label = toolNames[action.id] || ("Running " + action.id.replaceAll("_", " "));
      const state = event.status === "started" ? "active" : event.status === "succeeded" ? "completed" : "failed";
      addWorkStep("tool:" + action.id, label, state);
    };

    // These values are also needed by the catch handler. Keep them in the
    // function scope so a failed network/model request can be shown to the user.
    let queueAssistantPersisted = false;
    let persistedQueueReply = "";

    try {
      const typingContent = typing.querySelector(".astra-message-content");
      const requestStartedAt = performance.now();
      let firstTokenMs = null;
      if (isClearImageGenerationRequest(message)) await verifyPrivateImageBackend();
      let data;
      addWorkStep("routing", "Routing your task to the right ASTRA capabilities", "active");
      let builderHandled = false;
      const useNova = true; // Single-pipeline invariant: never fall back to the retired ASTRA assistant.
      const standaloneHtmlRequest = isStandaloneHtmlFileRequest(message);
      if (standaloneHtmlRequest) {
        try {
          addWorkStep("builder", "Preparing your standalone HTML file", "active");
          data = await createStaticWebProjectInChat(message, (label, state) => addWorkStep("builder:" + label, label, state), "files");
          addWorkStep("builder", "HTML source generated and structurally validated", "completed");
          builderHandled = true;
        } catch (htmlError) {
          addWorkStep("builder", "HTML file creation could not complete", "failed");
          throw htmlError;
        }
      } else if (!attachmentForSend && !useNova && (isExplicitStaticWebBuildRequest(message) || isInteractiveWebProjectRequest(message))) {
        try {
          addWorkStep("builder", "Preparing your website project", "active");
          const previewOnly = /\b(?:preview only|only (?:a )?(?:live )?preview|no (?:files|downloads))\b/i.test(message);
          const outputMode = isInteractiveWebProjectRequest(message) && !previewOnly ? "both" : classifyCreationOutputMode(message);
          data = await createStaticWebProjectInChat(message, (label, state) => addWorkStep("builder:" + label, label, state), outputMode);
          addWorkStep("builder", "Website files ready for download", "completed");
          builderHandled = true;
        } catch (builderError) {
          addWorkStep("builder", "Website Builder could not complete this request", "failed");
          throw builderError;
        }
      } else if (!attachmentForSend && isStandaloneLocalArtifactRequest(message) &&
          !isExplicitStaticWebBuildRequest(message) && !isExplicitNodeBuildRequest(message)) {
        try {
          addWorkStep("builder", "Preparing your downloadable files", "active");
          data = await createLocalArtifactInChat(message, (label, state) => addWorkStep("builder:" + label, label, state), classifyCreationOutputMode(message));
          addWorkStep("builder", "Files ready for download", "completed");
          builderHandled = true;
        } catch (builderError) {
          addWorkStep("builder", "Local File Creator could not complete this request", "failed");
          throw builderError;
        }
      } else if (!attachmentForSend && isExplicitNodeBuildRequest(message)) {
        try {
          addWorkStep("builder", "Preparing your Node.js software project", "active");
          data = await createNodeProjectInChat(message, (label, state) => addWorkStep("builder:" + label, label, state));
          addWorkStep("builder", "Project files ready for your review", "completed");
          builderHandled = true;
        } catch (builderError) {
          addWorkStep("builder", "Software Builder could not complete this request", "failed");
          throw builderError;
        }
      } else if (useNova) {
        workHeading.textContent = "NOVA IS WORKING";
        if (attachmentForSend) throw new Error("Nova's first integrated coding lane currently accepts repository and task text; remove the attachment and describe the code change.");
        try {
          const workspaceTask = isNovaWorkspaceTask(message);
          addWorkStep("nova", workspaceTask
            ? "Nova coding agent · inspect, plan, edit and verify"
            : "Nova conversation · answer without project execution", "active");
          data = await askNova(message, (label, state) => addWorkStep("nova:" + label, label, state), {
            mode: workspaceTask ? "coding" : "chat",
            history: history.slice(0, -1),
            onToken: partial => {
              if (!typing.isConnected || !typingContent) return;
              if (firstTokenMs === null) firstTokenMs = Math.round(performance.now() - requestStartedAt);
              renderAnswer(typingContent, partial);
              setActivityPhase("Generating response · live stream");
              chat.scrollTop = chat.scrollHeight;
            }
          });
          // Nova's coding endpoint can return HTTP 200 with ok:false when the
          // model cannot verify/complete a task. Convert that application-level
          // failure into the shared error path so the diagnostic action is shown.
          const novaResultState = String(data?.status || data?.state || "").toLowerCase();
          if (data && (data.ok === false || data.success === false ||
              novaResultState === "failed" || novaResultState === "error")) {
            const novaFailure = new Error(String(
              data.error || data.message || data.reply || data.summary ||
              "Nova could not verify or complete this coding task."
            ).slice(0, 1200));
            novaFailure.code = String(data.errorCode || data.code || "NOVA_TASK_UNVERIFIED");
            novaFailure.diagnosticId = data.diagnosticId || data.diagnosticReport?.diagnosticId || null;
            novaFailure.diagnosticReport = data.diagnosticReport || data.diagnostics || data.trace || null;
            novaFailure.responseStatus = Number(data.responseStatus || 200);
            throw novaFailure;
          }
          builderHandled = true;
        } catch (novaError) {
          addWorkStep("nova", "Nova coding task could not complete", "failed");
          throw novaError;
        }
      }
      const plannedChatAction=builderHandled || useNova ? null : await requestChatAgentPlan(message);
      addWorkStep("routing", "Routing your task to the right ASTRA capabilities", "completed");
      if (builderHandled) { /* project proposal is already in data */ }
      else if(plannedChatAction?.handled) {
        data={...plannedChatAction,activity:[]};
        if (plannedChatAction.actionProposal) {
          addWorkStep("plan", "Preparing an approved action plan", "completed");
        }
      } else {
        addWorkStep("context", "Checking conversation context and available tools", "active");
        data=await askAstra(message,attachmentForSend,partial=>{
        if (!typing.isConnected || !typingContent) return;
        if (firstTokenMs === null) firstTokenMs = Math.round(performance.now() - requestStartedAt);
        renderAnswer(typingContent, partial);
        setActivityPhase("Generating response · live stream");
        chat.scrollTop = chat.scrollHeight;
      },showActivity,activeRequestController.signal,updateWorkProgress);
      }
      const totalResponseMs = Math.round(performance.now() - requestStartedAt);
      if (Array.isArray(data.activity)) showActivity(data.activity);
      else setActivityPhase("Response received");
      let reply = typeof data.reply === "string" ? data.reply : "";
      if (data.complete === false) {
        const reason = typeof data.streamError === "string" && data.streamError.trim()
          ? data.streamError.trim()
          : typeof data.failureReason === "string" && data.failureReason.trim()
            ? data.failureReason.trim()
            : data.responseLimitReached
              ? "ASTRA reached its 80,000-character response ceiling."
              : "ASTRA could not finish all continuation rounds.";
        reply += "\n\n⚠️ RESPONSE INCOMPLETE — " + reason + " The text above is preserved; ask ASTRA to continue from the last point.";
      }
      let completedQueueAsset = null;
      let queueEnvelope = data.queueJob || null;
      if (data.queueRequest) {
        if (data.queueRequest.operation !== "create") {
          throw new Error("ASTRA returned an unsupported queue request.");
        }
        if (status) status.textContent = "SUBMITTING IMAGE REQUEST TO ASTRA";
        const queueModule = await import("./astra-queue-client.mjs");
        const queueClient = queueModule.createQueueClient({
          apiUrl: API_URL,
          getAccessToken: async () => {
            const session = window.ASTRASupabase
              ? await window.ASTRASupabase.auth.getSession()
              : null;
            return session?.data?.session?.access_token || null;
          }
        });
        queueEnvelope = await queueClient.request(data.queueRequest);
      }
      if (queueEnvelope) {
        const jobId = queueEnvelope.job_id || queueEnvelope.jobId || queueEnvelope.job?.id;
        if (typeof jobId !== "string") throw new Error("ASTRA returned a queue job without a valid job ID.");
        if (status) status.textContent = "IMAGE REQUEST QUEUED · SAVING JOB";
        persistedQueueReply = reply || "Your image request is queued. ASTRA will add the result here.";
        const storedQueueReply = persistedQueueReply + "\n[[ASTRA_IMAGE_JOB:" + jobId.toLowerCase() + "]]";
        const queueAssistantSequence = history.length;
        history.push({ role: "assistant", content: storedQueueReply });
        if (cloudReady && cloudConversation) {
          await window.ASTRACloud.appendMessages(cloudConversation, [
            { role: "assistant", content: storedQueueReply, sequence_no: queueAssistantSequence }
          ]);
          queueAssistantPersisted = true;
        } else if (window.ASTRAMemory) {
          queueAssistantPersisted = window.ASTRAMemory.saveCurrentMessages(history) === true;
          if (!queueAssistantPersisted) throw new Error("ASTRA could not save the queued image job on this device.");
        } else {
          throw new Error("ASTRA has no available conversation storage for this image job.");
        }
        if (status) status.textContent = "IMAGE REQUEST QUEUED · WAITING FOR GPU";
        const queueClient = await createAuthenticatedQueueClient();
        const completion = await queueClient.waitForCompletion(jobId, {
          pollIntervalMs: 2500,
          timeoutMs: 10 * 60 * 1000,
          onUpdate: queueStatus => {
            if (status) status.textContent = "IMAGE GENERATION · " + queueStatus.toUpperCase();
          }
        });
        completedQueueAsset = completion.asset;
        if (!reply) reply = "Your image is ready.";
      } else if (!reply) {
        reply = "ASTRA received a generation request, but no job was created.";
      }
      if (status) {
        const visibleStatus = [];
        const diagnosticDetails = [];
        if (data.documentContextAvailable) {
          const state = data.documentPersistenceStatus === "SAVED" ? "SAVED" :
            data.documentPersistenceStatus === "RESTORED" ? "RESTORED" : "AVAILABLE";
          visibleStatus.push("DOCUMENT " + state);
          diagnosticDetails.push("DOCUMENT " + state + " · " + String(data.documentName || "ATTACHED FILE").slice(0, 120));
        } else if (data.documentPersistenceStatus === "NOT_FOUND") {
          visibleStatus.push("DOCUMENT MISSING");
          diagnosticDetails.push("DOCUMENT NOT FOUND · REATTACH FILE");
        } else if (data.documentPersistenceStatus === "NO_CONVERSATION_ID") {
          visibleStatus.push("DOCUMENT UNLINKED");
          diagnosticDetails.push("DOCUMENT NOT LINKED TO CLOUD CHAT");
        }
        if (data.availability?.state === "offline") {
          visibleStatus.push("GENERATION OFFLINE");
          diagnosticDetails.push("IMAGE GENERATION OFFLINE");
        }
        if (data.skillDiagnostics) {
          const diagnostics = data.skillDiagnostics;
          if (diagnostics.status === "loaded") {
            visibleStatus.push("SKILLS READY · " + diagnostics.enabledSkillCount);
            diagnosticDetails.push("SKILLS LOADED · " + diagnostics.enabledSkillCount + " · " + diagnostics.skillNames.join(", "));
          } else if (diagnostics.status === "none_enabled") {
            visibleStatus.push("NO ENABLED SKILLS");
            diagnosticDetails.push("NO ENABLED SKILLS");
          } else {
            visibleStatus.push("SKILLS UNAVAILABLE");
            diagnosticDetails.push("SKILL LOAD ERROR · " + diagnostics.status +
              (diagnostics.httpStatus ? " · HTTP " + diagnostics.httpStatus : ""));
          }
        }
        status.textContent = visibleStatus.length ? visibleStatus.join(" · ") : "ONLINE";
        status.title = diagnosticDetails.length ? diagnosticDetails.join("\\n") : "ASTRA service status";
        status.setAttribute("aria-label", status.title);
      }

      const completedTimeline = activityPanel;
      completedTimeline.classList.remove("astra-live-work-panel");
      completedTimeline.classList.add("astra-task-timeline", "astra-task-timeline-complete");
      const researchSources = (Array.isArray(data.activity) ? data.activity : []).filter(item => item?.tool === "web_search" && item.status === "completed" && Array.isArray(item.sources)).flatMap(item => item.sources).slice(0, 6);
      typing.remove();
      const answerBubble=addMessage(reply,"bot",null,null,data.generatedImage||null,data.availability||null,true,researchSources);
      answerBubble.appendChild(completedTimeline);
      if(data.actionProposal) {
        const actionProposalId=projectArchiveId(cloudConversation?.id || currentConversationKey(),history.length);
        data.actionProposal.message=String(message||"").slice(0,8000);
        saveAstraActionProposal(actionProposalId,data.actionProposal);
        renderChatActionProposal(answerBubble,data.actionProposal,actionProposalId);
      }
      if (data.projectArtifact && Array.isArray(data.projectArtifact.files)) {
        const archiveId = projectArchiveId(cloudConversation?.id || currentConversationKey(), history.length);
        const saved = saveAstraProjectArchive(archiveId, {
          projectArtifact: data.projectArtifact,
          projectPlan: data.projectPlan || null,
          projectRequest: data.projectRequest || "",
          buildProposal: data.buildProposal ? {
            target: data.buildProposal.target,
            requiresExplicitApproval: data.buildProposal.requiresExplicitApproval,
            approvalToken: data.buildProposal.approvalToken || null,
            expiresAt: Date.now() + Math.max(0, Number(data.buildProposal.expiresInSeconds || 0)) * 1000
          } : null,
          executionProposal: data.executionProposal ? {
            target: data.executionProposal.target,
            requiresExplicitApproval: data.executionProposal.requiresExplicitApproval
          } : null,
          savedBuild: null,
          savedExecution: null
        });
        if (!saved && status) status.textContent = "PROJECT READY · LOCAL ARCHIVE FULL · DOWNLOAD NOW";
        renderProjectArtifactPanel(answerBubble, data, archiveId);
      }
      const logId = (crypto.randomUUID ? crypto.randomUUID() : "log-" + Date.now() + "-" + Math.random().toString(16).slice(2));
      answerBubble.dataset.astraLogId = logId;
      saveAstraLog({
        id: logId,
        createdAt: new Date().toISOString(),
        conversationId: currentConversationKey(),
        prompt: String(message || "").slice(0, 2000),
        items: safeLogItems(Array.isArray(data.activity) && data.activity.length ? data.activity : currentActivityItems),
        firstTokenMs,
        totalResponseMs
      });
      if (window.ASTRAVoice) window.ASTRAVoice.speak(reply);
      refreshNovaStarsStatus();
      if (completedQueueAsset) {
        addMessage("Your image is ready.", "bot", null, null, {
          url: completedQueueAsset.url,
          mimeType: completedQueueAsset.mimeType
        });
      }

      const assistantSequence = history.length;
      if (!queueAssistantPersisted) history.push({ role: "assistant", content: reply });

      if (!cloudReady && history.length > 500) {
        history.splice(0, history.length - 500);
      }
      if (window.ASTRACloud && cloudReady && cloudConversation) {
        try {
          if (!queueAssistantPersisted) {
            await window.ASTRACloud.appendMessages(cloudConversation, [
              { role: "assistant", content: reply, sequence_no: assistantSequence }
            ]);
          }
          await refreshCloudArchive();
        } catch (saveError) {
          if (status) status.textContent = "CLOUD SAVE ISSUE · " + (saveError.message || "RETRY LATER");        }
      }
      if (window.ASTRAMemory) {
        if (!cloudReady) {
          window.ASTRAMemory.saveCurrentMessages(history);
          renderArchive();
        }
        const learned = Array.isArray(data.memoryUpdates) ? data.memoryUpdates : [];
        if (learned.length && signedIn && cloudReady && window.ASTRACloud) {
          try {
            await window.ASTRACloud.addMemories(learned);
            await renderMemories();
            if (memoryNotice) memoryNotice.textContent = "ASTRA saved useful details to your account memory.";
          } catch (memoryError) {
            if (memoryNotice) memoryNotice.textContent = "ASTRA replied, but account memory could not be saved. " + (memoryError.message || "");
          }
        } else if (learned.length && !signedIn && window.ASTRAMemory) {
          window.ASTRAMemory.addMemories(learned);
          renderMemories();
          if (memoryNotice) memoryNotice.textContent = "ASTRA updated its memory on this device.";
        }
      }
    } catch (error) {
      if (error?.code === "NOVA_DAILY_CREDITS_EXHAUSTED" || /Nova Stars allowance is exhausted/i.test(String(error?.message || ""))) {
        if (error?.creditStatus) renderNovaStarsStatus(error.creditStatus);
        else await refreshNovaStarsStatus();
      }
      if (error?.code === "NOVA_WORKERS_AI_DAILY_CAPACITY" ||
          /Cloudflare Workers AI has reached its shared free daily capacity/i.test(String(error?.message || ""))) {
        activateNovaCapacityLock(error?.capacity || {});
      }
      if (error?.name === "AbortError") {
        typing.remove();
        activityPanel.classList.remove("astra-live-work-panel");
        activityPanel.classList.add("astra-task-timeline", "astra-task-timeline-failed");
        workHeading.textContent = "NOVA TASK STOPPED";
        addWorkStep("stopped", "Request cancelled", "failed");
        if (status) status.textContent = "RESPONSE STOPPED";
        return;
      }
      const errorLogId = (crypto.randomUUID ? crypto.randomUUID() : "log-" + Date.now());
      saveAstraLog({ id: errorLogId, createdAt: new Date().toISOString(), conversationId: currentConversationKey(), prompt: String(message || "").slice(0, 2000), items: safeLogItems(currentActivityItems), error: String(error?.message || "Request failed").slice(0, 500) });
      if (window.ASTRAMemory && !cloudReady) window.ASTRAMemory.saveCurrentMessages(history);
      if (status) status.textContent = "CONNECTION ISSUE · " + String(error?.message || "TRY AGAIN").slice(0, 110);
      const failedTimeline = activityPanel;
      failedTimeline.classList.remove("astra-live-work-panel");
      failedTimeline.classList.add("astra-task-timeline", "astra-task-timeline-failed");
      typing.remove();
      const visibleError = queueAssistantPersisted
        ? (persistedQueueReply || "Your image request was saved.") + " You can reopen this conversation and ASTRA will resume tracking it."
        : (error.message || "Connection interrupted. Please try again.");
      const errorBubble = addMessage(visibleError, "bot");
      errorBubble.appendChild(failedTimeline);
      errorBubble.dataset.astraLogId = errorLogId;
      // Offer an evidence-led diagnostic run for the exact failed request.
      // Keep the captured context on this error bubble so it survives chat scrolling.
      errorBubble.dataset.astraDiagnostic = JSON.stringify({
        prompt: String(message || "").slice(0, 4000),
        error: String(error?.message || "Request failed").slice(0, 1200),
        code: String(error?.code || error?.cause?.code || "").slice(0, 120),
        status: Number(error?.responseStatus || error?.status || error?.statusCode || 0) || null,
        diagnosticId: String(error?.diagnosticId || "").slice(0, 120),
        report: error?.diagnosticReport || null,
        timeline: [...workRows.entries()].map(([id, entry]) => ({
          stage: id, label: entry.name?.textContent || "",
          state: entry.row?.dataset?.state || "unknown"
        })).slice(0, 30),
        timestamp: new Date().toISOString()
      });
      const diagnosticButton = document.createElement("button");
      diagnosticButton.type = "button";
      diagnosticButton.className = "astra-diagnostic-trigger";
      diagnosticButton.dataset.astraAction = "diagnose";
      diagnosticButton.textContent = "Diagnose & fix this error";
      diagnosticButton.setAttribute("aria-label", "Run Nova diagnostics and attempt a verified fix for this error");
      errorBubble.appendChild(diagnosticButton);
      if (window.ASTRAVoice && window.ASTRAVoice.isConversationActive?.()) {
        window.ASTRAVoice.speak(visibleError);
      }
    } finally {
      busy = false;
      activeRequestController = null;
      input.disabled = false;

      if (sendButton) {
        sendButton.disabled = false;
        sendButton.textContent = "↑";
        sendButton.setAttribute("aria-label", "Send message");
        sendButton.title = "Send message";
      }
      renderNovaCapacityLock();
      input.placeholder = "Message Nova...";
      resizeComposer();
      if (queuedVoiceTranscript) {
        const nextTranscript = queuedVoiceTranscript;
        queuedVoiceTranscript = "";
        input.value = nextTranscript;
        send(nextTranscript);
      } else {
        input.focus();
      }
    }
  }


  chat.addEventListener("click", async event => {
    const menuToggle = event.target.closest("[data-astra-menu-toggle]");
    if (menuToggle) return;
    const action = event.target.closest("[data-astra-action]");
    if (!action) return;
    event.stopPropagation();
    const operation = action.dataset.astraAction;
    if (operation === "diagnose") {
      if (busy) return;
      const bubble = action.closest(".astra-message");
      let captured = {};
      try { captured = JSON.parse(bubble?.dataset?.astraDiagnostic || "{}"); } catch {}
      // Nova's hosted coding lane currently enforces an 8,000-character task
      // ceiling. Bound the evidence packet so the diagnostic action itself cannot
      // fail before reaching Nova.
      const evidence = {
        prompt: String(captured.prompt || "").slice(0, 1400),
        error: String(captured.error || "").slice(0, 700),
        code: String(captured.code || "").slice(0, 100),
        status: captured.status || null,
        diagnosticId: String(captured.diagnosticId || "").slice(0, 100),
        report: captured.report ? JSON.stringify(captured.report).slice(0, 1400) : null,
        timeline: Array.isArray(captured.timeline) ? captured.timeline.slice(0, 12) : [],
        timestamp: captured.timestamp || null
      };
      const diagnosticPrompt = [
        "NOVA DEEP DIAGNOSTIC AND VERIFIED REPAIR REQUEST",
        "Investigate this real failed request using repository files and available runtime/provider evidence. Trace the complete model, project and API pipeline.",
        "Explicitly inspect input/output token budgets, context-window limits, finish reasons, truncation, model/provider identity, inference queue/capacity, planner parsing, retries, fallback paths, API/Worker routing, environment configuration and tests.",
        "Do not guess. If repository access and write/test tools are available, prove the exact root cause, implement the smallest safe fix, add a regression test and run relevant tests/build. Report exact evidence and results. Never claim a fix unless verified. State missing evidence precisely. Do not deploy production or merge a PR.",
        "FAILED REQUEST EVIDENCE:",
        JSON.stringify(evidence)
      ].join("\n\n");
      action.disabled = true;
      action.textContent = "Starting Nova diagnostics…";
      send(diagnosticPrompt);
      return;
    }
    const actionMenu = action.closest(".astra-message-action-menu");
    if (actionMenu) { actionMenu.hidden = true; const controls = actionMenu.parentElement; controls.classList.remove("is-open"); controls.querySelector("[data-astra-menu-toggle]")?.setAttribute("aria-expanded", "false"); }
    if (operation === "logs") { openAstraLogs(action.closest(".astra-message")?.dataset.astraLogId || null); return; }
    const bubble = action.closest(".astra-message");
    const responseContent = bubble?.querySelector(".astra-message-content");
    const responseClone = responseContent?.cloneNode(true);
    responseClone?.querySelectorAll("button,.astra-reset-countdown").forEach(node => node.remove());
    const responseText = responseClone?.innerText || "";
    if (operation === "copy") {
      try {
        await navigator.clipboard.writeText(responseText);
        if (status) status.textContent = "ASTRA RESPONSE COPIED";
      } catch {
        if (status) status.textContent = "COPY UNAVAILABLE IN THIS BROWSER";
      }
    } else if (operation === "helpful" || operation === "not-helpful") {
      const group = action.parentElement;
      group.querySelectorAll("[data-astra-action='helpful'],[data-astra-action='not-helpful']").forEach(button => {
        button.classList.toggle("is-selected", button === action);
        button.setAttribute("aria-pressed", button === action ? "true" : "false");
      });
      if (status) status.textContent = operation === "helpful" ? "FEEDBACK NOTED · THANK YOU" : "FEEDBACK NOTED · WE'LL IMPROVE";
    } else if (operation === "regenerate") {
      if (busy) return;
      const latestUser = [...history].map((item, index) => ({ item, index })).reverse()
        .find(entry => entry.item.role === "user");
      if (!latestUser) return;
      const prompt = String(latestUser.item.content || "").replace(/\n?\\[(?:Image|File) attached: [^\\]]+\\]$/, "").trim();
      if (!prompt) {
        if (status) status.textContent = "REATTACH THE ORIGINAL FILE TO REGENERATE THIS ANSWER";
        return;
      }
      input.value = prompt;
      await send(prompt);
    }
  });

  // Message-level actions are available only on the user's own messages.
  chat.addEventListener("click", async event => {
    const action = event.target.closest("[data-message-action]");
    if (!action || busy) return;
    event.stopPropagation();
    const index = Number(action.dataset.messageIndex);
    const message = history[index];
    if (!Number.isInteger(index) || !message || message.role !== "user") return;
    const operation = action.dataset.messageAction;
    const content = message.content;

    if (operation === "share") {
      try {
        if (navigator.share) await navigator.share({ title: "My message to ASTRA", text: content });
        else {
          await navigator.clipboard.writeText(content);
          if (status) status.textContent = "MESSAGE COPIED · READY TO SHARE";
        }
      } catch (error) {
        if (error.name !== "AbortError" && status) status.textContent = "SHARE UNAVAILABLE · " + (error.message || "TRY COPYING");
      }
      return;
    }

    if (operation === "edit") {
      const updated = window.prompt("Edit your message. ASTRA will answer again from this point:", content);
      if (updated === null) return;
      const clean = updated.trim();
      if (!clean) { if (status) status.textContent = "MESSAGE CANNOT BE EMPTY"; return; }
      if (clean === content) return;
      try {
        if (cloudReady && cloudConversation) {
          await window.ASTRACloud.deleteMessagesFromSequence(cloudConversation.id, index);
        }
        history = history.slice(0, index);
        if (window.ASTRAMemory && !cloudReady) window.ASTRAMemory.saveCurrentMessages(history);
        chat.querySelectorAll(".astra-message").forEach(node => node.remove());
        history.forEach((item, i) => renderStoredMessage(item, i));
        if (welcome) welcome.hidden = true;
        await send(clean);
      } catch (error) {
        if (status) status.textContent = "EDIT FAILED · " + (error.message || "PLEASE RETRY");
      }
      return;
    }

    if (operation === "delete") {
      if (!window.confirm("Delete this message and everything after it in this conversation? This keeps the chat in context order.")) return;
      try {
        if (cloudReady && cloudConversation) {
          await window.ASTRACloud.deleteMessagesFromSequence(cloudConversation.id, index);
        }
        history = history.slice(0, index);
        if (window.ASTRAMemory && !cloudReady) window.ASTRAMemory.saveCurrentMessages(history);
        chat.querySelectorAll(".astra-message").forEach(node => node.remove());
        history.forEach((item, i) => renderStoredMessage(item, i));
        if (welcome) welcome.hidden = history.length > 0;
        if (status) status.textContent = "MESSAGE AND FOLLOWING REPLIES DELETED";
      } catch (error) {
        if (status) status.textContent = "DELETE FAILED · " + (error.message || "PLEASE RETRY");
      }
    }
  });

  // ChatGPT-style composer: grow with the message and send on Enter.
  function resizeComposer() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 168) + "px";
    input.style.overflowY = input.scrollHeight > 168 ? "auto" : "hidden";
    if (charCount) {
      const count = input.value.length;
      charCount.textContent = count.toLocaleString() + " / 80,000 CHARACTERS";
      charCount.setAttribute("aria-label", count.toLocaleString() + " of 80,000 characters");
    }
  }

  input.addEventListener("input", resizeComposer);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!busy && input.value.trim()) form.requestSubmit();
    }
  });

  try {
    const handoffKey = "astralore.workspace.code-handoff.v1";
    const handoff = JSON.parse(localStorage.getItem(handoffKey) || "null");
    if (handoff && typeof handoff.source === "string" && handoff.source.length <= 50000) {
      localStorage.removeItem(handoffKey);
      const language = String(handoff.language || "code").slice(0, 30);
      input.value = typeof handoff.prompt === "string" ? handoff.prompt : "Please review this " + language + " code and explain errors and fixes.\n\n```" + language + "\n" + handoff.source + "\n```";
      resizeComposer();
      if (window.history?.replaceState) window.history.replaceState({}, "", window.location.pathname + window.location.search);
      if (handoff.autoSend && signedIn) { const analysisPrompt = input.value; input.value = ""; send(analysisPrompt); }
      else {
        input.focus();
        if (handoff.autoSend && !signedIn && status) status.textContent = "SIGN IN TO ASTRA, THEN PRESS SEND TO ANALYZE YOUR CODE";
      }
    }
  } catch (error) { console.warn("ASTRA Workspace code handoff unavailable:", error); }

  document.addEventListener("astra:interrupt", () => {
    if (busy && activeRequestController) activeRequestController.abort();
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy) {
      activeRequestController?.abort();
      return;
    }
    send(input.value);
  });

  if (suggestions) {
    suggestions.addEventListener("click", event => {
      const button = event.target.closest("button[data-prompt]");

      if (button) {
        if (button.dataset.agentMode) setAgentMode(button.dataset.agentMode);
        send(button.dataset.prompt);
      }
    });
  }

  if (newChat) {
    newChat.addEventListener("click", async () => {
      if (busy) return;

      newChat.disabled = true;
      try {
        let nextCloudConversation = null;
        if (window.ASTRACloud && cloudReady) {
          nextCloudConversation = await window.ASTRACloud.createConversation("New conversation");
        }

        history = [];
        currentDocument = null;
        cloudConversation = nextCloudConversation;
        if (window.ASTRAMemory && !cloudReady) window.ASTRAMemory.createConversation();
        chat.querySelectorAll(".astra-message").forEach(message => message.remove());
        if (welcome) welcome.hidden = false;
        input.value = "";
        clearAttachment();
        renderArchive();
        input.focus();
      } catch (error) {
        if (status) status.textContent = "NEW CHAT ISSUE · " + (error.message || "PLEASE TRY AGAIN");
      } finally {
        newChat.disabled = false;
      }
    });
  }

  // Searchable conversation archive (stored locally on this device).
  const archiveSearch = document.getElementById("astraArchiveSearch");
  const archiveList = document.getElementById("astraArchiveList");

  function renderArchive() {
    if (!archiveList) return;
    if (cloudReady) {
      refreshCloudArchive().catch(error => {
        if (status) status.textContent = "CLOUD ARCHIVE ISSUE · " + (error.message || "RETRY LATER");
      });
      return;
    }
    if (!window.ASTRAMemory) return;
    const query = archiveSearch ? archiveSearch.value : "";
    const conversations = window.ASTRAMemory.searchConversations(query);
    archiveList.replaceChildren();
    if (!conversations.length) {
      const empty = document.createElement("p");
      empty.className = "archive-empty";
      empty.textContent = query ? "No matching conversations." : "Your conversations will appear here.";
      archiveList.appendChild(empty);
      return;
    }
    conversations.forEach(item => {
      if (item.id === window.ASTRAMemory.getCurrentConversationId() && !item.messages.length) return;
      archiveList.appendChild(createArchiveRow(item, false));
    });
  }

  if (archiveSearch) archiveSearch.addEventListener("input", renderArchive);
  if (archiveList) archiveList.addEventListener("click", event => {
    const button = event.target.closest("[data-conversation-id]");
    if (!button || busy || !window.ASTRAMemory) return;
    const restored = window.ASTRAMemory.openConversation(button.dataset.conversationId);
    if (!restored) return;
    history = restored;
    chat.querySelectorAll(".astra-message").forEach(message => message.remove());
    history.slice(-100).forEach((item, offset) => {
      const index = history.length - Math.min(history.length, 100) + offset;
      renderStoredMessage(item, index);
    });
    if (welcome) welcome.hidden = history.length > 0;
    renderArchive();
    input.focus();
  });

  renderArchive();

  if (archiveList) archiveList.addEventListener("click", async event => {
    const button = event.target.closest("[data-cloud-conversation-id]");
    if (!button || busy || !window.ASTRACloud) return;
    try {
      cloudConversation = (await window.ASTRACloud.listConversations())
        .find(item => item.id === button.dataset.cloudConversationId) || null;
      if (!cloudConversation) return;
      currentDocument = null;
      history = await window.ASTRACloud.loadMessages(cloudConversation.id);
      chat.querySelectorAll(".astra-message").forEach(message => message.remove());
      history.slice(-100).forEach((item, offset) => {
        const index = history.length - Math.min(history.length, 100) + offset;
        renderStoredMessage(item, index);
      });
      if (welcome) welcome.hidden = history.length > 0;
      await refreshCloudArchive();
    } catch (error) {
      if (status) status.textContent = error.message || "CLOUD ARCHIVE ERROR";
    }
    input.focus();
  });

  const allConversationsDialog = document.getElementById("astraAllConversationsDialog");
  const allConversationsOpen = document.getElementById("astraAllConversationsOpen");
  const allConversationsClose = document.getElementById("astraAllConversationsClose");
  const allConversationsSearch = document.getElementById("astraAllConversationsSearch");
  const allConversationsList = document.getElementById("astraAllConversationsList");
  let allConversationSearchRun = 0;

  async function refreshAllConversations() {
    if (!allConversationsList) return;
    const run = ++allConversationSearchRun;
    const query = allConversationsSearch ? allConversationsSearch.value.trim() : "";
    allConversationsList.replaceChildren();
    try {
      let items = [];
      if (cloudReady && window.ASTRACloud) {
        const conversations = await window.ASTRACloud.listConversations();
        if (query) {
          const matches = await window.ASTRACloud.searchMessages(query);
          const ids = new Set(matches.map(item => item.conversation_id));
          items = conversations.filter(item => ids.has(item.id) || item.title.toLowerCase().includes(query.toLowerCase()));
        } else {
          items = conversations;
        }
      } else if (window.ASTRAMemory) {
        items = window.ASTRAMemory.searchConversations(query);
      }
      if (run !== allConversationSearchRun) return;
      if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "archive-empty";
        empty.textContent = query ? "No conversations match your search." : "No saved conversations yet.";
        allConversationsList.appendChild(empty);
        return;
      }
      items.forEach(item => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "all-conversation-item" + ((cloudReady ? item.id === cloudConversation?.id : item.id === window.ASTRAMemory?.getCurrentConversationId()) ? " active" : "");
        if (cloudReady) button.dataset.cloudConversationId = item.id;
        else button.dataset.conversationId = item.id;
        const details = document.createElement("span");
        details.className = "all-conversation-details";
        const title = document.createElement("strong");
        title.textContent = item.title || "Conversation";
        const preview = document.createElement("small");
        preview.textContent = cloudReady ? "Saved to your ASTRA account" : ((item.messages || []).find(message => message.role === "user")?.content || "Saved on this device").replace(/\s+/g, " ").slice(0, 110);
        details.append(title, preview);
        const date = document.createElement("time");
        date.textContent = new Date(cloudReady ? item.updated_at : item.updatedAt).toLocaleDateString();
        button.append(details, date);
        allConversationsList.appendChild(button);
      });
    } catch (error) {
      if (run !== allConversationSearchRun) return;
      const message = document.createElement("p");
      message.className = "archive-empty";
      message.textContent = "Couldn't load conversations: " + (error.message || "Please try again.");
      allConversationsList.appendChild(message);
    }
  }

  if (allConversationsOpen && allConversationsDialog) {
    allConversationsOpen.addEventListener("click", () => {
      allConversationsDialog.showModal();
      refreshAllConversations();
      if (document.body.classList.contains("astra-menu-open")) {
        document.body.classList.remove("astra-menu-open");
        const toggle = document.getElementById("astraMenuToggle");
        if (toggle) toggle.setAttribute("aria-expanded", "false");
      }
    });
  }
  if (allConversationsClose) allConversationsClose.addEventListener("click", () => allConversationsDialog?.close());
  if (allConversationsSearch) allConversationsSearch.addEventListener("input", refreshAllConversations);
  if (allConversationsDialog) allConversationsDialog.addEventListener("click", event => {
    if (event.target === allConversationsDialog) allConversationsDialog.close();
  });
  if (allConversationsList) allConversationsList.addEventListener("click", async event => {
    const button = event.target.closest("[data-cloud-conversation-id], [data-conversation-id]");
    if (!button || busy) return;
    try {
      if (button.dataset.cloudConversationId && window.ASTRACloud) {
        cloudConversation = (await window.ASTRACloud.listConversations()).find(item => item.id === button.dataset.cloudConversationId) || null;
        if (!cloudConversation) throw new Error("Conversation not found.");
        history = await window.ASTRACloud.loadMessages(cloudConversation.id);
      } else if (button.dataset.conversationId && window.ASTRAMemory) {
        cloudConversation = null;
        history = window.ASTRAMemory.openConversation(button.dataset.conversationId) || [];
      } else return;
      currentDocument = null;
      chat.querySelectorAll(".astra-message").forEach(message => message.remove());
      history.slice(-100).forEach((item, offset) => {
        const index = history.length - Math.min(history.length, 100) + offset;
        renderStoredMessage(item, index);
      });
      if (welcome) welcome.hidden = history.length > 0;
      if (cloudReady) await refreshCloudArchive();
      else renderArchive();
      allConversationsDialog.close();
      input.focus();
    } catch (error) {
      if (status) status.textContent = "COULD NOT OPEN CHAT · " + (error.message || "PLEASE TRY AGAIN");
    }
  });

  window.addEventListener("astra-auth-ready", event => {
    signedIn = !!event.detail?.user;
    if (signedIn) {
      refreshNovaProviderCapacity();
      setAgentMode("nova");
      initializeNovaWorkspaceForUser(event.detail.user);
      initializeCloudArchive();
      if (pluginsDialog?.open) refreshPluginCatalog();
    }
  });
  window.addEventListener("astra-auth-changed", event => {
    signedIn = !!event.detail?.user;
    if (signedIn) {
      refreshNovaProviderCapacity();
      setAgentMode("nova");
      initializeNovaWorkspaceForUser(event.detail.user);
      initializeCloudArchive();
      if (pluginsDialog?.open) refreshPluginCatalog();
    } else {
      setAgentMode("nova");
      if (pluginsList) pluginsList.replaceChildren();
      if (pluginsStatus) pluginsStatus.textContent = "SIGN IN TO MANAGE YOUR PLUGINS";
      cloudReady = false;
      cloudOwnerId = null;
      cloudConversation = null;
      novaWorkspaceId = null;
      novaWorkspaceOwnerId = null;
      history = [];
      chat.querySelectorAll(".astra-message").forEach(message => message.remove());
      if (welcome) welcome.hidden = false;
      if (status) status.textContent = "SIGN IN REQUIRED";
    }
  });
  // Authentication bootstrap emits astra-auth-ready after restoring the saved session.

  // Conversation actions live inside each archive row's contextual menu.
  function messagesToText(messages) {
    return (messages || []).map(item => (item.role === "user" ? "YOU" : "ASTRA") + ":\n" + stripImageJobMarker(item.content)).join("\n\n");
  }

  if (archiveList) archiveList.addEventListener("click", async event => {
    const action = event.target.closest("[data-chat-action]");
    if (!action) return;
    event.stopPropagation();
    if (busy) return;
    const id = action.dataset.chatId;
    const isCloud = action.dataset.cloud === "true";
    const operation = action.dataset.chatAction;
    action.disabled = true;
    try {
      let item, messages;
      if (isCloud) {
        item = (await window.ASTRACloud.listConversations()).find(entry => entry.id === id);
        if (!item) throw new Error("Conversation not found.");
        if (operation === "share" || operation === "delete") messages = await window.ASTRACloud.loadMessages(id);
      } else {
        item = window.ASTRAMemory.getConversations().find(entry => entry.id === id);
        if (!item) throw new Error("Conversation not found.");
        messages = item.messages;
      }
      if (operation === "edit") {
        const nextTitle = window.prompt("Rename conversation:", item.title || "Conversation");
        if (nextTitle === null) return;
        const clean = nextTitle.trim().replace(/\s+/g, " ").slice(0, 90);
        if (!clean) { if (status) status.textContent = "NAME CANNOT BE EMPTY"; return; }
        if (isCloud) await window.ASTRACloud.renameConversation(id, clean);
        else {
          const localData = window.ASTRAMemory.getConversations().find(entry => entry.id === id);
          if (localData) {
            const key = "astralore.astra.memory.v1";
            const data = JSON.parse(localStorage.getItem(key) || "{}");
            const target = (data.conversations || []).find(entry => entry.id === id);
            if (target) { target.title = clean; localStorage.setItem(key, JSON.stringify(data)); }
          }
        }
        if (status) status.textContent = "CONVERSATION RENAMED";
      } else if (operation === "share") {
        const content = messagesToText(messages);
        if (!content) { if (status) status.textContent = "NOTHING TO SHARE YET"; return; }
        if (navigator.share) await navigator.share({ title: item.title || "ASTRA conversation", text: content });
        else {
          await navigator.clipboard.writeText(content);
          if (status) status.textContent = "CHAT COPIED · READY TO SHARE";
        }
      } else if (operation === "delete") {
        if (!window.confirm("Delete this conversation permanently? This cannot be undone.")) return;
        const nativeUploadIds = [...new Set((messages || [])
          .map(entry => parseArchivedAttachment(entry.content)?.nativeStorageId)
          .filter(Boolean))];
        if (isCloud) {
          await window.ASTRACloud.deleteConversation(id);
          if (cloudConversation?.id === id) {
            cloudConversation = await window.ASTRACloud.createConversation("New conversation");
            history = [];
            chat.querySelectorAll(".astra-message").forEach(message => message.remove());
            if (welcome) welcome.hidden = false;
          }
          await refreshCloudArchive();
        } else {
          window.ASTRAMemory.deleteConversation(id);
          if (window.ASTRAMemory.getCurrentConversationId() !== id && !window.ASTRAMemory.getConversations().some(entry => entry.id === window.ASTRAMemory.getCurrentConversationId())) {
            window.ASTRAMemory.createConversation();
          }
          if (id === action.closest(".archive-row")?.querySelector("[data-conversation-id]")?.dataset.conversationId) {
            history = window.ASTRAMemory.getCurrentMessages();
            chat.querySelectorAll(".astra-message").forEach(message => message.remove());
            history.forEach((entry, index) => renderStoredMessage(entry, index));
            if (welcome) welcome.hidden = history.length > 0;
          }
          renderArchive();
        }
        const cleanupResults = await Promise.all(nativeUploadIds.map(deleteNativeAttachment));
        const cleanupComplete = cleanupResults.every(Boolean);
        if (status) status.textContent = cleanupComplete
          ? "CONVERSATION AND ATTACHED ORIGINALS DELETED"
          : "CONVERSATION DELETED · SOME STORED ORIGINALS NEED CLEANUP";
      }
    } catch (error) {
      if (status) status.textContent = "CHAT ACTION FAILED · " + (error.message || "PLEASE RETRY");
    } finally {
      action.disabled = false;
    }
  });

  document.addEventListener("click", event => {
    if (!event.target.closest(".archive-row")) {
      archiveList?.querySelectorAll(".archive-menu").forEach(menu => { menu.hidden = true; });
      archiveList?.querySelectorAll(".archive-more").forEach(button => button.setAttribute("aria-expanded","false"));
    }
  });

  // Two clear appearance modes: Light and Dark (legacy "black" maps to Dark).
  const themeOptions = [...document.querySelectorAll("[data-theme-choice]")];
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  function applyTheme(theme) {
    const selected = theme === "light" ? "light" : "dark";
    document.body.dataset.theme = selected;
    themeOptions.forEach(option => {
      const active = option.dataset.themeChoice === selected;
      option.setAttribute("aria-pressed", active ? "true" : "false");
      option.classList.toggle("is-active", active);
    });
    if (themeColorMeta) themeColorMeta.setAttribute("content", selected === "light" ? "#f6f6f6" : "#171717");
    try { localStorage.setItem("astralore.astra.theme", selected); } catch {}
  }
  let initialTheme = "dark";
  try { initialTheme = localStorage.getItem("astralore.astra.theme") || "dark"; } catch {}
  applyTheme(initialTheme);
  themeOptions.forEach(option => option.addEventListener("click", () => applyTheme(option.dataset.themeChoice)));

  // Account-scoped memory for signed-in users; device-only memory for signed-out sessions.
  const memoryButton = document.getElementById("astraMemoryButton");
  const memoryDialog = document.getElementById("astraMemoryDialog");
  const memoryList = document.getElementById("astraMemoryList");
  const memoryNotice = document.getElementById("astraMemoryNotice");
  const clearMemoryButton = document.getElementById("astraClearMemories");

  async function renderMemories() {
    if (!memoryList) return;
    memoryList.replaceChildren();
    let memories = [];
    try {
      if (signedIn) {
        if (!cloudReady || !window.ASTRACloud) {
          throw new Error("Account memory is unavailable until cloud sync is connected.");
        }
        memories = await window.ASTRACloud.listMemories();
      } else if (window.ASTRAMemory) {
        memories = window.ASTRAMemory.getMemories();
      }
      if (clearMemoryButton) clearMemoryButton.disabled = memories.length === 0;
      if (!memories.length) {
        const empty = document.createElement("p");
        empty.className = "memory-empty";
        empty.textContent = signedIn
          ? "No account memories yet. ASTRA can save useful, non-sensitive details from your chats."
          : "No device memories yet. ASTRA can save useful, non-sensitive details while you chat.";
        memoryList.appendChild(empty);
        return;
      }
      memories.forEach(item => {
        const row = document.createElement("div");
        row.className = "astra-memory-item";
        const content = document.createElement("span");
        content.textContent = item.text;
        const edit = document.createElement("button");
        edit.type = "button";
        edit.textContent = "Edit";
        edit.setAttribute("aria-label", "Edit saved memory");
        edit.dataset.memoryEdit = item.id;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label", "Remove saved memory");
        remove.dataset.memoryRemove = item.id;
        row.append(content, edit, remove);
        memoryList.appendChild(row);
      });
    } catch (error) {
      const unavailable = document.createElement("p");
      unavailable.className = "memory-empty";
      unavailable.textContent = (error.message || "Memory is unavailable.") + (signedIn ? " Apply the ASTRA user-memory database migration and refresh." : "");
      memoryList.appendChild(unavailable);
      if (clearMemoryButton) clearMemoryButton.disabled = true;
    }
  }

  if (memoryButton && memoryDialog) {
    memoryButton.addEventListener("click", async () => {
      if (typeof memoryDialog.showModal === "function") memoryDialog.showModal();
      else memoryDialog.setAttribute("open", "");
      await renderMemories();
    });
  }

  if (memoryList) {
    memoryList.addEventListener("click", async event => {
      const editButton = event.target.closest("[data-memory-edit]");
      if (editButton) {
        const row = editButton.closest(".astra-memory-item");
        const currentText = row?.querySelector("span")?.textContent || "";
        const updatedText = window.prompt("Edit this saved memory:", currentText);
        if (updatedText === null) return;
        editButton.disabled = true;
        try {
          if (signedIn) {
            if (!cloudReady || !window.ASTRACloud) throw new Error("Account memory is unavailable.");
            await window.ASTRACloud.updateMemory(editButton.dataset.memoryEdit, updatedText);
          } else if (window.ASTRAMemory) {
            window.ASTRAMemory.updateMemory(editButton.dataset.memoryEdit, updatedText);
          }
          await renderMemories();
          if (memoryNotice) memoryNotice.textContent = signedIn
            ? "Account memory updated."
            : "Device memory updated.";
        } catch (error) {
          editButton.disabled = false;
          if (memoryNotice) memoryNotice.textContent = "Could not edit memory. " + (error.message || "");
        }
        return;
      }
      const button = event.target.closest("[data-memory-remove]");
      if (!button) return;
      button.disabled = true;
      try {
        if (signedIn) {
          if (!cloudReady || !window.ASTRACloud) throw new Error("Account memory is unavailable.");
          await window.ASTRACloud.removeMemory(button.dataset.memoryRemove);
        } else if (window.ASTRAMemory) {
          window.ASTRAMemory.removeMemory(button.dataset.memoryRemove);
        }
        await renderMemories();
        if (memoryNotice) memoryNotice.textContent = signedIn
          ? "Memory removed from your account."
          : "Memory removed from this device.";
      } catch (error) {
        button.disabled = false;
        if (memoryNotice) memoryNotice.textContent = "Could not remove memory. " + (error.message || "");
      }
    });
  }

  if (clearMemoryButton) {
    clearMemoryButton.addEventListener("click", async () => {
      if (clearMemoryButton.disabled) return;
      if (!window.confirm(signedIn
        ? "Delete all ASTRA memories saved to your signed-in account?"
        : "Delete all saved ASTRA memories from this device?")) return;
      clearMemoryButton.disabled = true;
      try {
        if (signedIn) {
          if (!cloudReady || !window.ASTRACloud) throw new Error("Account memory is unavailable.");
          await window.ASTRACloud.clearMemories();
        } else if (window.ASTRAMemory) {
          window.ASTRAMemory.clearMemories();
        }
        await renderMemories();
        if (memoryNotice) memoryNotice.textContent = signedIn
          ? "All ASTRA memories for this account were deleted."
          : "All saved memories were deleted from this device.";
      } catch (error) {
        if (memoryNotice) memoryNotice.textContent = "Could not delete memories. " + (error.message || "");
        await renderMemories();
      }
    });
  }

  // Per-account plugin controls are backed by the authenticated Worker API.
  const pluginsButton = document.getElementById("astraPluginsButton");
  const pluginsDialog = document.getElementById("astraPluginsDialog");
  const pluginsList = document.getElementById("astraPluginsList");
  const pluginsStatus = document.getElementById("astraPluginsStatus");
  const pluginsRefresh = document.getElementById("astraPluginsRefresh");

  async function pluginRequest(method = "GET", preference = null) {
    if (!API_URL) throw new Error("ASTRA's live connection is not configured.");
    const session = window.ASTRASupabase
      ? await window.ASTRASupabase.auth.getSession()
      : null;
    const token = session?.data?.session?.access_token;
    if (!token) throw new Error("Sign in to manage your plugins.");
    const endpoint = preference ? "/plugins" : "/agent/connectors";
    const response = await fetch(new URL(endpoint, API_URL).href, {
      method,
      headers: {
        "Accept": "application/json",
        "Authorization": "Bearer " + token,
        ...(preference ? { "Content-Type": "application/json" } : {})
      },
      ...(preference ? { body: JSON.stringify(preference) } : {})
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not update ASTRA plugins.");
    return payload.plugins || [];
  }

  function renderPluginCatalog(plugins) {
    if (!pluginsList) return;
    pluginsList.replaceChildren();
    if (!plugins.length) {
      const empty = document.createElement("p");
      empty.className = "memory-empty";
      empty.textContent = "No registered plugins are available yet.";
      pluginsList.appendChild(empty);
      return;
    }
    const query = (document.getElementById("astraPluginsSearch")?.value || "").trim().toLowerCase();
    const filtered = plugins.filter(plugin => [plugin.name, plugin.description, plugin.id, ...(plugin.permissions || [])]
      .some(value => String(value || "").toLowerCase().includes(query)));
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "memory-empty";
      empty.textContent = "No plugins match your search.";
      pluginsList.appendChild(empty);
      return;
    }
    filtered.forEach(plugin => {
      const card = document.createElement("section");
      card.className = "astra-plugin-card astra-marketplace-card";
      card.dataset.pluginId = plugin.id;
      card.dataset.searchText = [plugin.name, plugin.description, plugin.id].join(" ").toLowerCase();

      const icon = document.createElement("span");
      icon.className = "astra-marketplace-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = String(plugin.name || plugin.id || "A").trim().slice(0, 1).toUpperCase();

      const main = document.createElement("div");
      main.className = "astra-marketplace-main";
      const heading = document.createElement("div");
      heading.className = "astra-marketplace-title-row";
      const title = document.createElement("h3");
      title.textContent = plugin.name || plugin.id;
      const state = document.createElement("span");
      state.className = "astra-marketplace-state" + (plugin.enabled === true ? " is-enabled" : "");
      state.textContent = plugin.enabled === true ? "Enabled" : "Available";
      heading.append(title, state);
      const description = document.createElement("p");
      description.className = "astra-plugin-description";
      description.textContent = plugin.description || "Registered ASTRA capability.";
      main.append(heading, description);

      const controls = document.createElement("div");
      controls.className = "astra-marketplace-controls";
      const enabledLabel = document.createElement("label");
      enabledLabel.className = "astra-plugin-toggle";
      const enabled = document.createElement("input");
      enabled.type = "checkbox";
      enabled.checked = plugin.enabled === true;
      enabled.dataset.pluginEnabled = "true";
      const enabledText = document.createElement("span");
      enabledText.textContent = "Enable";
      enabledLabel.append(enabled, enabledText);
      controls.append(enabledLabel);

      const details = document.createElement("details");
      details.className = "astra-marketplace-permissions";
      const summary = document.createElement("summary");
      summary.textContent = "Permissions";
      const permissionList = document.createElement("div");
      permissionList.className = "astra-plugin-permissions";
      if (Array.isArray(plugin.permissions) && plugin.permissions.length) {
        plugin.permissions.forEach(permission => {
          const label = document.createElement("label");
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.checked = Array.isArray(plugin.grantedPermissions) && plugin.grantedPermissions.includes(permission);
          checkbox.dataset.pluginPermission = permission;
          const text = document.createElement("span");
          text.textContent = permission;
          label.append(checkbox, text);
          permissionList.appendChild(label);
        });
      } else {
        const none = document.createElement("span");
        none.className = "astra-marketplace-no-permissions";
        none.textContent = "No external permissions required.";
        permissionList.appendChild(none);
      }
      details.append(summary, permissionList);
      controls.append(details);

      const save = document.createElement("button");
      save.type = "button";
      save.className = "astra-plugin-save";
      save.dataset.pluginSave = plugin.id;
      save.textContent = "SAVE";
      controls.append(save);
      card.append(icon, main, controls);
      pluginsList.appendChild(card);
    });
  }

  async function refreshPluginCatalog() {
    if (!pluginsStatus) return;
    if (!signedIn) {
      pluginsStatus.textContent = "SIGN IN TO MANAGE YOUR PLUGINS";
      if (pluginsList) pluginsList.replaceChildren();
      return;
    }
    pluginsStatus.textContent = "LOADING PLUGIN SETTINGS…";
    if (pluginsRefresh) pluginsRefresh.disabled = true;
    try {
      const plugins = await pluginRequest();
      window.__astraPluginCatalog = plugins;
      renderPluginCatalog(plugins);
      pluginsStatus.textContent = "PLUGIN SETTINGS LOADED · PRIVATE TO YOUR ACCOUNT";
    } catch (error) {
      pluginsStatus.textContent = error.message || "COULD NOT LOAD PLUGIN SETTINGS";
    } finally {
      if (pluginsRefresh) pluginsRefresh.disabled = false;
    }
  }

  if (pluginsButton && pluginsDialog) {
    pluginsButton.addEventListener("click", () => {
      if (!signedIn) {
        const accountDialog = document.getElementById("astraAccountDialog");
        if (accountDialog && !accountDialog.open && typeof accountDialog.showModal === "function") accountDialog.showModal();
        if (pluginsStatus) pluginsStatus.textContent = "SIGN IN TO MANAGE YOUR PLUGINS";
        return;
      }
      refreshPluginCatalog();
      if (typeof pluginsDialog.showModal === "function") pluginsDialog.showModal();
      else pluginsDialog.setAttribute("open", "");
    });
  }

  if (pluginsRefresh) pluginsRefresh.addEventListener("click", refreshPluginCatalog);
  const pluginsSearch = document.getElementById("astraPluginsSearch");
  pluginsSearch?.addEventListener("input", () => {
    if (Array.isArray(window.__astraPluginCatalog)) renderPluginCatalog(window.__astraPluginCatalog);
  });
  
  if (pluginsList) pluginsList.addEventListener("click", async event => {
    const save = event.target.closest("[data-plugin-save]");
    if (!save) return;
    const card = save.closest(".astra-plugin-card");
    if (!card) return;
    const enabled = card.querySelector("[data-plugin-enabled]");
    const grantedPermissions = [...card.querySelectorAll("[data-plugin-permission]:checked")]
      .map(input => input.dataset.pluginPermission);
    save.disabled = true;
    if (pluginsStatus) pluginsStatus.textContent = "SAVING " + save.dataset.pluginSave.toUpperCase() + "…";
    try {
      await pluginRequest("POST", {
        toolId: save.dataset.pluginSave,
        enabled: enabled?.checked === true,
        grantedPermissions
      });
      await refreshPluginCatalog();
      if (pluginsStatus) pluginsStatus.textContent = "PLUGIN SETTINGS SAVED";
    } catch (error) {
      if (pluginsStatus) pluginsStatus.textContent = error.message || "PLUGIN SETTINGS COULD NOT BE SAVED";
      save.disabled = false;
    }
  });


  // Provider-neutral Connected Apps UI. It renders only providers returned by the
  // authenticated shared connector catalog; credentials remain server-side.
  const connectedAppsButton = document.getElementById("astraConnectedAppsButton");
  const connectedAppsDialog = document.getElementById("astraConnectedAppsDialog");
  const connectedAppsStatus = document.getElementById("astraConnectedAppsStatus");
  const connectedAppsList = document.getElementById("astraConnectedAppsList");
  const connectedAppsRefresh = document.getElementById("astraConnectedAppsRefresh");
  let connectedConnectorCatalog = [];

  async function connectorRequest(path, method = "GET") {
    if (!API_URL) throw new Error("ASTRA's Worker URL is not configured.");
    const session = window.ASTRASupabase ? await window.ASTRASupabase.auth.getSession() : null;
    const token = session?.data?.session?.access_token;
    if (!token) throw new Error("Sign in to manage connected apps.");
    const response = await fetch(new URL(path, API_URL).href, {
      method, headers: { Accept: "application/json", Authorization: "Bearer " + token }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Connector request failed.");
    return payload;
  }

  function renderConnectedConnectorCatalog(connectors) {
    if (!connectedAppsList) return;
    connectedAppsList.replaceChildren();
    const query = (document.getElementById("astraConnectedSearch")?.value || "").trim().toLowerCase();
    const filtered = connectors.filter(item => [item.name, item.id, item.description, item.category]
      .some(value => String(value || "").toLowerCase().includes(query)));
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "memory-empty";
      empty.textContent = "No connected apps match your search.";
      connectedAppsList.appendChild(empty);
      return;
    }
    for (const connector of filtered) {
      const card = document.createElement("section");
      card.className = "astra-marketplace-card";
      const icon = document.createElement("span");
      icon.className = "astra-marketplace-icon";
      icon.textContent = String(connector.name || connector.id).slice(0, 1).toUpperCase();
      const main = document.createElement("div");
      main.className = "astra-marketplace-main";
      const heading = document.createElement("div");
      heading.className = "astra-marketplace-title-row";
      const title = document.createElement("h3");
      title.textContent = connector.name;
      const state = document.createElement("span");
      state.className = "astra-marketplace-state" + (connector.connection?.connected ? " is-enabled" : "");
      state.textContent = connector.connection?.connected ? "Connected" : "Not connected";
      heading.append(title, state);
      const description = document.createElement("p");
      description.className = "astra-plugin-description";
      description.textContent = connector.description || "Registered ASTRA connector.";
      const account = document.createElement("p");
      account.className = "astra-plugin-description";
      account.textContent = connector.connection?.accountLabel || (connector.connectionRequired ? "Connection required for its actions." : "No account connection required.");
      main.append(heading, description, account);
      const controls = document.createElement("div");
      controls.className = "astra-marketplace-controls";
      if (connector.connectionSupported) {
        const action = document.createElement("button");
        action.type = "button";
        action.className = "astra-plugin-save";
        action.dataset.connectorAction = connector.connection?.connected ? "disconnect" : "connect";
        action.dataset.connectorId = connector.id;
        action.textContent = connector.connection?.connected ? "DISCONNECT" : "CONNECT";
        controls.appendChild(action);
      } else {
        const label = document.createElement("span");
        label.className = "astra-marketplace-state";
        label.textContent = "Adapter only";
        controls.appendChild(label);
      }
      const details = document.createElement("details");
      details.className = "astra-marketplace-permissions";
      const summary = document.createElement("summary");
      summary.textContent = "Capabilities";
      const list = document.createElement("div");
      list.className = "astra-plugin-permissions";
      for (const item of connector.actions || []) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:6px 0";
        const label = document.createElement("span");
        label.className = "astra-marketplace-no-permissions";
        label.textContent = item.name + (item.sideEffect ? " · approval required" : "");
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "astra-plugin-save";
        toggle.dataset.agentActionToggle = item.id;
        toggle.dataset.connectorId = connector.id;
        toggle.textContent = item.enabled ? "DISABLE" : "ENABLE";
        toggle.setAttribute("aria-label", (item.enabled ? "Disable " : "Enable ") + item.name);
        row.append(label,toggle);
        list.appendChild(row);
      }
      if (!list.childElementCount) {
        const none = document.createElement("span");
        none.className = "astra-marketplace-no-permissions";
        none.textContent = "No agent actions registered yet.";
        list.appendChild(none);
      }
      details.append(summary, list);
      controls.append(details);
      card.append(icon, main, controls);
      connectedAppsList.appendChild(card);
    }
  }

  async function refreshConnectedApps() {
    if (!connectedAppsStatus) return;
    if (!signedIn) {
      connectedAppsStatus.textContent = "SIGN IN TO MANAGE CONNECTED APPS";
      if (connectedAppsList) connectedAppsList.replaceChildren();
      return;
    }
    connectedAppsStatus.textContent = "LOADING SHARED CONNECTOR CATALOG…";
    if (connectedAppsRefresh) connectedAppsRefresh.disabled = true;
    try {
      const data = await connectorRequest("/agent/connectors");
      connectedConnectorCatalog = Array.isArray(data.connectors) ? data.connectors : [];
      renderConnectedConnectorCatalog(connectedConnectorCatalog);
      connectedAppsStatus.textContent = connectedConnectorCatalog.length
        ? "CATALOG LOADED · ONLY REGISTERED CONNECTORS ARE SHOWN"
        : "NO CONNECTORS ARE REGISTERED YET";
    } catch (error) {
      connectedAppsStatus.textContent = error.message || "COULD NOT LOAD CONNECTOR CATALOG";
    } finally {
      if (connectedAppsRefresh) connectedAppsRefresh.disabled = false;
    }
  }

  if (connectedAppsButton && connectedAppsDialog) {
    connectedAppsButton.addEventListener("click", () => {
      if (!signedIn) {
        document.getElementById("astraAccountDialog")?.showModal?.();
        if (connectedAppsStatus) connectedAppsStatus.textContent = "SIGN IN TO MANAGE CONNECTED APPS";
        return;
      }
      connectedAppsDialog.showModal?.();
      refreshConnectedApps();
    });
  }
  document.querySelectorAll("[data-marketplace-open]").forEach(button => {
    button.addEventListener("click", () => {
      const target = button.dataset.marketplaceOpen;
      const current = button.closest("dialog");
      if (current?.open) current.close();
      if (!signedIn) { document.getElementById("astraAccountDialog")?.showModal?.(); return; }
      if (target === "plugins") {
        pluginsDialog?.showModal?.();
        refreshPluginCatalog();
      } else if (target === "connected") {
        connectedAppsDialog?.showModal?.();
        refreshConnectedApps();
      }
    });
  });
  const connectedSearch = document.getElementById("astraConnectedSearch");
  connectedSearch?.addEventListener("input", () => renderConnectedConnectorCatalog(connectedConnectorCatalog));
  if (connectedAppsRefresh) connectedAppsRefresh.addEventListener("click", refreshConnectedApps);
  if (connectedAppsList) connectedAppsList.addEventListener("click", async event => {
    const actionToggle = event.target.closest("[data-agent-action-toggle]");
    if (actionToggle) {
      const actionId = actionToggle.dataset.agentActionToggle;
      const providerId = actionToggle.dataset.connectorId;
      const connector = connectedConnectorCatalog.find(item=>item.id===providerId);
      const action = connector?.actions?.find(item=>item.id===actionId);
      if (!action || !/^[a-z][a-z0-9_]{1,47}$/.test(actionId || "")) return;
      actionToggle.disabled = true;
      try {
        const session = window.ASTRASupabase ? await window.ASTRASupabase.auth.getSession() : null;
        const token = session?.data?.session?.access_token;
        if (!token) throw new Error("Sign in to manage connected-app permissions.");
        const response = await fetch(new URL("/plugins",API_URL).href,{method:"POST",headers:{"Accept":"application/json","Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({toolId:action.id,enabled:!action.enabled,grantedPermissions:action.enabled?[]:action.permissions})});
        const payload = await response.json().catch(()=>({}));
        if (!response.ok) throw new Error(payload.error||"Could not update this action permission.");
        await refreshConnectedApps();
        if (connectedAppsStatus) connectedAppsStatus.textContent = (action.enabled?"ACTION DISABLED · ":"ACTION ENABLED · ")+action.name;
      } catch(error) {
        if (connectedAppsStatus) connectedAppsStatus.textContent = error.message||"ACTION PERMISSION UPDATE FAILED";
        actionToggle.disabled = false;
      }
      return;
    }
    const button = event.target.closest("[data-connector-action]");
    if (!button) return;
    const provider = button.dataset.connectorId;
    const operation = button.dataset.connectorAction;
    if (!/^[a-z][a-z0-9_-]{1,47}$/.test(provider || "")) return;
    button.disabled = true;
    try {
      if (operation === "connect") {
        const data = await connectorRequest("/connections/" + encodeURIComponent(provider) + "/start", "POST");
        if (typeof data.authorizationUrl !== "string") throw new Error("The connector did not return an authorization URL.");
        const target = new URL(data.authorizationUrl);
        const providerMetadata = connectedConnectorCatalog.find(item => item.id === provider);
        const allowedOrigins = Array.isArray(providerMetadata?.authorizationOrigins) ? providerMetadata.authorizationOrigins : [];
        if (target.protocol !== "https:" || !allowedOrigins.includes(target.origin)) {
          throw new Error("ASTRA rejected an untrusted authorization destination.");
        }
        window.location.assign(target.href);
      } else if (operation === "disconnect") {
        await connectorRequest("/connections/" + encodeURIComponent(provider) + "/disconnect", "POST");
        await refreshConnectedApps();
      }
    } catch (error) {
      if (connectedAppsStatus) connectedAppsStatus.textContent = error.message || "CONNECTOR ACTION FAILED";
      button.disabled = false;
    }
  });

  const googleWriteStatus = document.getElementById("astraGoogleWriteStatus");
  const gmailDraftButton = document.getElementById("astraGmailDraftCreate");
  const calendarEventButton = document.getElementById("astraCalendarEventCreate");
  async function runApprovedGoogleAction(button, actionId, actionName, description, actionInput) {
    if (!window.ASTRA || typeof window.ASTRA.executeApprovedAction !== "function") {
      if (googleWriteStatus) googleWriteStatus.textContent = "The secure approval interface is unavailable. Refresh ASTRA.";
      return;
    }
    button.disabled = true;
    if (googleWriteStatus) googleWriteStatus.textContent = "Waiting for your exact-action confirmation…";
    try {
      const result = await window.ASTRA.executeApprovedAction({
        appId: "google", actionId, actionName, description, actionInput,
        plan: { steps: [{ action: actionId, input: actionInput }] }
      });
      if (!result) {
        if (googleWriteStatus) googleWriteStatus.textContent = "Cancelled. No Google action was executed.";
      } else if (googleWriteStatus) {
        const step = result.results?.[0];
        const output = step?.output;
        if (step?.ok && output?.status === "draft_created") {
          googleWriteStatus.textContent = "Gmail draft created. It has not been sent.";
        } else if (step?.ok && output?.status === "event_created") {
          googleWriteStatus.textContent = "Calendar event created without guests or invitations.";
        } else {
          googleWriteStatus.textContent = output?.message || output?.status || step?.error || "Google action did not complete.";
        }
      }
    } catch (error) {
      if (googleWriteStatus) googleWriteStatus.textContent = error.message || "Google action failed.";
    } finally {
      button.disabled = false;
    }
  }
  gmailDraftButton?.addEventListener("click", () => {
    const actionInput = {
      to: document.getElementById("astraGmailDraftTo")?.value.trim() || "",
      subject: document.getElementById("astraGmailDraftSubject")?.value.trim() || "",
      body: document.getElementById("astraGmailDraftBody")?.value || ""
    };
    if (!actionInput.to || !actionInput.subject || !actionInput.body.trim()) {
      if (googleWriteStatus) googleWriteStatus.textContent = "Enter a recipient, subject, and message before continuing.";
      return;
    }
    runApprovedGoogleAction(gmailDraftButton, "gmail_create_draft", "Create Gmail draft",
      "Creates a draft in Gmail only. ASTRA will not send it.", actionInput);
  });
  calendarEventButton?.addEventListener("click", () => {
    const localStart = document.getElementById("astraCalendarEventStart")?.value || "";
    const localEnd = document.getElementById("astraCalendarEventEnd")?.value || "";
    const startDateTime = localStart ? new Date(localStart).toISOString() : "";
    const endDateTime = localEnd ? new Date(localEnd).toISOString() : "";
    const actionInput = {
      summary: document.getElementById("astraCalendarEventTitle")?.value.trim() || "",
      startDateTime, endDateTime,
      location: document.getElementById("astraCalendarEventLocation")?.value.trim() || "",
      description: document.getElementById("astraCalendarEventDescription")?.value || ""
    };
    if (!actionInput.summary || !startDateTime || !endDateTime) {
      if (googleWriteStatus) googleWriteStatus.textContent = "Enter an event title, start time, and end time.";
      return;
    }
    runApprovedGoogleAction(calendarEventButton, "calendar_create_event", "Create Calendar event",
      "Creates one event on your primary Google Calendar. No guests will be added and no invitations will be sent.", actionInput);
  });

  const googleCallbackStatus = new URLSearchParams(window.location.search).get("google");
  if (googleCallbackStatus && connectedAppsStatus) {
    const messages = {
      connected: "GOOGLE CONNECTION SUCCESSFUL · OPEN CONNECTED APPS TO REVIEW",
      cancelled: "GOOGLE SIGN-IN WAS CANCELLED",
      expired: "GOOGLE SIGN-IN EXPIRED · PLEASE TRY AGAIN",
      error: "GOOGLE CONNECTION FAILED · CHECK OAUTH CONFIGURATION"
    };
    connectedAppsStatus.textContent = messages[googleCallbackStatus] || "GOOGLE CONNECTION RETURNED";
    if (googleCallbackStatus === "connected" && window.history?.replaceState) {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("google");
      window.history.replaceState({}, "", cleanUrl.toString());
    }
  }

  if (API_URL) {
    if (status) status.textContent = "READY TO CONNECT";
  } else {
    if (status) status.textContent = "OFFLINE";
  }
})();