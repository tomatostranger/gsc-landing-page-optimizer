import readline from "node:readline";
import { callTool, toolDefinitions } from "./tools.js";

const SERVER_INFO = {
  name: "gsc-landing-page-optimizer",
  version: "0.1.0"
};

export async function serveMcp(config) {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity
  });

  rl.on("line", async (line) => {
    if (!line.trim()) {
      return;
    }

    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      writeError(null, -32700, `Parse error: ${error.message}`);
      return;
    }

    if (!("id" in message)) {
      return;
    }

    try {
      const result = await handleRequest(config, message);
      writeResult(message.id, result);
    } catch (error) {
      writeError(message.id, -32000, error.message);
    }
  });
}

async function handleRequest(config, message) {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
        capabilities: {
          tools: {
            listChanged: false
          }
        },
        serverInfo: SERVER_INFO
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
      const result = await callTool(config, name, args);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    }
    default:
      throw new Error(`Unsupported method: ${message.method}`);
  }
}

function writeResult(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

function writeError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } })}\n`);
}
