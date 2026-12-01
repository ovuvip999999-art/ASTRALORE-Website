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
      if (typeof jobId !== "string") throw new Error("ASTRA did not return a valid private image job.");
      say("IMAGE JOB ACCEPTED · WAITING FOR ASTRA'S GPU WORKER");

      const queueModule = await import("./astra-queue-client.mjs");
      const queueClient = queueModule.createQueueClient({
        apiUrl,
        getAccessToken: async () => {
          const session = await window.ASTRASupabase.auth.getSession();
          return session?.data?.session?.access_token || null;
        }
      });
      const completion = await queueClient.waitForCompletion(jobId, {
        pollIntervalMs: 2500,
        timeoutMs: 10 * 60 * 1000,
        onUpdate: queueStatus => say("ASTRA PRIVATE GPU · " + queueStatus.toUpperCase())
      });

      if (!completion.asset || !["image/png", "image/jpeg", "image/webp"].includes(completion.asset.mimeType)) {
        throw new Error("ASTRA's private queue returned an unsupported image asset.");
      }
      currentUrl = completion.asset.url;
      preview.src = currentUrl;
      preview.hidden = false;
      downloadButton.hidden = false;
      downloadButton.onclick = () => {
        const link = document.createElement("a");
        link.href = currentUrl;
        link.target = "_blank";
        link.rel = "noopener";
        link.download = "astra-generated-image." + (completion.asset.mimeType === "image/jpeg" ? "jpg" : completion.asset.mimeType === "image/webp" ? "webp" : "png");
        document.body.appendChild(link);
        link.click();
        link.remove();
      };
      say("IMAGE READY · " + (Number.isInteger(data.remainingToday) ? data.remainingToday + " image generations left in your 24-hour window" : "private asset verified"));
    } catch (error) {
      say(error.message || "Image generation failed. Please try again.");
    } finally {
      generateButton.disabled = false;
    }
  });

  dialog.addEventListener("close", clearPreview);
  window.addEventListener("beforeunload", clearPreview);
})();
