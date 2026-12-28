import test from "node:test";
import assert from "node:assert/strict";
import consentWorker from "./community-consent-preview-worker.js";

const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "33333333-3333-4333-8333-333333333333";
const ORIGIN = "https://feature-astra-nadi-consent-preview.astralore-aeb.pages.dev";
const ENV = {
  SUPABASE_URL: "https://xkxcicsigqabogehftyf.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_dev_placeholder",
  ASTRA_CONSENT_ALLOWED_ORIGIN: ORIGIN
};

function jwt(overrides = {}) {
  const encode = value => btoa(JSON.stringify(value)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
  const payload = {
    sub: USER,
    session_id: SESSION,
    aud: "authenticated",
    iss: ENV.SUPABASE_URL + "/auth/v1",
    exp: Math.floor(Date.now() / 1000) + 300,
    ...overrides
  };
  return encode({ alg: "HS256", typ: "JWT" }) + "." + encode(payload) + ".signature";
}

test("isolated consent Worker rejects unapproved origins before authentication", async () => {
  const response = await consentWorker.fetch(new Request("https://worker.example/community-consent/status", {
    headers: { Origin: "https://unapproved.example" }
  }), ENV);
  assert.equal(response.status, 403);
});

test("isolated consent Worker requires a bearer token", async () => {
  const response = await consentWorker.fetch(new Request("https://worker.example/community-consent/status", {
    headers: { Origin: ORIGIN }
  }), ENV);
  assert.equal(response.status, 401);
});

test("isolated consent Worker verifies session with Supabase and keeps dispatch disabled", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let authUrl = "";
  globalThis.fetch = async url => {
    authUrl = String(url);
    return new Response(JSON.stringify({ id: USER }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });
  };

  const response = await consentWorker.fetch(new Request("https://worker.example/community-consent/status", {
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + jwt()
    }
  }), ENV);
  const body = await response.json();
  assert.equal(authUrl, ENV.SUPABASE_URL + "/auth/v1/user");
  assert.equal(response.status, 200);
  assert.equal(body.consentUiEnabled, false);
  assert.equal(body.available, false);
  assert.equal(body.communityDispatchEnabled, false);
  assert.equal(response.headers.get("Cache-Control"), "no-store, private");
});

test("isolated consent Worker rejects an expired JWT after Auth verification", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(JSON.stringify({ id: USER }), { status: 200 });

  const response = await consentWorker.fetch(new Request("https://worker.example/community-consent/status", {
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + jwt({ exp: 1 })
    }
  }), ENV);
  assert.equal(response.status, 401);
});
