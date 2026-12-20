(() => {
  "use strict";
  const dialog = document.getElementById("astraAgentApprovalDialog");
  const title = document.getElementById("astraAgentApprovalTitle");
  const description = document.getElementById("astraAgentApprovalDescription");
  const details = document.getElementById("astraAgentApprovalDetails");
  const status = document.getElementById("astraAgentApprovalStatus");
  const confirmButton = document.getElementById("astraAgentApprovalConfirm");
  const cancelButton = document.getElementById("astraAgentApprovalCancel");
  if (!dialog || !title || !description || !details || !status || !confirmButton || !cancelButton) return;

  let pending = null;
  let busy = false;
  const apiUrl = typeof window.ASTRA_API_URL === "string" ? window.ASTRA_API_URL.trim() : "";

  function settle(value) {
    const current = pending;
    pending = null;
    if (dialog.open) dialog.close();
    if (current) current.resolve(value);
  }

  cancelButton.addEventListener("click", () => {
    if (!busy) settle(null);
  });
  dialog.addEventListener("cancel", event => {
    if (busy) event.preventDefault();
    else settle(null);
  });
  confirmButton.addEventListener("click", async () => {
    if (!pending || busy) return;
    if (!window.ASTRASupabase?.auth || !apiUrl) {
      status.textContent = "Sign in and connect to ASTRA before approving.";
      return;
    }
    busy = true;
    confirmButton.disabled = true;
    cancelButton.disabled = true;
    status.textContent = "Creating a short-lived approval…";
    try {
      const { data, error } = await window.ASTRASupabase.auth.getSession();
      if (error || !data.session?.access_token) throw new Error("Your ASTRA session has expired. Sign in again.");
      const response = await fetch(apiUrl.replace(/\/+$/, "") + "/agent/approvals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + data.session.access_token
        },
        body: JSON.stringify({ ...pending.request, confirmed: true })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ASTRA could not create the approval.");
      settle({
        approvalToken: result.approvalToken,
        idempotencyKey: result.idempotencyKey,
        appId: result.appId,
        actionId: result.actionId,
        expiresAt: result.expiresAt
      });
    } catch (error) {
      status.textContent = error.message || "Approval failed. No action was executed.";
      busy = false;
      confirmButton.disabled = false;
      cancelButton.disabled = false;
    }
  });

  function requestInlineActionApproval(input) {
    const host=input.approvalHost;
    if(!host||!input.plan||!Array.isArray(input.plan.steps)||input.plan.steps.length<1||input.plan.steps.length>5)return Promise.reject(new Error("The action plan is invalid."));
    const review=document.createElement("p");review.textContent="Review all displayed steps. One approval covers this exact plan; each write action receives its own short-lived, single-use approval.";
    const actions=document.createElement("div");actions.style.cssText="display:flex;gap:8px;flex-wrap:wrap";
    const cancel=document.createElement("button");cancel.type="button";cancel.textContent="CANCEL";
    const approve=document.createElement("button");approve.type="button";approve.textContent="APPROVE COMPLETE PLAN";
    const status=document.createElement("p");status.setAttribute("aria-live","polite");actions.append(cancel,approve);host.append(review,actions,status);
    return new Promise(resolve=>{let busy=false,settled=false;const finish=value=>{if(!settled){settled=true;resolve(value);}};
      cancel.addEventListener("click",()=>{if(busy)return;cancel.disabled=true;approve.disabled=true;status.textContent="Cancelled. No action was executed.";finish(null);});
      approve.addEventListener("click",async()=>{if(busy||settled)return;if(!window.ASTRASupabase?.auth||!apiUrl){status.textContent="Sign in and connect to ASTRA before approving.";return;}
        busy=true;approve.disabled=true;cancel.disabled=true;status.textContent="Validating the complete plan and creating approvals…";
        try{const {data,error}=await window.ASTRASupabase.auth.getSession();if(error||!data.session?.access_token)throw new Error("Your ASTRA session has expired. Sign in again.");
          const response=await fetch(apiUrl.replace(/\/+$/,"")+"/agent/approvals",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+data.session.access_token},body:JSON.stringify({plan:input.plan,confirmed:true})});
          const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||"ASTRA could not approve this plan.");
          status.textContent="Plan approved. Executing the exact approved steps…";finish({approvals:Array.isArray(result.approvals)?result.approvals:[]});
        }catch(error){status.textContent=error.message||"Approval failed. No action was executed.";busy=false;approve.disabled=false;cancel.disabled=false;}
      });
    });
  }

  async function downloadBuildArtifact(input) {
    if (!input || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98}$/.test(input.repositoryFullName || "") ||
        !Number.isSafeInteger(input.runId) || input.runId < 1 || !Number.isSafeInteger(input.artifactId) || input.artifactId < 1 ||
        typeof input.downloadPath !== "string" || !/^\/agent\/build-artifacts\/\d+\/\d+\/download\?repository=/.test(input.downloadPath)) {
      throw new Error("Build artifact details are invalid.");
    }
    if (!window.ASTRASupabase?.auth || !apiUrl) throw new Error("Sign in to ASTRA before downloading this artifact.");
    const {data,error}=await window.ASTRASupabase.auth.getSession();
    if(error||!data.session?.access_token) throw new Error("Your ASTRA session has expired. Sign in again.");
    const response=await fetch(apiUrl.replace(/\/+$/,"")+input.downloadPath,{headers:{Authorization:"Bearer "+data.session.access_token}});
    if(!response.ok) { const result=await response.json().catch(()=>({})); throw new Error(result.error||"ASTRA could not download this build artifact."); }
    const blob=await response.blob();
    const objectUrl=URL.createObjectURL(blob);
    const anchor=document.createElement("a");
    anchor.href=objectUrl;anchor.download=(input.fileName||"astra-build-artifact")+".zip";
    document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
    return true;
  }

  window.ASTRA = window.ASTRA || {};
  window.ASTRA.downloadBuildArtifact = downloadBuildArtifact;
  window.ASTRA.requestActionApproval = function requestActionApproval(input) {
    if(input?.approvalHost&&typeof input.approvalHost.append==="function") return requestInlineActionApproval(input);
    if (pending) return Promise.reject(new Error("Another action approval is already open."));
    if (!input || typeof input !== "object" ||
        typeof input.appId !== "string" || typeof input.actionId !== "string" ||
        typeof input.actionName !== "string" || typeof input.description !== "string" ||
        !input.actionInput || typeof input.actionInput !== "object" || Array.isArray(input.actionInput)) {
      return Promise.reject(new Error("The action approval request is invalid."));
    }
    let serialized;
    try { serialized = JSON.stringify(input.actionInput); } catch {
      return Promise.reject(new Error("The action details cannot be displayed safely."));
    }
    if (serialized.length > 8000) return Promise.reject(new Error("The action details are too large to approve."));
    title.textContent = input.actionName.slice(0, 100);
    description.textContent = input.description.slice(0, 500);
    details.textContent = JSON.stringify(input.actionInput, null, 2);
    status.textContent = "Review the exact action and its details. Nothing happens unless you confirm.";
    confirmButton.disabled = false;
    cancelButton.disabled = false;
    busy = false;
    const request = { appId: input.appId, actionId: input.actionId, actionInput: input.actionInput };
    return new Promise(resolve => {
      pending = { resolve, request };
      if (typeof dialog.showModal === "function") dialog.showModal();
      else { pending = null; resolve(null); }
    });
  };

  window.ASTRA.executeApprovedAction = async function executeApprovedAction(input) {
    if(!input||!input.plan||!Array.isArray(input.plan.steps)||input.plan.steps.length<1||input.plan.steps.length>5||
       input.plan.steps.some(step=>!step||typeof step.action!=="string"||!step.input||typeof step.input!=="object"||Array.isArray(step.input)))throw new Error("The exact action plan is invalid.");
    const approval=await requestInlineActionApproval(input);
    if(!approval)return null;
    if(!window.ASTRASupabase?.auth||!apiUrl)throw new Error("Sign in and connect to ASTRA before executing actions.");
    const {data,error}=await window.ASTRASupabase.auth.getSession();
    if(error||!data.session?.access_token)throw new Error("Your ASTRA session has expired. Sign in again.");
    const apiBase = apiUrl.replace(/\/+$/, "");
    const startedAt = Date.now() - 3000;
    const seen = new Set();
    let pollBusy = false;
    const publishProgress = async () => {
      if (pollBusy || typeof input.onProgress !== "function") return;
      pollBusy = true;
      try {
        const feed = await fetch(apiBase + "/operations/events?limit=30", {
          headers: { "Authorization": "Bearer " + data.session.access_token, "Accept": "application/json" },
          cache: "no-store"
        });
        if (!feed.ok) return;
        const payload = await feed.json().catch(() => ({}));
        for (const event of (Array.isArray(payload.events) ? payload.events : []).reverse()) {
          const createdAt = Date.parse(event.createdAt || "");
          if (!event.id || seen.has(event.id) || !Number.isFinite(createdAt) || createdAt < startedAt) continue;
          if (event.component !== "agent_runtime" || !["agent_plan_started","agent_plan_completed","agent_plan_failed"].includes(event.eventType)) continue;
          seen.add(event.id);
          try { input.onProgress(event); } catch {}
        }
      } catch {} finally { pollBusy = false; }
    };
    await publishProgress();
    const progressTimer = typeof window.setInterval === "function" ? window.setInterval(publishProgress, 1200) : null;
    try {
      const response=await fetch(apiBase+"/agent/execute",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+data.session.access_token},body:JSON.stringify({plan:input.plan,approvals:approval.approvals,message:typeof input.message==="string"?input.message.slice(0,8000):""})});
      const result=await response.json().catch(()=>({}));
      await publishProgress();
      if(!response.ok)throw new Error(result.error||"ASTRA could not execute the approved plan.");
      return result;
    } finally {
      if (progressTimer !== null) window.clearInterval(progressTimer);
      await publishProgress();
    }
  };
})();
