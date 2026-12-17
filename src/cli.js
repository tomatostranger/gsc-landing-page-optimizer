#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { serveMcp } from "./mcp-server.js";
import { getAccessToken, runAuthFlow } from "./oauth.js";

async function main() {
  const command = process.argv[2] ?? "serve";
  const config = loadConfig();

  if (command === "auth") {
    await runAuthFlow(config);
    return;
  }

  if (command === "serve") {
    config.getAccessToken = () => getAccessToken(config);
    await serveMcp(config);
    return;
  }

  if (command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

function printHelp() {
  console.log(`Usage:
  node src/cli.js auth   Run Google OAuth and save a local token
  node src/cli.js serve  Start the MCP stdio server

Environment:
  GSC_CREDENTIALS_PATH        Path to OAuth client JSON from Google Cloud
  GSC_OAUTH_CLIENT_ID         OAuth client id, alternative to GSC_CREDENTIALS_PATH
  GSC_OAUTH_CLIENT_SECRET     OAuth client secret, alternative to GSC_CREDENTIALS_PATH
  GSC_TOKEN_PATH              Token path, defaults to ~/.config/google-search-console-mcp/tokens.json
  GSC_ALLOWED_SITES           Optional comma-separated allowlist of exact Search Console property URLs
  GSC_ENABLE_WRITE_TOOLS=1    Expose sitemap submit tool and request write OAuth scope
`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
