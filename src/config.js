import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const READONLY_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const READWRITE_SCOPE = "https://www.googleapis.com/auth/webmasters";

export function expandHome(filePath) {
  if (!filePath) {
    return filePath;
  }
  if (filePath === "~") {
    return os.homedir();
  }
  if (filePath.startsWith("~/")) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

export function defaultConfigDir() {
  return path.join(os.homedir(), ".config", "google-search-console-mcp");
}

export function defaultTokenPath() {
  return path.join(defaultConfigDir(), "tokens.json");
}

export function loadJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function parseAllowedSites(raw) {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((site) => site.trim())
    .filter(Boolean);
}

function readGoogleCredentials(credentialsPath) {
  if (credentialsPath) {
    const credentials = loadJsonFile(credentialsPath);
    const app = credentials.installed ?? credentials.web ?? credentials;
    return {
      clientId: app.client_id,
      clientSecret: app.client_secret
    };
  }

  return {};
}

export function loadConfig(env = process.env) {
  const enableWriteTools = env.GSC_ENABLE_WRITE_TOOLS === "1";

  return {
    clientId: env.GSC_OAUTH_CLIENT_ID,
    clientSecret: env.GSC_OAUTH_CLIENT_SECRET,
    credentialsPath: expandHome(env.GSC_CREDENTIALS_PATH),
    tokenPath: expandHome(env.GSC_TOKEN_PATH) || defaultTokenPath(),
    allowedSites: parseAllowedSites(env.GSC_ALLOWED_SITES),
    enableWriteTools,
    scope: enableWriteTools ? READWRITE_SCOPE : READONLY_SCOPE
  };
}

export function assertCredentials(config) {
  if ((!config.clientId || !config.clientSecret) && config.credentialsPath) {
    let credentials;
    try {
      credentials = readGoogleCredentials(config.credentialsPath);
    } catch (error) {
      throw new Error(`Could not read GSC_CREDENTIALS_PATH. Check that the file exists and is readable: ${error.code ?? error.message}`);
    }
    config.clientId = credentials.clientId;
    config.clientSecret = credentials.clientSecret;
  }

  if (!config.clientId || !config.clientSecret) {
    throw new Error(
      "Missing Google OAuth credentials. Set GSC_CREDENTIALS_PATH or GSC_OAUTH_CLIENT_ID and GSC_OAUTH_CLIENT_SECRET."
    );
  }
}

export function isSiteAllowed(config, siteUrl) {
  return config.allowedSites.length === 0 || config.allowedSites.includes(siteUrl);
}

export function assertSiteAllowed(config, siteUrl) {
  if (!isSiteAllowed(config, siteUrl)) {
    throw new Error(`Site is not allowed by GSC_ALLOWED_SITES: ${siteUrl}`);
  }
}
