/* ASTRA V2 — image studio. Model calls stay behind the authenticated Worker. */
(() => {
  "use strict";
  const openButton = document.getElementById("astraImageStudioButton");
  const videoOpenButton = document.getElementById("astraVideoStudioButton");
  const videoDialog = document.getElementById("astraVideoStudioDialog");
  const videoPrompt = document.getElementById("astraVideoPrompt");
  const videoRatio = document.getElementById("astraVideoRatio");
  const videoCostAck = document.getElementById("astraVideoCostAck");
  const videoGenerateButton = document.getElementById("astraVideoGenerate");
  const videoPreview = document.getElementById("astraVideoPreview");
  const videoOpenLink = document.getElementById("astraVideoOpen");
  const videoStatus = document.getElementById("astraVideoStatus");
  const dialog = document.getElementById("astraImageStudioDialog");
  const promptInput = document.getElementById("astraImagePrompt");
  const ratioInput = document.getElementById("astraImageRatio");
  const acknowledge = document.getElementById("astraImageCostAck");
  const generateButton = document.getElementById("astraImageGenerate");
  const preview = document.getElementById("astraImagePreview");
  const downloadButton = document.getElementById("astraImageDownload");
  const status = document.getElementById("astraImageStatus");
  if (!openButton || !dialog || !promptInput || !ratioInput || !acknowledge || !generateButton || !preview || !downloadButton || !status) return;

  let currentUrl = null;
  function say(message) { status.textContent = message; }
  function clearPreview() {
    if (currentUrl && currentUrl.startsWith("blob:")) URL.revokeObjectURL(currentUrl);
    currentUrl = null;
    preview.hidden = true;
    preview.removeAttribute("src");
    downloadButton.hidden = true;
  }

  const IMAGE_JOB_KEY_PREFIX = "astra.image-studio.pending.v1:";
  const IMAGE_JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const TERMINAL_JOB_STATES = new Set(["succeeded", "failed", "cancelled", "canceled", "expired"]);
  let activeTrackingJob = null;

  function imageJobStorageKey(userId) {
    return typeof userId === "string" && IMAGE_JOB_ID_RE.test(userId)
      ? IMAGE_JOB_KEY_PREFIX + userId.toLowerCase()
      : null;
  }

  function readPendingImageJob(userId) {
    const key = imageJobStorageKey(userId);
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const value = JSON.parse(raw);
      if (!value || typeof value.jobId !== "string" || !IMAGE_JOB_ID_RE.test(value.jobId) ||
          !Number.isFinite(value.savedAt) || Date.now() - value.savedAt > 24 * 60 * 60 * 1000) {
        localStorage.removeItem(key);
        return null;
      }
      return { jobId: value.jobId.toLowerCase(), savedAt: value.savedAt };
    } catch {
      return null;
    }
  }

  function savePendingImageJob(userId, jobId) {
    const key = imageJobStorageKey(userId);
    if (!key || typeof jobId !== "string" || !IMAGE_JOB_ID_RE.test(jobId)) {
      throw new Error("ASTRA could not safely save the private image job for recovery.");
    }
    try {
      localStorage.setItem(key, JSON.stringify({ jobId: jobId.toLowerCase(), savedAt: Date.now() }));
      return true;
    } catch {
      return false;
    }
  }

  function clearPendingImageJob(userId, jobId) {
    const key = imageJobStorageKey(userId);
    if (!key) return;
    try {
      const saved = readPendingImageJob(userId);
      if (!jobId || !saved || saved.jobId === jobId.toLowerCase()) localStorage.removeItem(key);
    } catch {}
  }

  async function verifyPrivateImageBackend(apiUrl) {
    const healthUrl = apiUrl.replace(/\/+$/, "") + "/health/creative";
    const response = await fetch(healthUrl, { method: "GET", headers: { "Accept": "application/json" } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.apiVersion !== "astra-private-queue-v1" ||
        payload.imageGeneration !== "private-queue") {
      throw new Error("ASTRA's preview backend is outdated. No image request was sent; update the private Worker first.");
    }
    if (payload.enabled !== true) {
      throw new Error("ASTRA's self-hosted image engine is paused until its GPU worker and safety checks are verified. No image request was sent.");
    }
    return payload;
  }

  async function createImageQueueClient(apiUrl) {
    const queueModule = await import("./astra-queue-client.mjs");
    return queueModule.createQueueClient({
      apiUrl,
      getAccessToken: async () => {
        const session = await window.ASTRASupabase.auth.getSession();
        return session?.data?.session?.access_token || null;
      }
    });
  }

  function showCompletedImage(asset, remainingToday) {
    if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.mimeType)) {
      throw new Error("ASTRA's private queue returned an unsupported image asset.");
    }
    const assetUrl = new URL(asset.url);
    if (assetUrl.protocol !== "https:" || assetUrl.username || assetUrl.password) {
      throw new Error("ASTRA's private queue returned an invalid private asset URL.");
    }
    currentUrl = assetUrl.href;
    preview.src = currentUrl;
    preview.hidden = false;
    downloadButton.hidden = false;
    downloadButton.onclick = () => {
      const link = document.createElement("a");
      link.href = currentUrl;
      link.target = "_blank";
      link.rel = "noopener";
      link.download = "astra-generated-image." + (asset.mimeType === "image/jpeg" ? "jpg" : asset.mimeType === "image/webp" ? "webp" : "png");
      document.body.appendChild(link);
      link.click();
      link.remove();
    };
    say("IMAGE READY · " + (Number.isInteger(remainingToday) ? remainingToday + " image generations left in your 24-hour window" : "private asset verified"));
  }

  async function trackPendingImageJob(jobId, userId, apiUrl, remainingToday = null, persisted = true) {
    if (activeTrackingJob === jobId) return;
    activeTrackingJob = jobId;
    generateButton.disabled = true;
    let queueClient = null;
    say(persisted
      ? "IMAGE JOB SAVED · WAITING FOR ASTRA'S PRIVATE GPU WORKER"
      : "IMAGE JOB ACCEPTED · KEEP THIS TAB OPEN WHILE ASTRA PROCESSES IT");
    try {
      queueClient = await createImageQueueClient(apiUrl);
      const completion = await queueClient.waitForCompletion(jobId, {
        pollIntervalMs: 2500,
        timeoutMs: 10 * 60 * 1000,
        onUpdate: queueStatus => say("ASTRA PRIVATE GPU · " + queueStatus.toUpperCase())
      });
      showCompletedImage(completion.asset, remainingToday);
      clearPendingImageJob(userId, jobId);
    } catch (error) {
      if (queueClient) {
        try {
          const statusPayload = await queueClient.getStatus(jobId);
          const state = String(statusPayload?.status || statusPayload?.job?.status || "").toLowerCase();
          if (TERMINAL_JOB_STATES.has(state)) clearPendingImageJob(userId, jobId);
        } catch {}
      }
      say(error.message || "ASTRA could not retrieve the image yet. The job ID is saved so tracking can resume.");
    } finally {
      activeTrackingJob = null;
      generateButton.disabled = false;
    }
  }

  async function resumePendingImageJob() {
    if (!window.ASTRASupabase) return;
    try {
      const { data, error } = await window.ASTRASupabase.auth.getSession();
      if (error || !data.session?.access_token) return;
      const userId = data.session.user?.id;
      const pending = readPendingImageJob(userId);
      if (!pending) return;
      const apiUrl = typeof window.ASTRA_API_URL === "string" ? window.ASTRA_API_URL.trim() : "";
      if (!apiUrl) return;
      await trackPendingImageJob(pending.jobId, userId, apiUrl);
    } catch (error) {
      say(error.message || "ASTRA could not resume the saved image job.");
    }
  }

  if (videoOpenButton && videoDialog) {
    videoOpenButton.addEventListener("click", () => {
      if (typeof videoDialog.showModal === "function") videoDialog.showModal();
      else videoDialog.setAttribute("open", "");
    });
  }

  if (videoGenerateButton && videoDialog && videoPrompt && videoRatio && videoCostAck && videoPreview && videoOpenLink && videoStatus) {
    videoGenerateButton.addEventListener("click", async () => {
      const prompt = videoPrompt.value.trim();
      if (prompt.length < 5 || prompt.length > 1000) {
        videoStatus.textContent = "Write a prompt between 5 and 1,000 characters.";
        return;
      }
      if (!videoCostAck.checked) {
        videoStatus.textContent = "Confirm that video generation follows your ASTRA plan limit.";
        return;
      }
      if (!window.ASTRASupabase) {
        videoStatus.textContent = "Sign in to your ASTRA account first.";
        return;
      }

      videoGenerateButton.disabled = true;
      videoPreview.hidden = true;
      videoPreview.removeAttribute("src");
      videoOpenLink.hidden = true;
      videoStatus.textContent = "Generating your 5-second video…";
      try {
        const { data: sessionData, error: sessionError } = await window.ASTRASupabase.auth.getSession();
        if (sessionError || !sessionData.session?.access_token) throw new Error("Your session expired. Sign in again.");
        const apiUrl = typeof window.ASTRA_API_URL === "string" ? window.ASTRA_API_URL.trim() : "";
        if (!apiUrl) throw new Error("ASTRA's AI Worker is not configured.");
        const response = await fetch(apiUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + sessionData.session.access_token
          },
          body: JSON.stringify({
            creativeAction: { operation: "generate-video", prompt, aspectRatio: videoRatio.value },
            costAcknowledged: true
          })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Video generation failed.");
        if (typeof data.videoUrl !== "string" || !data.videoUrl.startsWith("https://")) throw new Error("The video service returned no valid video URL.");
        videoPreview.src = data.videoUrl;
        videoPreview.hidden = false;
        videoOpenLink.href = data.videoUrl;
        videoOpenLink.hidden = false;
        videoStatus.textContent = "Video ready · " + (Number.isInteger(data.remainingToday) ? data.remainingToday + " video generations left in your 24-hour window" : "preview only");
      } catch (error) {
        videoStatus.textContent = error.message || "Video generation failed. Please try again.";
      } finally {
        videoGenerateButton.disabled = false;
      }
    });
    videoDialog.addEventListener("close", () => {
      videoPreview.pause();
      videoPreview.removeAttribute("src");
      videoPreview.load();
      videoPreview.hidden = true;
      videoOpenLink.removeAttribute("href");
      videoOpenLink.hidden = true;
    });
  }

  openButton.addEventListener("click", () => {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    resumePendingImageJob();
  });

  generateButton.addEventListener("click", async () => {
    const prompt = promptInput.value.trim();
    if (prompt.length < 5 || prompt.length > 1000) {
      say("Write a prompt between 5 and 1,000 characters.");
      return;
    }
    if (!acknowledge.checked) {
      say("Confirm that image generation follows your ASTRA plan limit.");
      return;
    }
    if (!window.ASTRASupabase) {
      say("Sign in to your ASTRA account first.");
      return;
    }

    generateButton.disabled = true;
    clearPreview();
    say("Generating your image… this can take a little while.");
    try {
      const { data: sessionData, error: sessionError } = await window.ASTRASupabase.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) throw new Error("Your session expired. Sign in again.");
      const apiUrl = typeof window.ASTRA_API_URL === "string" ? window.ASTRA_API_URL.trim() : "";
      if (!apiUrl) throw new Error("ASTRA's AI Worker is not configured.");

      await verifyPrivateImageBackend(apiUrl);
      const userId = sessionData.session.user?.id;
      if (typeof userId !== "string" || !IMAGE_JOB_ID_RE.test(userId)) {
        throw new Error("ASTRA could not verify the signed-in account for this image job.");
      }
      const pending = readPendingImageJob(userId);
      if (pending) {
        await trackPendingImageJob(pending.jobId, userId, apiUrl);
        return;
      }

      const response = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + sessionData.session.access_token
        },
        body: JSON.stringify({
          creativeAction: { operation: "generate-image", prompt, aspectRatio: ratioInput.value },
          costAcknowledged: true
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Image generation could not be queued.");

      const jobId = data.queueJob?.job_id || data.queueJob?.jobId || data.queueJob?.job?.id;
      if (typeof jobId !== "string" || !IMAGE_JOB_ID_RE.test(jobId)) {
        throw new Error("ASTRA did not return a valid private image job.");
      }
      const persisted = savePendingImageJob(userId, jobId);
      await trackPendingImageJob(jobId, userId, apiUrl, data.remainingToday, persisted);
    } catch (error) {
      say(error.message || "Image generation failed. Please try again.");
    } finally {
      generateButton.disabled = false;
    }
  });

  dialog.addEventListener("close", clearPreview);
  window.addEventListener("beforeunload", clearPreview);
})();
