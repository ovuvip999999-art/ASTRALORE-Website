import test from "node:test";
import assert from "node:assert/strict";
import {buildGoogleAuthorizationUrl,createPkcePair,decryptOAuthSecret,encryptOAuthSecret,signOAuthState,verifyOAuthState,GOOGLE_OAUTH_SCOPES,exchangeGoogleAuthorizationCode} from "./google-oauth.mjs";
const stateSecret="test-state-secret-that-is-long-enough-for-hmac";
const encryptionKey="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
test("PKCE creates a verifier and S256 challenge",async()=>{const p=await createPkcePair();assert.match(p.verifier,/^[A-Za-z0-9_-]{40,}$/);assert.match(p.challenge,/^[A-Za-z0-9_-]{40,}$/);assert.notEqual(p.verifier,p.challenge);});
test("signed state expires and rejects tampering",async()=>{const now=Date.now();const payload={userId:"user-1",nonce:"random-nonce-value",expiresAt:now+300000};const state=await signOAuthState(payload,stateSecret);assert.deepEqual(await verifyOAuthState(state,stateSecret,now),payload);assert.equal(await verifyOAuthState(state+"x",stateSecret,now),null);assert.equal(await verifyOAuthState(state,stateSecret,now+400000),null);});
test("state rejects excessive lifetime",async()=>{const s=await signOAuthState({userId:"u",nonce:"n",expiresAt:Date.now()+3600000},stateSecret);assert.equal(await verifyOAuthState(s,stateSecret),null);});
test("AES-GCM encrypts and decrypts provider credentials",async()=>{const raw=JSON.stringify({access_token:"secret-a",refresh_token:"secret-r"});const enc=await encryptOAuthSecret(raw,encryptionKey);assert.notEqual(enc,raw);assert.equal(await decryptOAuthSecret(enc,encryptionKey),raw);await assert.rejects(()=>decryptOAuthSecret(enc,"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"));});
test("authorization URL requests only approved read-only scopes and PKCE",()=>{const u=new URL(buildGoogleAuthorizationUrl({clientId:"client",redirectUri:"https://api.example.test/oauth/google/callback",state:"signed",codeChallenge:"challenge"}));assert.equal(u.origin,"https://accounts.google.com");assert.equal(u.searchParams.get("code_challenge_method"),"S256");assert.equal(u.searchParams.get("response_type"),"code");const scopes=u.searchParams.get("scope").split(" ");assert.deepEqual(scopes,GOOGLE_OAUTH_SCOPES);assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.compose"));assert.ok(scopes.includes("https://www.googleapis.com/auth/calendar.events"));assert.ok(!scopes.some(s=>/\.(modify|send|insert|delete)$/.test(s)));});

test("token revocation helper rejects malformed input before network access",async()=>{
  const {revokeGoogleToken}=await import("./google-oauth.mjs");
  await assert.rejects(()=>revokeGoogleToken("short"),/Invalid Google token/);
});

test("refresh exchanges a stored refresh token without exposing it in the result",async()=>{
  const {refreshGoogleAccessToken}=await import("./google-oauth.mjs");
  let body;
  const result=await refreshGoogleAccessToken({
    refreshToken:"refresh-token-long-enough-123456789",clientId:"client-id",clientSecret:"client-secret",
    fetchImpl:async(_url,init)=>{body=new URLSearchParams(init.body);return new Response(JSON.stringify({access_token:"new-access-token",expires_in:3600,scope:"openid email"}),{status:200});}
  });
  assert.equal(body.get("grant_type"),"refresh_token");assert.equal(result.access_token,"new-access-token");
  assert.equal(result.scope,"openid email");assert.equal("refresh_token" in result,false);
});
test("refresh exposes a bounded provider error code for invalid grants",async()=>{
  const {refreshGoogleAccessToken}=await import("./google-oauth.mjs");
  await assert.rejects(()=>refreshGoogleAccessToken({
    refreshToken:"refresh-token-long-enough-123456789",clientId:"id",clientSecret:"secret",
    fetchImpl:async()=>new Response(JSON.stringify({error:"invalid_grant"}),{status:400})
  }),error=>error.code==="invalid_grant");
});

test("token exchange accepts Google's canonical userinfo scope aliases",async()=>{
  const granted=[ "openid","https://www.googleapis.com/auth/userinfo.email","https://www.googleapis.com/auth/userinfo.profile","https://www.googleapis.com/auth/gmail.readonly","https://www.googleapis.com/auth/calendar.readonly","https://www.googleapis.com/auth/gmail.compose","https://www.googleapis.com/auth/calendar.events" ].join(" ");
  const originalFetch=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({access_token:"access-token",refresh_token:"refresh-token-long-enough-123456789",scope:granted,expires_in:3600}),{status:200});try{const result=await exchangeGoogleAuthorizationCode({code:"authorization-code",verifier:"pkce-verifier",clientId:"client",clientSecret:"secret",redirectUri:"https://api.example.test/callback"});assert.equal(result.scope,granted);}finally{globalThis.fetch=originalFetch;}
});

test("token exchange rejects scopes that omit calendar read access",async()=>{
  const originalFetch=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({access_token:"access-token",refresh_token:"refresh-token-long-enough-123456789",scope:"openid email profile https://www.googleapis.com/auth/gmail.readonly"}),{status:200});try{await assert.rejects(()=>exchangeGoogleAuthorizationCode({code:"authorization-code",verifier:"pkce-verifier",clientId:"client",clientSecret:"secret",redirectUri:"https://api.example.test/callback"}),error=>error.code==="scope_mismatch");}finally{globalThis.fetch=originalFetch;}
});
