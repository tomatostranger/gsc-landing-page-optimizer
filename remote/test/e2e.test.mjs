// End-to-end test: bundles the Worker with wrangler, runs it in workerd (Miniflare) and walks
// the whole connector flow with Google mocked: register, consent, Google sign-in, token,
// MCP calls, refresh, and Google revocation.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BASE = "http://localhost:8787";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

const google = { tokenCalls: [], apiCalls: [], refreshMode: "ok", nextAccess: 1 };

function fakeIdToken(claims) {
  const enc = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${enc({ alg: "none" })}.${enc(claims)}.sig`;
}

async function mockGoogle(request) {
  const url = new URL(request.url);
  if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
    const form = new URLSearchParams(await request.text());
    google.tokenCalls.push(Object.fromEntries(form));
    if (form.get("grant_type") === "authorization_code") {
      return Response.json({
        access_token: `goog-access-${google.nextAccess++}`,
        refresh_token: "goog-refresh-1",
        expires_in: 3599,
        scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/webmasters.readonly",
        id_token: fakeIdToken({ sub: "123", email: google.email ?? "owner@example.com", email_verified: true })
      });
    }
    if (google.refreshMode === "revoked") {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    return Response.json({ access_token: `goog-access-${google.nextAccess++}`, expires_in: 3599 });
  }
  if (url.host === "www.googleapis.com") {
    google.apiCalls.push({ url: url.toString(), auth: request.headers.get("authorization") });
    return Response.json({ siteEntry: [{ siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" }, { siteUrl: "https://other.example/", permissionLevel: "siteFullUser" }] });
  }
  return new Response(`unexpected outbound ${url}`, { status: 599 });
}

let mf;

async function start(vars) {
  const outdir = mkdtempSync(path.join(tmpdir(), "gsc-mcp-build-"));
  execFileSync("npx", ["wrangler", "deploy", "--dry-run", "--outdir", outdir], { cwd: root, stdio: "ignore", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  return new Miniflare(convertV4MiniflareOptions({
    workers: [
      {
        name: "gsc-mcp",
        modules: true,
        scriptPath: path.join(outdir, "index.js"),
        modulesRoot: outdir,
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["global_fetch_strictly_public"],
        kvNamespaces: ["OAUTH_KV"],
        bindings: {
          PUBLIC_URL: BASE,
          GOOGLE_CLIENT_ID: "client-id",
          GOOGLE_CLIENT_SECRET: "client-secret",
          ALLOWED_GOOGLE_EMAILS: "owner@example.com",
          GSC_ALLOWED_SITES: "sc-domain:example.com",
          GSC_ENABLE_WRITE_TOOLS: "0",
          ...vars
        },
        outboundService: mockGoogle
      }
    ]
  }));
}

before(async () => {
  mf = await start({});
});
after(async () => {
  await mf?.dispose();
});

const fetchW = (pathname, init = {}) => mf.dispatchFetch(`${BASE}${pathname}`, { redirect: "manual", ...init });

function cookiesFrom(response, jar = new Map()) {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const index = pair.indexOf("=");
    jar.set(pair.slice(0, index), pair.slice(index + 1));
  }
  return jar;
}
const cookieHeader = (jar) => [...jar].map(([key, value]) => `${key}=${value}`).join("; ");

async function pkce() {
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
  return { verifier, challenge };
}

async function connect() {
  const reg = await fetchW("/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] })
  });
  assert.equal(reg.status, 201, await reg.clone().text());
  const client = await reg.json();

  const { verifier, challenge } = await pkce();
  const query = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, state: "client-state", code_challenge: challenge, code_challenge_method: "S256", resource: `${BASE}/mcp` });
  const consent = await fetchW(`/authorize?${query}`);
  assert.equal(consent.status, 200);
  const page = await consent.text();
  assert.match(page, /Allow <strong>Claude<\/strong>/);
  assert.match(page, /claude\.ai/);
  const handle = page.match(/name="handle" value="([^"]+)"/)[1];
  const jar = cookiesFrom(consent);

  const approve = await fetchW("/authorize", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader(jar) },
    body: new URLSearchParams({ handle, decision: "approve" })
  });
  assert.equal(approve.status, 302);
  const googleUrl = new URL(approve.headers.get("location"));
  assert.equal(googleUrl.host, "accounts.google.com");
  assert.equal(googleUrl.searchParams.get("redirect_uri"), `${BASE}/callback`);
  assert.match(googleUrl.searchParams.get("scope"), /webmasters\.readonly/);
  assert.equal(googleUrl.searchParams.get("access_type"), "offline");
  cookiesFrom(approve, jar);

  const callback = await fetchW(`/callback?${new URLSearchParams({ state: googleUrl.searchParams.get("state"), code: "google-code" })}`, { headers: { cookie: cookieHeader(jar) } });
  assert.equal(callback.status, 302, await callback.clone().text());
  const back = new URL(callback.headers.get("location"));
  return { client, verifier, back };
}

async function exchange(client, verifier, back) {
  assert.equal(`${back.origin}${back.pathname}`, REDIRECT);
  assert.equal(back.searchParams.get("state"), "client-state");
  const token = await fetchW("/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code"), code_verifier: verifier, client_id: client.client_id, redirect_uri: REDIRECT, resource: `${BASE}/mcp` })
  });
  assert.equal(token.status, 200, await token.clone().text());
  return token.json();
}

const rpc = (accessToken, message) =>
  fetchW("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(message)
  });

test("discovery: 401 challenge points at protected resource metadata", async () => {
  const response = await fetchW("/mcp", { method: "POST", body: "{}" });
  assert.equal(response.status, 401);
  assert.match(response.headers.get("www-authenticate"), /resource_metadata="http:\/\/localhost:8787\/\.well-known\/oauth-protected-resource\/mcp"/);
  const prm = await (await fetchW("/.well-known/oauth-protected-resource/mcp")).json();
  assert.equal(prm.resource, `${BASE}/mcp`);
  const as = await (await fetchW("/.well-known/oauth-authorization-server")).json();
  assert.equal(as.registration_endpoint, `${BASE}/register`);
  assert.equal(as.authorization_endpoint, `${BASE}/authorize`);
  assert.notEqual(as.client_id_metadata_document_supported, true, "clients must use /register");
});

test("full connect, MCP calls, refresh and Google revocation", async () => {
  const { client, verifier, back } = await connect();
  const codeExchange = google.tokenCalls.at(-1);
  assert.equal(codeExchange.grant_type, "authorization_code");
  assert.ok(codeExchange.code_verifier, "PKCE verifier sent to Google");

  const tokens = await exchange(client, verifier, back);
  assert.ok(tokens.refresh_token);
  assert.ok(tokens.expires_in <= 3599 && tokens.expires_in > 3000, `access TTL follows Google's: ${tokens.expires_in}`);

  const init = await (await rpc(tokens.access_token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");

  const note = await rpc(tokens.access_token, { jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(note.status, 202);

  const list = await (await rpc(tokens.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  const names = list.result.tools.map((tool) => tool.name);
  assert.deepEqual(names, ["gsc_list_sites", "gsc_search_analytics", "gsc_url_inspect", "gsc_list_sitemaps", "gsc_get_sitemap"]);

  const sites = await (await rpc(tokens.access_token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "gsc_list_sites", arguments: {} } })).json();
  const listed = JSON.parse(sites.result.content[0].text);
  assert.deepEqual(listed.siteEntry.map((site) => site.siteUrl), ["sc-domain:example.com"], "GSC_ALLOWED_SITES filters properties");
  assert.equal(google.apiCalls.at(-1).auth, "Bearer goog-access-1");

  const blocked = await (await rpc(tokens.access_token, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "gsc_list_sitemaps", arguments: { siteUrl: "https://other.example/" } } })).json();
  assert.equal(blocked.result.isError, true);

  const get = await fetchW("/mcp", { headers: { authorization: `Bearer ${tokens.access_token}` } });
  assert.equal(get.status, 405);

  // Refresh: ours rotates and Google's is refreshed with it.
  const refreshed = await (await fetchW("/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id }) })).json();
  assert.ok(refreshed.access_token);
  assert.equal(google.tokenCalls.at(-1).grant_type, "refresh_token");
  assert.equal(google.tokenCalls.at(-1).refresh_token, "goog-refresh-1");
  await rpc(refreshed.access_token, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "gsc_list_sites", arguments: {} } });
  assert.equal(google.apiCalls.at(-1).auth, "Bearer goog-access-2");

  // Google revoked: our refresh fails with invalid_grant so the client signs in again.
  google.refreshMode = "revoked";
  const dead = await fetchW("/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshed.refresh_token, client_id: client.client_id }) });
  assert.equal(dead.status, 400);
  assert.equal((await dead.json()).error, "invalid_grant");
  google.refreshMode = "ok";
});

test("a Google account outside ALLOWED_GOOGLE_EMAILS is turned away", async () => {
  google.email = "stranger@example.com";
  try {
    const { back } = await connect();
    assert.equal(back.searchParams.get("error"), "access_denied");
    assert.equal(back.searchParams.get("code"), null);
  } finally {
    delete google.email;
  }
});

test("deny on the consent page returns access_denied without visiting Google", async () => {
  const reg = await (await fetchW("/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) })).json();
  const { challenge } = await pkce();
  const consent = await fetchW(`/authorize?${new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, state: "s", code_challenge: challenge, code_challenge_method: "S256" })}`);
  const handle = (await consent.text()).match(/name="handle" value="([^"]+)"/)[1];
  const deny = await fetchW("/authorize", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader(cookiesFrom(consent)) }, body: new URLSearchParams({ handle, decision: "deny" }) });
  assert.equal(deny.status, 302);
  assert.equal(new URL(deny.headers.get("location")).searchParams.get("error"), "access_denied");
});
