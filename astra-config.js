/* Public browser configuration for ASTRA. These values are safe to expose with RLS enabled. */
window.ASTRA_API_URL = "https://astralore-astra-api-preview.astralore.workers.dev";
window.ASTRA_SUPABASE_URL = "https://xkxcicsigqabogehftyf.supabase.co";
window.ASTRA_SUPABASE_ANON_KEY = "sb_publishable_7QxF_6stO4EcHcqYrKAHPg_hlKOA87p";

// Optional public GIPHY Web API beta key. Create a Web key in the GIPHY developer dashboard.
// Leave blank until a key is issued; GIF search is disabled gracefully without it.
window.ASTRA_GIPHY_API_KEY = window.ASTRA_GIPHY_API_KEY || "";
