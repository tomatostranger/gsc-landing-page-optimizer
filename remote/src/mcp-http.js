// MCP Streamable HTTP transport, stateless: every POST carries JSON-RPC and gets a JSON reply.
// No sessions, no server-initiated messages, so no SSE stream and no Durable Objects.
// The OAuth provider has already checked the bearer token before this runs; ctx.props holds
// what /callback stored (the user's Google tokens, refreshed by tokenExchangeCallback).
import { SUPPORTED_PROTOCOL_VERSIONS, dispatch, errorResponse } from "../../src/mcp-protocol.js";
import { parseAllowedSites } from "../../src/sites.js";
import { publicUrl, writeToolsEnabled } from "./google.js";

const GOOGLE_TOKEN_MARGIN_MS = 30_000;

export const mcpHandler = {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
    }

    const version = request.headers.get("mcp-protocol-version");
    if (version && !SUPPORTED_PROTOCOL_VERSIONS.includes(version)) {
      return Response.json(errorResponse(null, -32600, `Unsupported MCP-Protocol-Version: ${version}`), { status: 400 });
    }

    const props = ctx.props ?? {};
    if (!props.googleAccessToken || Number(props.googleExpiresAt ?? 0) - Date.now() < GOOGLE_TOKEN_MARGIN_MS) {
      // The Google token behind this access token is stale: make the client refresh, which
      // refreshes Google too (see tokenExchangeCallback in index.js).
      return new Response("Google access token expired", {
        status: 401,
        headers: {
          "www-authenticate": `Bearer error="invalid_token", error_description="Google access expired", resource_metadata="${publicUrl(env)}/.well-known/oauth-protected-resource/mcp"`
        }
      });
    }

    let body;
    try {
      body = await request.json();
    } catch (error) {
      return Response.json(errorResponse(null, -32700, `Parse error: ${error.message}`), { status: 400 });
    }

    const config = {
      allowedSites: parseAllowedSites(env.GSC_ALLOWED_SITES),
      enableWriteTools: writeToolsEnabled(env),
      getAccessToken: async () => props.googleAccessToken
    };

    const messages = Array.isArray(body) ? body : [body];
    const responses = (await Promise.all(messages.map((message) => dispatch(config, message)))).filter(Boolean);

    if (responses.length === 0) {
      // Only notifications or client responses: acknowledge with no body.
      return new Response(null, { status: 202 });
    }
    return Response.json(Array.isArray(body) ? responses : responses[0]);
  }
};
