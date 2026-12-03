/* Safe preview configuration.
 * Cloud memory/auth is disabled here so this preview cannot touch the production Supabase project.
 * Device-local ASTRA memory remains available.
 */
window.ASTRA_AUTH_MODE = "local";
window.ASTRA_API_URL = "https://astralore-astra-api-preview.astralore.workers.dev";
window.ASTRA_SUPABASE_URL = "";
window.ASTRA_SUPABASE_ANON_KEY = "";
