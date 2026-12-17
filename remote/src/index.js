// Remote Google Search Console MCP server on Cloudflare Workers.
//
//   /mcp                          MCP Streamable HTTP endpoint (needs a bearer token)
//   /authorize, /callback         consent page and Google sign-in (src/auth.js)
//   /token, /register             OAuth token and dynamic client registration (the library)
//   /.well-known/...              OAuth discovery metadata (the library)
import { OAuthError, OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { authHandler } from "./auth.js";
import { expiresAt, publicUrl, refreshGoogleToken } from "./google.js";
import { mcpHandler } from "./mcp-http.js";

const DAY = 24 * 60 * 60;

let provider;
let providerUrl;

function getProvider(env) {
  const base = publicUrl(env);
  if (!provider || providerUrl !== base) {
    providerUrl = base;
    provider = new OAuthProvider({
      apiRoute: "/mcp",
      apiHandler: mcpHandler,
      defaultHandler: authHandler,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      // Client ID Metadata Documents are off: the live Worker could not fetch Claude's document
      // from claude.ai, so clients register through /register (dynamic client registration).
      clientIdMetadataDocumentEnabled: false,
      resourceMetadata: {
        resource: `${base}/mcp`,
        authorization_servers: [base],
        bearer_methods_supported: ["header"],
        resource_name: "Google Search Console MCP"
      },
      // A connection lasts while it is used: each refresh pushes expiry 30 days out. It ends
      // earlier if Google's refresh token stops working (see tokenExchangeCallback).
      refreshTokenTTL: 30 * DAY,
      refreshTokenIdleTTL: 30 * DAY,
      tokenExchangeCallback
    });
  }
  return provider;
}

// Keeps the Google token in step with ours: our access token lives exactly as long as the
// Google access token inside it, and refreshing ours refreshes Google's.
async function tokenExchangeCallback({ grantType, props, env }) {
  if (grantType === "authorization_code") {
    return {
      accessTokenProps: accessProps(props),
      accessTokenTTL: secondsLeft(props.googleExpiresAt)
    };
  }

  if (grantType === "refresh_token") {
    const refreshed = await refreshGoogleToken(env, props.googleRefreshToken);
    if (refreshed.body?.error === "invalid_grant") {
      // Revoked at Google, or expired (OAuth apps in Testing mode: 7 days). Revoke our grant
      // so the client signs in again instead of retrying forever.
      throw new OAuthError("invalid_grant", { description: "Google access was revoked or expired. Connect again." });
    }
    if (!refreshed.ok) {
      throw new OAuthError("temporarily_unavailable", { description: "Google sign-in is unavailable. Try again shortly.", statusCode: 503 });
    }
    const newProps = {
      ...props,
      googleAccessToken: refreshed.body.access_token,
      googleRefreshToken: refreshed.body.refresh_token ?? props.googleRefreshToken,
      googleExpiresAt: expiresAt(refreshed.body)
    };
    return {
      newProps,
      accessTokenProps: accessProps(newProps),
      accessTokenTTL: secondsLeft(newProps.googleExpiresAt)
    };
  }
}

// The access token only needs the Google access token; the refresh token stays on the grant.
function accessProps(props) {
  const { googleRefreshToken, ...rest } = props;
  return rest;
}

function secondsLeft(expiry) {
  const seconds = Math.floor((Number(expiry) - Date.now()) / 1000) - 60;
  return Math.max(60, seconds);
}

export default {
  fetch(request, env, ctx) {
    return getProvider(env).fetch(request, env, ctx);
  }
};
