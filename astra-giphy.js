/* Optional client-side GIPHY integration for ASTRA reactions. GIPHY requires search calls from the client. */
(() => {
  "use strict";
  const API_KEY = typeof window.ASTRA_GIPHY_API_KEY === "string" ? window.ASTRA_GIPHY_API_KEY.trim() : "";
  const recentCalls = [];
  const MAX_CALLS_PER_HOUR = 20;

  async function searchExactTerm(term) {
    if (!API_KEY || typeof term !== "string") return null;
    const query = term.trim().slice(0, 50);
    if (!query) return null;
    const now = Date.now();
    while (recentCalls.length && now - recentCalls[0] > 60 * 60 * 1000) recentCalls.shift();
    if (recentCalls.length >= MAX_CALLS_PER_HOUR) return null;
    recentCalls.push(now);

    const params = new URLSearchParams({ api_key: API_KEY, q: query, rating: "g", limit: "5", lang: "en", bundle: "messaging_non_clips" });
    const response = await fetch("https://api.giphy.com/v1/gifs/search?" + params.toString(), {
      method: "GET", mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer"
    });
    if (!response.ok) return null;
    const payload = await response.json();
    if (payload?.meta?.status !== 200 || !Array.isArray(payload.data)) return null;
    const item = payload.data.find(gif => {
      if (String(gif?.rating || "").toLowerCase() !== "g") return false;
      const media = gif?.images?.fixed_height?.url || gif?.images?.downsized_medium?.url;
      if (typeof media !== "string") return false;
      try {
        const url = new URL(media);
        return url.protocol === "https:" && (url.hostname === "giphy.com" || url.hostname.endsWith(".giphy.com"));
      } catch { return false; }
    });
    if (!item) return null;
    return {
      url: item.images.fixed_height?.url || item.images.downsized_medium?.url,
      title: typeof item.title === "string" ? item.title.slice(0, 100) : ""
    };
  }
  window.ASTRAGiphy = Object.freeze({ searchExactTerm });
})();
