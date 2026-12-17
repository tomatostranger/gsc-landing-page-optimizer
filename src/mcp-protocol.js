// Transport-independent MCP request handling, shared by the stdio server (src/mcp-server.js)
// and the remote Streamable HTTP Worker (remote/src/mcp-http.js).
import { callTool, toolDefinitions } from "./tools.js";

export const SERVER_INFO = {
  name: "gsc-landing-page-optimizer",
  version: "0.2.0"
};

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export class JsonRpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function negotiateProtocolVersion(requested) {
  return SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0];
}

// Handles one JSON-RPC request. Returns the `result`, or throws JsonRpcError / Error.
export async function handleRequest(config, message) {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: negotiateProtocolVersion(message.params?.protocolVersion),
        capabilities: {
          tools: {
            listChanged: false
          }
        },
        serverInfo: SERVER_INFO,
        instructions:
          "Read-only Google Search Console data for the signed-in Google account. Call gsc_list_sites first to get exact property names (for example sc-domain:example.com or https://www.example.com/)."
      };
    case "ping":
      return {};
    case "tools/list":
      return {
        tools: toolDefinitions(config)
      };
    case "tools/call": {
      const name = message.params?.name;
      const args = message.params?.arguments ?? {};
      const known = toolDefinitions(config).some((tool) => tool.name === name);
      if (!known) {
        throw new JsonRpcError(-32602, `Unknown tool: ${name}`);
      }
      try {
        const result = await callTool(config, name, args);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2)
            }
          ]
        };
      } catch (error) {
        // Tool failures go back to the model as a result it can read and act on.
        return {
          content: [{ type: "text", text: error.message }],
          isError: true
        };
      }
    }
    default:
      throw new JsonRpcError(-32601, `Method not found: ${message.method}`);
  }
}

// Turns one incoming JSON-RPC message into the response object, or null for notifications.
export async function dispatch(config, message) {
  if (message && typeof message === "object" && message.method === undefined && ("result" in message || "error" in message)) {
    // A response from the client: this server never sends requests, so there is nothing to do.
    return null;
  }
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return errorResponse(message?.id ?? null, -32600, "Invalid Request");
  }
  if (!("id" in message)) {
    return null;
  }
  try {
    const result = await handleRequest(config, message);
    return { jsonrpc: "2.0", id: message.id, result };
  } catch (error) {
    return errorResponse(message.id, error.code ?? -32000, error.message);
  }
}

export function errorResponse(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
