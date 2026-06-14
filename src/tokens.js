import fs from "node:fs";
import path from "node:path";

export function loadTokens(tokenPath) {
  if (!fs.existsSync(tokenPath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(tokenPath, "utf8"));
}

export function saveTokens(tokenPath, tokens) {
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(tokenPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

export function tokenExpiresSoon(tokens) {
  if (!tokens?.expiry_date) {
    return true;
  }
  return Number(tokens.expiry_date) - Date.now() < 60_000;
}
