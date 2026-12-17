import readline from "node:readline";
import { dispatch, errorResponse } from "./mcp-protocol.js";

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
      write(errorResponse(null, -32700, `Parse error: ${error.message}`));
      return;
    }

    const response = await dispatch(config, message);
    if (response) {
      write(response);
    }
  });
}

function write(response) {
  process.stdout.write(`${JSON.stringify(response)}\n`);
}
