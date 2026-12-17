// Google OAuth for the remote Worker: Google is the upstream identity provider and the
// Search Console token issuer. Our Worker is a confidential web client.

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export const READONLY_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const READWRITE_SCOPE = "https://www.googleapis.com/auth/webmasters";

export function writeToolsEnabled(env) {
  return env.GSC_ENABLE_WRITE_TOOLS === "1";
}

export function gscScope(env) {
  return writeToolsEnabled(env) ? READWRITE_SCOPE : READONLY_SCOPE;
}

export function callbackUrl(env) {
  return `${publicUrl(env)}/callback`;
}

export function publicUrl(env) {
  if (!env.PUBLIC_URL) {
    throw new Error("PUBLIC_URL is not set. Set it in wrangler.jsonc vars, e.g. https://gsc-mcp.example.com");
  }
  return env.PUBLIC_URL.replace(/\/+$/, "");
}

export function googleAuthorizeUrl(env, { state, codeChallenge }) {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  url.searchParams.set("redirect_uri", callbackUrl(env));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", `openid email ${gscScope(env)}`);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeGoogleCode(env, code, codeVerifier) {
  const tokens = await postToken({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    code,
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: callbackUrl(env)
  });
  if (!tokens.ok) {
    throw new Error(`Google token exchange failed (${tokens.status}): ${tokens.body.error ?? "unknown_error"}`);
  }
  return tokens.body;
}

// Returns { ok, status, body }. body.error === "invalid_grant" means the user revoked access
// or the refresh token expired (Testing-mode OAuth apps: after 7 days).
export async function refreshGoogleToken(env, refreshToken) {
  return postToken({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: "refresh_token"
  });
}

async function postToken(params) {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(params)
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

// The ID token comes straight from Google's token endpoint over TLS, so its claims can be
// read without verifying the signature (OpenID Connect Core 3.1.3.7, item 6).
export function readIdTokenClaims(idToken) {
  const payload = idToken?.split(".")[1];
  if (!payload) {
    throw new Error("Google did not return an ID token.");
  }
  const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0))));
}

export function grantedScopes(tokenResponse) {
  return (tokenResponse.scope ?? "").split(/\s+/).filter(Boolean);
}

export function expiresAt(tokenResponse) {
  return Date.now() + Number(tokenResponse.expires_in ?? 3600) * 1000;
}

export function parseList(raw) {
  return (raw ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function randomString(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return base64url(data);
}

export async function s256(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
