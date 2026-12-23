import { createHash, randomBytes } from "node:crypto";

/** A high-entropy opaque token. Only its hash is ever stored. */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** SHA-256 hex digest, used to look tokens up without storing the secret. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
