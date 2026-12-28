/* ASTRA community consent preview UI. No worker dispatch is performed here. */
(() => {
  "use strict";
  const button = document.getElementById("astraCommunityConsentButton");
  const dialog = document.getElementById("astraCommunityConsentDialog");
  const status = document.getElementById("astraCommunityConsentStatus");
  const preview = document.getElementById("astraCommunityConsentPrompt");
  const checkbox = document.getElementById("astraCommunityConsentCheck");
  const confirm = document.getElementById("astraCommunityConsentConfirm");
  const revoke = document.getElementById("astraCommunityConsentRevoke");
  const close = document.getElementById("astraCommunityConsentClose");
  const input = document.getElementById("astraInput");
  const apiUrl = window.ASTRA_API_URL;
  let consentUiEnabled = false;
  let receiptId = null;
  let pendingPrompt = "";
  let pendingConversationId = "";

  if (!button || !dialog || !status || !preview || !checkbox || !confirm || !apiUrl) return;

  async function getSessionToken() {
    const result = await window.ASTRASupabase?.auth?.getSession?.();
    const token = result?.data?.session?.access_token;
    if (!token) throw new Error("Sign in again to review community consent.");
    return token;
  }

  async function call(path, options = {}) {
    const token = await getSessionToken();
    const response = await fetch(new URL(path, apiUrl).href, {
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        Authorization: "Bearer " + token,
        ...(options.headers || {})
      },
      cache: "no-store"
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Community consent request failed.");
    return payload;
  }

  async function refreshStatus() {
    try {
      const result = await call("/community-consent/status");
      consentUiEnabled = result.consentUiEnabled === true;
      button.disabled = false;
      button.textContent = consentUiEnabled ? "COMMUNITY CONSENT PREVIEW" : "COMMUNITY COMPUTE · NOT ACTIVE";
      button.title = result.message || "Community inference status";
      status.textContent = result.message || "Community inference is not active.";
      checkbox.disabled = !consentUiEnabled;
      confirm.disabled = !consentUiEnabled || !checkbox.checked;
    } catch (error) {
      consentUiEnabled = false;
      button.disabled = false;
      button.textContent = "COMMUNITY COMPUTE · SIGN-IN REQUIRED";
      status.textContent = error.message || "Could not verify community inference status.";
      checkbox.disabled = true;
      confirm.disabled = true;
    }
  }

  checkbox.addEventListener("change", () => {
    confirm.disabled = !consentUiEnabled || !checkbox.checked || !input?.value.trim();
  });

  button.addEventListener("click", async () => {
    await refreshStatus();
    pendingPrompt = String(input?.value || "").trim();
    const context = window.ASTRACommunityConsentContext?.();
    pendingConversationId = String(context?.conversationId || "");
    preview.textContent = pendingPrompt || "Enter a message in the chat composer first.";
    status.textContent = consentUiEnabled
      ? "Preview only: ASTRA will create a short-lived digest receipt. No community worker receives this prompt."
      : "Community consent storage is not configured yet. No prompt will be shared.";
    checkbox.checked = false;
    checkbox.disabled = !consentUiEnabled || !pendingPrompt || !pendingConversationId;
    confirm.disabled = true;
    confirm.textContent = "CREATE PREVIEW RECEIPT";
    revoke.hidden = true;
    receiptId = null;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  });

  confirm.addEventListener("click", async () => {
    const prompt = pendingPrompt;
    const context = window.ASTRACommunityConsentContext?.();
    if (!consentUiEnabled || !checkbox.checked || !prompt ||
        String(input?.value || "").trim() !== pendingPrompt ||
        String(context?.conversationId || "") !== pendingConversationId) {
      status.textContent = "The prompt or conversation changed. Close and reopen this preview to approve the updated request.";
      return;
    }
    confirm.disabled = true;
    status.textContent = "Creating a one-time digest receipt…";
    try {
      const result = await call("/community-consent/issue", {
        method: "POST",
        body: JSON.stringify({
          explicitConsent: true,
          conversationId: pendingConversationId,
          messages: [{ role: "user", content: prompt }],
          selectedContext: [],
          generation: { maxTokens: 1024, temperature: 0.2 }
        })
      });
      receiptId = result.receiptId;
      status.textContent = (result.message || "Preview receipt created. No worker received your prompt.") +
        (result.expiresAt ? " Expires: " + new Date(result.expiresAt).toLocaleString() + "." : "");
      confirm.textContent = "RECEIPT CREATED";
      revoke.hidden = false;
      checkbox.checked = false;
    } catch (error) {
      status.textContent = error.message || "Could not create the preview receipt.";
      confirm.disabled = false;
    }
  });

  revoke.addEventListener("click", async () => {
    if (!receiptId) return;
    revoke.disabled = true;
    try {
      const result = await call("/community-consent/revoke", {
        method: "POST",
        body: JSON.stringify({ receiptId })
      });
      status.textContent = result.revoked ? "Preview receipt revoked." : "Receipt was not found or was already revoked.";
      receiptId = null;
      revoke.hidden = true;
    } catch (error) {
      status.textContent = error.message || "Could not revoke the preview receipt.";
    } finally {
      revoke.disabled = false;
    }
  });

  close?.addEventListener("click", () => dialog.close?.());
  refreshStatus();
})();
