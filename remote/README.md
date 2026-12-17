# Remote GSC MCP connector (Cloudflare Workers)

The same Search Console tools as the local server, served as a **remote MCP server** that Claude (or any MCP client that supports OAuth) can add by URL as a custom connector. Each person signs in with their own Google account; nobody copies tokens around.

```
Claude ──MCP (Streamable HTTP, Bearer token)──▶ Worker /mcp ──Google token──▶ Search Console API
   │                                              ▲
   └──OAuth 2.1 (DCR or CIMD, PKCE)──▶ /authorize ─┴─▶ Google sign-in ─▶ /callback
```

## How it works

- **Transport:** stateless MCP Streamable HTTP at `/mcp`. Each POST carries JSON-RPC and gets a JSON reply. No sessions or server push, so no Durable Objects; GET returns 405.
- **Auth:** the Worker is the OAuth 2.1 authorization server for MCP clients, built on [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider). Clients register themselves (Dynamic Client Registration or Client ID Metadata Documents) and use PKCE. Discovery follows the MCP spec: a 401 from `/mcp` points at `/.well-known/oauth-protected-resource/mcp`.
- **Google sign-in:** `/authorize` shows a consent page naming the client and where access goes, then sends the user to Google (scopes `openid email webmasters.readonly`, with PKCE and offline access). `/callback` checks the Google account against `ALLOWED_GOOGLE_EMAILS` and that Search Console access was granted, then finishes the authorization.
- **Token storage:** the user's Google tokens live in the grant's `props`, which the library stores in KV encrypted with a key derived from our token (KV alone reveals nothing). Our access token lives exactly as long as the Google access token inside it; when the client refreshes ours, the Worker refreshes Google's. If Google says the refresh token is revoked or expired, the grant is revoked and the client is asked to connect again.
- **Shared code:** tools and Search Console calls come from `../src` (`tools.js`, `google-search-console.js`, `mcp-protocol.js`), so the local and remote servers stay identical.

## Setup

You need a Cloudflare account and a Google Cloud project.

### 1. Google Cloud OAuth client

1. In Google Cloud Console, enable the **Google Search Console API**.
2. Configure the **OAuth consent screen** (Google Auth Platform): user type External, add the scopes `openid`, `.../auth/userinfo.email` and `.../auth/webmasters.readonly`, and add your own Google account as a test user.
3. Create an **OAuth client ID** of type **Web application** with this authorized redirect URI:

   ```text
   https://<your-worker-host>/callback
   ```

About the publishing status: while the app is in **Testing**, Google expires refresh tokens after 7 days, so you will reconnect in Claude about once a week. Switching the app to **In production** removes that limit. Search Console scopes are sensitive scopes, so until Google verifies the app, sign-in shows an "unverified app" warning and is capped at 100 users. That is fine for personal or team use; verification is only needed for a public listing.

### 2. Configure the Worker

```bash
cd remote
npm install
npx wrangler kv namespace create OAUTH_KV   # paste the id into wrangler.jsonc
```

In `wrangler.jsonc` set:

- `PUBLIC_URL`: the Worker's public origin. It is set to `https://gsc.adsmcp.com`, served through the `routes` custom domain, which needs the adsmcp.com zone in the same Cloudflare account. The Google redirect URI is then `https://gsc.adsmcp.com/callback`. To use a workers.dev address instead, remove `routes` and set `PUBLIC_URL` to it.
- `ALLOWED_GOOGLE_EMAILS`: the Google accounts allowed to connect (comma-separated). Leave empty only if your Google OAuth app itself limits who can sign in.
- `GSC_ALLOWED_SITES` (optional): exact Search Console properties to expose.
- `GSC_ENABLE_WRITE_TOOLS` (optional): `"1"` adds `gsc_submit_sitemap` and asks Google for the read-write scope.

Secrets:

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put CONSENT_SECRET   # optional, 32+ random chars: remembers consent for 30 days
```

### 3. Deploy

```bash
npm run deploy
```

### 4. Add it to Claude

In Claude, open Settings › Connectors › Add custom connector and enter:

```text
https://<your-worker-host>/mcp
```

Click Connect, approve the consent page, then sign in with Google.

## Local development and tests

```bash
cp .dev.vars.example .dev.vars   # fill in a Google client whose redirect URI is http://localhost:8787/callback
npm run dev                      # http://localhost:8787/mcp, try it with the MCP Inspector
npm test                         # end-to-end test in workerd with Google mocked
```

The test bundles the Worker with Wrangler, runs it in Miniflare, and walks the whole flow: discovery, client registration, consent, Google sign-in, token exchange, MCP calls, refresh, Google revocation, a disallowed Google account, and Deny.
