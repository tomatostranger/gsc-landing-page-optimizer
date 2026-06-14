import http from "node:http";
import { URL } from "node:url";
import { assertCredentials } from "./config.js";
import { loadTokens, saveTokens, tokenExpiresSoon } from "./tokens.js";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export async function runAuthFlow(config) {
  assertCredentials(config);

  const { server, port, codePromise } = await startLoopbackServer();
  const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
  const authUrl = buildAuthUrl(config, redirectUri);

  console.error("Open this URL in your browser, approve access, then return here:");
  console.error(authUrl);
  console.error("");
  console.error(`Waiting for callback on ${redirectUri} ...`);

  try {
    const code = await codePromise;
    const tokens = await exchangeCode(config, redirectUri, code);
    saveTokens(config.tokenPath, tokens);
    console.error(`Saved tokens to ${config.tokenPath}`);
  } finally {
    server.close();
  }
}

export async function getAccessToken(config) {
  assertCredentials(config);
  const tokens = loadTokens(config.tokenPath);
  if (!tokens) {
    throw new Error("No OAuth token file found. Run: npm run auth");
  }

  if (!tokenExpiresSoon(tokens) && tokens.access_token) {
    return tokens.access_token;
  }

  if (!tokens.refresh_token) {
    throw new Error("OAuth token file has no refresh_token. Re-run auth: npm run auth");
  }

  const refreshed = await refreshAccessToken(config, tokens.refresh_token);
  const nextTokens = {
    ...tokens,
    ...refreshed,
    refresh_token: refreshed.refresh_token ?? tokens.refresh_token
  };
  saveTokens(config.tokenPath, nextTokens);
  return nextTokens.access_token;
}

function buildAuthUrl(config, redirectUri) {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.scope);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

async function startLoopbackServer() {
  let resolveCode;
  let rejectCode;
  const codePromise = new Promise((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });

  const server = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      if (reqUrl.pathname !== "/oauth2callback") {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const error = reqUrl.searchParams.get("error");
      if (error) {
        rejectCode(new Error(`OAuth error: ${error}`));
        res.writeHead(400, { "content-type": "text/plain" });
        res.end("Authorization failed. You can close this tab.");
        return;
      }

      const code = reqUrl.searchParams.get("code");
      if (!code) {
        rejectCode(new Error("OAuth callback did not include a code."));
        res.writeHead(400, { "content-type": "text/plain" });
        res.end("Missing code. You can close this tab.");
        return;
      }

      resolveCode(code);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("Authorization complete. You can close this tab.");
    } catch (error) {
      rejectCode(error);
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("Authorization failed. You can close this tab.");
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    port: server.address().port,
    codePromise
  };
}

async function exchangeCode(config, redirectUri, code) {
  return postTokenRequest({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    grant_type: "authorization_code",
    redirect_uri: redirectUri
  });
}

async function refreshAccessToken(config, refreshToken) {
  return postTokenRequest({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token"
  });
}

async function postTokenRequest(params) {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(params)
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Google OAuth token request failed (${response.status}): ${JSON.stringify(body)}`);
  }

  return {
    ...body,
    expiry_date: body.expires_in ? Date.now() + Number(body.expires_in) * 1000 : undefined
  };
}
