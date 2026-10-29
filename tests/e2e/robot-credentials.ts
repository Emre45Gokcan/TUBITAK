// src/server/robot/credentials.ts without its "server-only" marker, which Playwright can't load.
// Same token format and hash, so the real device auth accepts it.
import { createHash, randomBytes } from "node:crypto";

export function generateDeviceId(): string {
  return `robot_e2e${randomBytes(4).toString("hex")}`;
}

export function generateDeviceToken() {
  const token = `rbt_${randomBytes(32).toString("base64url")}`;
  return { token, hash: createHash("sha256").update(token).digest("hex"), hint: token.slice(0, 10) };
}
