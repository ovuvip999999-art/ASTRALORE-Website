import {
  getVerifiedSupabaseSessionId,
  handleCommunityConsentApiRequest
} from "./community-compute/consent-api.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://feature-astra-nadi-consent-preview.astralore-aeb.pages.dev",
  "http://localhost:5500",
  "http://127.0.0.1:5500"
]);

function response(body, status, origin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff"
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    headers.set("Vary", "Origin");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!["/community-consent/status", "/community-consent/issue", "/community-consent/revoke"].includes(url.pathname)) {
      return response({ error: "Not found." }, 404);
    }

    const origin = request.headers.get("Origin") || "";
    if (!ALLOWED_ORIGINS.has(origin)) return response({ error: "Origin not allowed." }, 403);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "600",
          "Vary": "Origin"
        }
      });
    }
    if (!["GET", "POST"].includes(request.method)) {
      return response({ error: "Method not allowed." }, 405, origin);
    }

    const authorization = request.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) {
      return response({ error: "Sign in to manage community consent." }, 401, origin);
    }

    let user;
    try {
      const baseUrl = String(env?.SUPABASE_URL || "").replace(/\/+$/, "");
      const publicKey = env?.SUPABASE_ANON_KEY;
      if (!baseUrl || typeof publicKey !== "string" || !publicKey) {
        return response({ error: "Development authentication is not configured." }, 503, origin);
      }
      const authResponse = await fetch(baseUrl + "/auth/v1/user", {
        headers: { apikey: publicKey, Authorization: authorization },
        cache: "no-store"
      });
      if (!authResponse.ok) return response({ error: "Your ASTRA session is invalid or expired." }, 401, origin);
      user = await authResponse.json();
    } catch {
      return response({ error: "Account verification is temporarily unavailable." }, 503, origin);
    }

    if (!user || typeof user.id !== "string") {
      return response({ error: "Your ASTRA session is invalid or expired." }, 401, origin);
    }
    const sessionId = getVerifiedSupabaseSessionId(authorization, user.id, {
      supabaseUrl: env.SUPABASE_URL
    });
    if (!sessionId) return response({ error: "The active ASTRA session could not be verified." }, 401, origin);

    try {
      const result = await handleCommunityConsentApiRequest({ request, env, user, sessionId });
      const headers = new Headers(result.headers);
      headers.set("Content-Type", "application/json; charset=utf-8");
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
      headers.set("Vary", "Origin");
      return new Response(JSON.stringify(result.body), { status: result.status, headers });
    } catch {
      return response({ error: "Consent preview is temporarily unavailable." }, 503, origin);
    }
  }
};
