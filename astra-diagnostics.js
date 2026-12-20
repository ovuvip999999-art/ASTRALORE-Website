/* ASTRA Neural Core diagnostics panel — authenticated, read-only preview UI. */
(() => {
  "use strict";

  const start = () => {
    const sidebarControls = document.querySelector(".sidebar-controls");
    let button = document.getElementById("astraDiagnosticsButton");
    if (!button && sidebarControls) {
      button = document.createElement("button");
      button.type = "button";
      button.id = "astraDiagnosticsButton";
      button.className = "memory-open-button sidebar-control-button";
      button.textContent = "◈ NEURAL CORE STATUS";
      sidebarControls.appendChild(button);
    }
    if (!button || document.getElementById("astraDiagnosticsDialog")) return;

    const dialog = document.createElement("dialog");
    dialog.id = "astraDiagnosticsDialog";
    dialog.setAttribute("aria-labelledby", "astraDiagnosticsTitle");
    dialog.style.cssText = "width:min(620px,calc(100% - 28px));max-height:82vh;overflow:auto;border:1px solid #66528e;border-radius:18px;padding:22px;background:#111020;color:#f4efff;box-shadow:0 24px 90px #000b";
    dialog.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:14px">
        <div><span style="font:10px 'DM Mono',monospace;letter-spacing:.14em;color:#bba8e8">ASTRALORE · READ-ONLY SYSTEM CHECK</span>
          <h2 id="astraDiagnosticsTitle" style="margin:7px 0 0;font-size:22px">NEURAL CORE STATUS</h2></div>
        <button type="button" data-diagnostics-close aria-label="Close diagnostics" style="border:1px solid #51436f;border-radius:9px;background:transparent;color:inherit;padding:6px 11px;font-size:18px">×</button>
      </div>
      <p id="astraDiagnosticsSummary" role="status" aria-live="polite" style="color:#c5bfd8;font-size:13px;line-height:1.6">Sign in to inspect ASTRA's configured AI providers and capacity controls.</p>
      <div id="astraDiagnosticsContent" style="display:grid;gap:10px"></div>
      <p style="margin:16px 0 0;padding:11px;border:1px solid #51436f;border-radius:10px;color:#c5bfd8;font-size:11px;line-height:1.6">This panel runs safe reachability checks only: private providers receive HEAD requests and Supabase receives an authenticated REST root request. It does not run model inference or mutate the queue. Queue RPC and capacity remain configuration-only. No prompts, responses, endpoint URLs, or credentials are displayed.</p>
      <div style="display:flex;gap:9px;justify-content:flex-end;margin-top:15px">
        <button type="button" id="astraDiagnosticsRefresh" style="border:1px solid #8065b5;border-radius:9px;background:#66508f;color:white;padding:9px 13px">REFRESH STATUS</button>
      </div>`;
    document.body.appendChild(dialog);

    const summary = dialog.querySelector("#astraDiagnosticsSummary");
    const contentNode = dialog.querySelector("#astraDiagnosticsContent");
    const refresh = dialog.querySelector("#astraDiagnosticsRefresh");

    const row = (label, value, detail = "") => {
      const item = document.createElement("section");
      item.style.cssText = "padding:12px;border:1px solid #51436f;border-radius:11px;background:#ffffff06";
      const name = document.createElement("div");
      name.textContent = label;
      name.style.cssText = "font:10px 'DM Mono',monospace;letter-spacing:.1em;color:#bba8e8";
      const status = document.createElement("strong");
      status.textContent = value;
      status.style.cssText = "display:block;margin-top:6px;font-size:14px;overflow-wrap:anywhere";
      item.append(name, status);
      if (detail) {
        const note = document.createElement("p");
        note.textContent = detail;
        note.style.cssText = "margin:5px 0 0;color:#c5bfd8;font-size:11px;line-height:1.5";
        item.appendChild(note);
      }
      contentNode.appendChild(item);
    };

    const human = value => value === "configured" ? "Configured" :
      value === "not-configured" ? "Not configured" :
      value === "configured-not-probed" ? "Configured — live health not checked" :
      value === "configured-not-independently-probed" ? "Configured — queue not independently probed" :
      value === "reachable" ? "Reachable" :
      value === "unreachable" ? "Unreachable" :
      value === "timeout" ? "Timed out" :
      value === "unavailable" ? "Unavailable" :
      value === "permission-error" ? "Permission error" :
      String(value || "Unknown");

    async function loadDiagnostics() {
      refresh.disabled = true;
      refresh.textContent = "CHECKING…";
      summary.textContent = "Verifying your ASTRA sign-in and reading safe configuration status…";
      contentNode.replaceChildren();
      try {
        const client = window.ASTRASupabase;
        if (!client?.auth?.getSession) throw new Error("ASTRA account service is not ready. Reload the page and sign in.");
        const sessionResult = await client.auth.getSession();
        const token = sessionResult?.data?.session?.access_token;
        if (!token) throw new Error("Sign in to view Neural Core diagnostics.");
        const api = String(window.ASTRA_API_URL || "").replace(/\/+$/, "");
        if (!/^https:\/\//i.test(api)) throw new Error("ASTRA API address is not configured.");
        const response = await fetch(api + "/ai/diagnostics", {
          method: "GET",
          cache: "no-store",
          headers: { "Authorization": "Bearer " + token, "Accept": "application/json" }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Diagnostics request failed (" + response.status + ").");
        const providers = data.providers || {};
        const primaryCircuit = providers.primaryCircuit || {};
        const secondaryCircuit = providers.secondaryCircuit || {};
        const queue = data.inferenceQueue || {};
        const capacity = data.capacityProtection || {};

        row("PROVIDER MODE", human(providers.providerMode));
        row("PRIMARY PRIVATE PROVIDER", human(providers.primary), "Circuit: " + human(primaryCircuit.state) + (primaryCircuit.state === "open" ? " · cooldown " + Number(primaryCircuit.cooldownSeconds || 0) + "s" : ""));
        row("SECONDARY PRIVATE PROVIDER", human(providers.secondary), "Circuit: " + human(secondaryCircuit.state) + (secondaryCircuit.state === "open" ? " · cooldown " + Number(secondaryCircuit.cooldownSeconds || 0) + "s" : ""));
        row("WORKERS AI", human(providers.workersAi), "Fallback: " + (providers.workersAiFallbackEnabled ? "explicitly enabled" : "disabled") + ". No live inference probe is run.");
        const routing = providers.modelRouting || {};
        row("TASK-AWARE MODEL ROUTING", "Deterministic classifier active", "Specialist model IDs configured: fast " + Boolean(routing.fastConfigured) + " · reasoning " + Boolean(routing.reasoningConfigured) + " · coding " + Boolean(routing.codingConfigured) + " · research " + Boolean(routing.researchConfigured) + ". Unconfigured profiles keep the existing model.");
        const providerHealth = data.providerHealth || {};
        row("PRIMARY PROVIDER REACHABILITY", human(providerHealth.primary?.state), providerHealth.primary?.httpStatus ? "HTTP " + providerHealth.primary.httpStatus + " · HEAD reachability only" : "No prompt or model inference was sent.");
        row("SECONDARY PROVIDER REACHABILITY", human(providerHealth.secondary?.state), providerHealth.secondary?.httpStatus ? "HTTP " + providerHealth.secondary.httpStatus + " · HEAD reachability only" : "No prompt or model inference was sent.");
        row("DATABASE REST REACHABILITY", human(data.databaseHealth?.state), data.databaseHealth?.httpStatus ? "HTTP " + data.databaseHealth.httpStatus : "No database credentials or endpoint details displayed.");
        const capacityLimits = capacity.limits || {};
        row("CAPACITY PROTECTION", human(capacity.state), "Limits: " + Number(capacityLimits.userPerMinute || 0) + " requests/user/min · " + Number(capacityLimits.userPerDay || 0) + " requests/user/day · " + Number(capacityLimits.globalPerMinute || 0) + " requests globally/min. Configuration only — no live capacity probe was run.");
        const queueLimits = queue.limits || {};
        row("INFERENCE QUEUE", human(queue.state), "Queue RPC is not independently probed to avoid acquiring or changing a slot. Limits: " + Number(queueLimits.concurrentSlots || 0) + " concurrent slots · " + Number(queueLimits.maximumWaiting || 0) + " waiting · " + Number(queueLimits.maximumQueuedPerAccount || 0) + " queued/account.");
        const checked = data.checkedAt ? new Date(data.checkedAt) : null;
        summary.textContent = "Configuration snapshot · " + (checked && !Number.isNaN(checked.getTime()) ? checked.toLocaleString() : "timestamp unavailable") + " · " + String(data.scope || "safe status");
      } catch (error) {
        summary.textContent = String(error?.message || "Could not load diagnostics.");
      } finally {
        refresh.disabled = false;
        refresh.textContent = "REFRESH STATUS";
      }
    }

    button.addEventListener("click", () => {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      loadDiagnostics();
    });
    refresh.addEventListener("click", loadDiagnostics);
    dialog.querySelector("[data-diagnostics-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
