(() => {
  "use strict";
  const button = document.getElementById("astraLiveOperationsButton");
  const dialog = document.getElementById("astraLiveOperationsDialog");
  const list = document.getElementById("astraLiveOperationsList");
  const status = document.getElementById("astraLiveOperationsStatus");
  const refresh = document.getElementById("astraLiveOperationsRefresh");
  const close = document.getElementById("astraLiveOperationsClose");
  if (!button || !dialog || !list || !status) return;

  const apiBase = typeof window.ASTRA_API_URL === "string" ? window.ASTRA_API_URL.replace(/\/+$/, "") : "";
  let timer = null;
  let loading = false;
  let lastEventIds = new Set();

  function setStatus(message) { status.textContent = message; }
  function render(events) {
    list.replaceChildren();
    if (!events.length) {
      const empty = document.createElement("p");
      empty.className = "astra-live-operations-empty";
      empty.textContent = "No operations recorded yet. Start an ASTRA agent task and its activity will appear here.";
      list.appendChild(empty);
      lastEventIds = new Set();
      return;
    }
    const nextIds = new Set();
    for (const event of events) {
      const id = String(event.id || "");
      if (id) nextIds.add(id);
      const card = document.createElement("article");
      card.className = "astra-live-operation-event";
      const top = document.createElement("div");
      top.className = "astra-live-operation-top";
      const heading = document.createElement("strong");
      const labels = {
        agent_plan_started: "Operation started",
        agent_plan_completed: "Operation completed",
        agent_plan_failed: "Operation failed"
      };
      const workflowLabels = {
        node_project_generation: "Node.js project generation",
        node_project_build: "Node.js build request"
      };
      const workflowName = workflowLabels[event.details?.workflow] || "";
      heading.textContent = (event.component === "software_builder" && workflowName ? workflowName : "ASTRA agent operation") +
        (event.status === "started" ? " · started" : event.status === "failed" ? " · failed" : " · completed");
      const state = document.createElement("span");
      state.className = "astra-live-operation-state " + (event.status === "failed" ? "is-failed" : event.status === "succeeded" ? "is-success" : "is-running");
      state.textContent = event.status === "succeeded" ? "COMPLETED" : event.status === "failed" ? "FAILED" : "RUNNING";
      top.append(heading, state);
      const meta = document.createElement("p");
      const when = event.createdAt ? new Date(event.createdAt) : null;
      const time = when && !Number.isNaN(when.getTime()) ? when.toLocaleString() : "Time unavailable";
      const duration = Number.isInteger(event.durationMs) ? " · " + event.durationMs + " ms" : "";
      meta.textContent = (event.component || "agent_runtime") + " · " + time + duration;
      card.append(top, meta);
      const details = event.details && typeof event.details === "object" ? event.details : {};
      if (details.workflow || details.intent) {
        const context = document.createElement("p");
        context.textContent = [details.workflow, details.intent].filter(Boolean).join(" · ");
        card.appendChild(context);
      }
      if (Array.isArray(details.actions) && details.actions.length) {
        const actions = document.createElement("ul");
        actions.className = "astra-live-operation-actions";
        for (const action of details.actions) {
          const item = document.createElement("li");
          item.textContent = (action.ok ? "✓ " : "• ") + String(action.id || "Action");
          actions.appendChild(item);
        }
        card.appendChild(actions);
      }
      if (details.diagnosticCode) {
        const diagnostic = document.createElement("p");
        diagnostic.className = "astra-live-operation-diagnostic";
        diagnostic.textContent = "Diagnostic: " + String(details.diagnosticCode);
        card.appendChild(diagnostic);
      }
      list.appendChild(card);
    }
    lastEventIds = nextIds;
  }

  async function loadEvents() {
    if (loading) return;
    loading = true;
    try {
      const client = window.ASTRASupabase;
      if (!client?.auth || !apiBase) {
        setStatus("Sign in to ASTRA to view your private operations.");
        return;
      }
      const { data, error } = await client.auth.getSession();
      if (error || !data?.session?.access_token) {
        setStatus("Sign in to ASTRA to view your private operations.");
        list.replaceChildren();
        return;
      }
      const response = await fetch(apiBase + "/operations/events?limit=50", {
        headers: { Authorization: "Bearer " + data.session.access_token, Accept: "application/json" },
        cache: "no-store"
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Operations feed unavailable.");
      const events = Array.isArray(payload.events) ? payload.events : [];
      const hasNew = events.some(event => event.id && !lastEventIds.has(String(event.id)));
      render(events);
      setStatus(events.length ? (hasNew ? "New activity received · updates every 5 seconds" : "Live feed · updates every 5 seconds") : "Connected · waiting for the next operation");
    } catch (error) {
      setStatus(error?.message || "Live Operations is temporarily unavailable.");
    } finally {
      loading = false;
    }
  }

  function start() {
    if (!dialog.open) dialog.showModal();
    loadEvents();
    if (timer) clearInterval(timer);
    timer = setInterval(loadEvents, 5000);
  }
  function stop() {
    if (dialog.open) dialog.close();
    if (timer) clearInterval(timer);
    timer = null;
  }
  button.addEventListener("click", start);
  refresh?.addEventListener("click", loadEvents);
  close?.addEventListener("click", stop);
  dialog.addEventListener("close", () => {
    if (timer) clearInterval(timer);
    timer = null;
  });
  window.addEventListener("astra-auth-changed", () => {
    if (dialog.open) loadEvents();
  });
})();