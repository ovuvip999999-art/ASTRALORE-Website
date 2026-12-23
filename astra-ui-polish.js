/* ASTRA shared navigation and click feedback. */
(() => {
  "use strict";
  if (window.__ASTRA_SHARED_UI_POLISH__) return;
  window.__ASTRA_SHARED_UI_POLISH__ = true;

  const makeBack = (className = "astra-global-back") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.setAttribute("aria-label", "Go back");
    button.title = "Back";
    button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5m0 0 7-7m-7 7 7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return button;
  };

  const isAstraHome = !!document.getElementById("astraSidebar");
  // The ASTRA chat landing page is the home page: never show a permanent
  // back control in its sidebar. Other standalone pages retain page history.
  if (!isAstraHome) {
    const header = document.querySelector("body > header, body > .app-shell header, body > .shell header, .astra-main > .topbar");
    if (header) header.insertBefore(makeBack(), header.firstChild);
    else if (location.pathname !== "/" && !/index\.html?$/i.test(location.pathname)) document.body.insertBefore(makeBack(), document.body.firstChild);
    const pageBack = document.querySelector(".astra-global-back");
    pageBack?.addEventListener("click", () => {
      const referrer = document.referrer;
      let sameOriginReferrer = false;
      try { sameOriginReferrer = !!referrer && new URL(referrer).origin === location.origin; } catch {}
      if (history.length > 1) history.back();
      else if (sameOriginReferrer) location.assign(referrer);
      else location.assign("/");
    });
  }

  // Modal sub-pages (Settings, Connected Apps, Plugins, etc.) get their own
  // back button. Closing the top dialog reveals the page/dialog beneath it.
  const addDialogBack = dialog => {
    if (!(dialog instanceof HTMLDialogElement) || dialog.dataset.astraBackReady === "true") return;
    const button = makeBack("astra-dialog-back");
    const heading = dialog.querySelector(":scope > header, .settings-page-header, .memory-dialog-header, .astra-dialog-header");
    if (heading) heading.insertBefore(button, heading.firstChild);
    else dialog.insertBefore(button, dialog.firstChild);
    button.addEventListener("click", () => {
      if (dialog.open) dialog.close();
    });
    dialog.dataset.astraBackReady = "true";
  };
  const syncDialogBack = () => {
    document.querySelectorAll("dialog[open]").forEach(addDialogBack);
  };
  syncDialogBack();
  new MutationObserver(syncDialogBack).observe(document.body, {subtree:true,childList:true,attributes:true,attributeFilter:["open"]});
  document.addEventListener("click", event => {
    const control = event.target.closest("button:not(:disabled),[role='button']:not([aria-disabled='true']),input[type='button']:not(:disabled),input[type='submit']:not(:disabled)");
    if (!control || control.matches(".astra-global-back,.astra-dialog-back")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    control.classList.remove("astra-ui-click-feedback");
    void control.offsetWidth;
    control.classList.add("astra-ui-click-feedback");
    window.setTimeout(() => control.classList.remove("astra-ui-click-feedback"), 260);
  }, true);
})();