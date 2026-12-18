const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_SCOPES = Object.freeze(["openid","email","profile","https://www.googleapis.com/auth/gmail.readonly","https://www.googleapis.com/auth/calendar.readonly","https://www.googleapis.com/auth/gmail.compose","https://www.googleapis.com/auth/calendar.events"]);
function normalizeGoogleScope(scope){if(scope==="email")return"https://www.googleapis.com/auth/userinfo.email";if(scope==="profile")return"https://www.googleapis.com/auth/userinfo.profile";return scope;}
function hasApprovedGoogleScopes(scopeText){const granted=new Set(scopeText.split(/\s+/).filter(Boolean).map(normalizeGoogleScope));return GOOGLE_SCOPES.every(scope=>granted.has(normalizeGoogleScope(scope)))&&[...granted].every(scope=>GOOGLE_SCOPES.some(approved=>normalizeGoogleScope(approved)===scope));}
function toB64(bytes){let s="";for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function fromB64(s){if(typeof s!=="string"||!/^[A-Za-z0-9_-]+$/.test(s))throw Error("Invalid base64url.");return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));}
function required(v,n){if(typeof v!=="string"||v.length<32)throw Error(n+" is not configured securely.");return v;}
async function aesKey(v){const b=fromB64(required(v,"ASTRA_OAUTH_ENCRYPTION_KEY"));if(b.length!==32)throw Error("Encryption key must decode to 32 bytes.");return crypto.subtle.importKey("raw",b,"AES-GCM",false,["encrypt","decrypt"]);}
async function hmacKey(v){return crypto.subtle.importKey("raw",new TextEncoder().encode(required(v,"ASTRA_OAUTH_STATE_SECRET")),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);}
export async function createPkcePair(){const verifier=toB64(crypto.getRandomValues(new Uint8Array(32)));const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier));return{verifier,challenge:toB64(new Uint8Array(digest))};}
export async function encryptOAuthSecret(plaintext,keyValue){if(typeof plaintext!=="string"||!plaintext.length||plaintext.length>16000)throw Error("Invalid OAuth secret payload.");const key=await aesKey(keyValue);const iv=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(plaintext));return"v1."+toB64(iv)+"."+toB64(new Uint8Array(cipher));}
export async function decryptOAuthSecret(payload,keyValue){const p=typeof payload==="string"?payload.split("."):[];if(p.length!==3||p[0]!=="v1")throw Error("Malformed encrypted OAuth payload.");const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:fromB64(p[1])},await aesKey(keyValue),fromB64(p[2]));return new TextDecoder().decode(plain);}
export async function signOAuthState(payload,secret){const encoded=toB64(new TextEncoder().encode(JSON.stringify(payload)));const signature=await crypto.subtle.sign("HMAC",await hmacKey(secret),new TextEncoder().encode(encoded));return encoded+"."+toB64(new Uint8Array(signature));}
export async function verifyOAuthState(state,secret,now=Date.now()){if(typeof state!=="string"||state.length>2048)return null;const p=state.split(".");if(p.length!==2)return null;try{if(!await crypto.subtle.verify("HMAC",await hmacKey(secret),fromB64(p[1]),new TextEncoder().encode(p[0])))return null;const data=JSON.parse(new TextDecoder().decode(fromB64(p[0])));if(!data||typeof data.userId!=="string"||typeof data.nonce!=="string"||!Number.isSafeInteger(data.expiresAt)||data.expiresAt<=now||data.expiresAt>now+600000)return null;return data;}catch{return null;}}
export function buildGoogleAuthorizationUrl({clientId,redirectUri,state,codeChallenge}){if(!clientId||!redirectUri||!state||!codeChallenge)throw Error("Google OAuth configuration is incomplete.");const u=new URL(GOOGLE_AUTH_ENDPOINT);u.search=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:"code",scope:GOOGLE_SCOPES.join(" "),access_type:"offline",prompt:"consent",include_granted_scopes:"true",code_challenge:codeChallenge,code_challenge_method:"S256",state}).toString();return u.toString();}
export async function exchangeGoogleAuthorizationCode({code,verifier,clientId,clientSecret,redirectUri}){const response=await fetch(GOOGLE_TOKEN_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"},body:new URLSearchParams({code,code_verifier:verifier,client_id:clientId,client_secret:clientSecret,redirect_uri:redirectUri,grant_type:"authorization_code"})});const data=await response.json().catch(()=>({}));if(!response.ok){const e=new Error("Google authorization token endpoint rejected the exchange.");e.code=typeof data.error==="string"&&/^[a-z_]{2,48}$/.test(data.error)?data.error:"token_endpoint_error";throw e;}if(typeof data.access_token!=="string"||typeof data.refresh_token!=="string"){const e=new Error("Google did not return the required offline token response.");e.code="incomplete_token_response";throw e;}if(typeof data.scope!=="string"||!hasApprovedGoogleScopes(data.scope)){const e=new Error("Google returned an unapproved scope set.");e.code="scope_mismatch";throw e;}return{access_token:data.access_token,refresh_token:data.refresh_token,token_type:"Bearer",expires_in:Number.isFinite(data.expires_in)?Math.min(Math.max(data.expires_in,60),86400):3600,scope:data.scope};}
export async function fetchGoogleAccount(accessToken){const response=await fetch(GOOGLE_USERINFO_ENDPOINT,{headers:{Authorization:"Bearer "+accessToken,Accept:"application/json"}});if(!response.ok)throw Error("Google identity verification failed.");const user=await response.json();if(typeof user.sub!=="string"||typeof user.email!=="string"||user.email_verified!==true)throw Error("Google account email is not verified.");return{externalAccountId:user.sub,accountLabel:user.email};}
export const GOOGLE_OAUTH_SCOPES=[...GOOGLE_SCOPES];

export async function revokeGoogleToken(token) {
  if (typeof token !== "string" || token.length < 20 || token.length > 8192) {
    throw new Error("Invalid Google token for revocation.");
  }
  const response = await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ token })
  });
  if (!response.ok) throw new Error("Google token revocation could not be confirmed.");
  return true;
}

export async function refreshGoogleAccessToken({ refreshToken, clientId, clientSecret, fetchImpl = fetch }) {
  if (typeof refreshToken !== "string" || refreshToken.length < 20 || refreshToken.length > 2048 ||
      typeof clientId !== "string" || !clientId || typeof clientSecret !== "string" || !clientSecret) {
    throw new Error("Google refresh configuration or token is invalid.");
  }
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.access_token !== "string") {
    const error = new Error("Google access-token refresh failed.");
    error.code = typeof data.error === "string" ? data.error.slice(0, 64) : "refresh_failed";
    throw error;
  }
  return { access_token: data.access_token,
    expires_in: Number.isFinite(data.expires_in) ? Math.min(Math.max(data.expires_in, 60), 86400) : 3600,
    scope: typeof data.scope === "string" ? data.scope : null };
}
