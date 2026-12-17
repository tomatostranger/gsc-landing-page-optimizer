# GSC Landing Page Optimizer MCP

A local-first Google Search Console (GSC) MCP server for finding landing page optimization opportunities from first-party search data.

The implementation intentionally avoids runtime npm dependencies. It speaks MCP over stdio with newline-delimited JSON-RPC, uses Node's built-in `fetch`, and stores OAuth tokens on your machine.

Use it to let an AI agent inspect Search Console query/page performance, identify pages with high impressions and low CTR, inspect indexing signals, and build landing page optimization workflows without sending OAuth tokens to a hosted third-party connector.

## Local or remote

- **Local (stdio):** the setup below. Tokens stay in a file on your machine.
- **Remote connector:** [`remote/`](remote/README.md) runs the same tools on Cloudflare Workers with MCP Streamable HTTP and Google sign-in over OAuth, so you can add it to Claude by URL as a custom connector.

## Tools

Read-only by default:

- `gsc_list_sites`
- `gsc_search_analytics`
- `gsc_url_inspect`
- `gsc_list_sitemaps`
- `gsc_get_sitemap`

Optional write tool:

- `gsc_submit_sitemap`

`gsc_submit_sitemap` is exposed only when `GSC_ENABLE_WRITE_TOOLS=1`.

## Setup

1. Create a Google Cloud OAuth client.

   - Enable the Google Search Console API in the Google Cloud project.
   - Create an OAuth client for a desktop app.
   - Download the client JSON.

2. Run local OAuth.

   ```bash
   cd /path/to/google-search-console-mcp
   GSC_CREDENTIALS_PATH=/path/to/oauth-client.json npm run auth
   ```

   The command prints a Google authorization URL and waits on a localhost callback.
   Open the URL in your browser, approve access, and the token is saved to:

   ```text
   ~/.config/google-search-console-mcp/tokens.json
   ```

3. Configure your MCP host.

   Example:

   ```json
   {
     "mcpServers": {
       "google-search-console": {
         "command": "node",
         "args": [
           "/path/to/google-search-console-mcp/src/cli.js",
           "serve"
         ],
         "env": {
           "GSC_CREDENTIALS_PATH": "/path/to/oauth-client.json",
           "GSC_ALLOWED_SITES": "https://www.example.com/,sc-domain:example.com"
         }
       }
     }
   }
   ```

## Security Defaults

- Uses `https://www.googleapis.com/auth/webmasters.readonly` by default.
- Does not send telemetry.
- Keeps OAuth tokens in a local file with mode `0600`.
- Supports `GSC_ALLOWED_SITES` as an exact property allowlist.
- Does not expose write tools unless `GSC_ENABLE_WRITE_TOOLS=1`.
- Ignores local credential folders such as `secret/` and `.secrets/`.

Before publishing a fork or repository, verify that you did not commit:

- Google OAuth client JSON files
- `tokens.json`
- `.env`
- local MCP host config with personal paths
- OS metadata files such as `.DS_Store`

If a token is exposed, revoke the app authorization from your Google account and run auth again.

For write mode, re-run auth with:

```bash
GSC_ENABLE_WRITE_TOOLS=1 GSC_CREDENTIALS_PATH=/path/to/oauth-client.json npm run auth
```

Then start the MCP server with the same `GSC_ENABLE_WRITE_TOOLS=1` setting.

## Search Analytics Example

```json
{
  "siteUrl": "https://www.example.com/",
  "startDate": "2026-06-01",
  "endDate": "2026-06-07",
  "dimensions": ["query", "page"],
  "type": "web",
  "rowLimit": 100
}
```

## Notes

Search Console property names must match Google's API exactly. Domain properties look like `sc-domain:example.com`; URL-prefix properties usually include protocol and trailing slash, for example `https://www.example.com/`.
