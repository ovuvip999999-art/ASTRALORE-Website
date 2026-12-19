/* Public browser configuration for ASTRA. These values are safe to expose with RLS enabled. */
window.ASTRA_API_URL = "https://astralore-astra-api-preview.astralore.workers.dev";
window.ASTRA_SUPABASE_URL = "https://xkxcicsigqabogehftyf.supabase.co";
window.ASTRA_SUPABASE_ANON_KEY = "sb_publishable_7QxF_6stO4EcHcqYrKAHPg_hlKOA87p";

/* Load the read-only Neural Core status panel after the page DOM is ready. */
(() => {
  const load = () => {
    if (document.querySelector('script[data-astra-diagnostics]')) return;
    const script = document.createElement("script");
    script.src = "astra-diagnostics.js?v=1.0";
    script.defer = true;
    script.dataset.astraDiagnostics = "true";
    document.head.appendChild(script);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load, { once: true });
  else load();
})();
