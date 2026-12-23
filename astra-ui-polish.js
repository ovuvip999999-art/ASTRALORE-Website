/* ASTRA shared navigation and click feedback. */
(() => {
  "use strict";
  if (window.__ASTRA_SHARED_UI_POLISH__) return;
  window.__ASTRA_SHARED_UI_POLISH__ = true;

  const back = document.createElement("button");
  back.type = "button";
  back.className = "astra-global-back";
  back.setAttribute("aria-label", "Go back to previous page");
  back.title = "Back";
  back.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5m0 0 7-7m-7 7 7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const sidebar = document.getElementById("astraSidebar");
  const header = document.querySelector("body > header, body > .app-shell header, body > .shell header, .astra-main > .topbar");
  const mount = sidebar || header || document.body;
  mount.insertBefore(back, mount.firstChild);

  back.addEventListener("click", () => {
    const referrer = document.referrer;
    let sameOriginReferrer = false;
    try { sameOriginReferrer = !!referrer && new URL(referrer).origin === location.origin; } catch {}
    if (history.length > 1) {
      history.back();
    } else if (sameOriginReferrer) {
      location.assign(referrer);
    } else {
      location.assign("/");
    }
  });

  document.addEventListener("click", event => {
    const control = event.target.closest("button:not(:disabled),[role='button']:not([aria-disabled='true']),input[type='button']:not(:disabled),input[type='submit']:not(:disabled)");
    if (!control || control.matches(".astra-global-back")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    control.classList.remove("astra-ui-click-feedback");
    void control.offsetWidth;
    control.classList.add("astra-ui-click-feedback");
    window.setTimeout(() => control.classList.remove("astra-ui-click-feedback"), 260);
  }, true);
})();