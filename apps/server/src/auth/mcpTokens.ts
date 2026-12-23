import { and, eq, gt, isNull } from "drizzle-orm";
import type { Database } from "../db/client";
import { mcpTokens } from "../db/schema";
import { systemClock, type Clock } from "../clock";
import { generateToken, hashToken } from "./tokens";

const HOUR_MS = 60 * 60 * 1000;

export interface IssuedMcpToken {
  id: string;
  token: string;
  expiresAt: Date;
}

export async function issueMcpToken(
  db: Database,
  options: { userId: string; ttlHours: number; label?: string; clock?: Clock }
): Promise<IssuedMcpToken> {
  const clock = options.clock ?? systemClock;
  const token = generateToken();
  const expiresAt = new Date(clock.now().getTime() + options.ttlHours * HOUR_MS);
  const rows = await db
    .insert(mcpTokens)
    .values({
      userId: options.userId,
      tokenHash: hashToken(token),
      label: options.label ?? "default",
      expiresAt
    })
    .returning({ id: mcpTokens.id });

  const row = rows[0];
  if (!row) throw new Error("issueMcpToken: insert returned no row");
  return { id: row.id, token, expiresAt };
}

export interface McpTokenOwner {
  tokenId: string;
  userId: string;
}

/**
 * Resolve a bearer token to its owner. Returns null when the token is
 * unknown, revoked or expired. Unknown users and revoked tokens are treated
 * identically so a caller cannot probe for validity.
 */
export async function verifyMcpToken(
  db: Database,
  token: string,
  clock: Clock = systemClock
): Promise<McpTokenOwner | null> {
  if (token === "") return null;
  const rows = await db
    .select({ id: mcpTokens.id, userId: mcpTokens.userId })
    .from(mcpTokens)
    .where(
      and(
        eq(mcpTokens.tokenHash, hashToken(token)),
        isNull(mcpTokens.revokedAt),
        gt(mcpTokens.expiresAt, clock.now())
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  await db.update(mcpTokens).set({ lastUsedAt: clock.now() }).where(eq(mcpTokens.id, row.id));
  return { tokenId: row.id, userId: row.userId };
}

/** Revoke by id, scoped to the owner so one user cannot revoke another's. */
export async function revokeMcpToken(
  db: Database,
  options: { userId: string; tokenId: string; clock?: Clock }
): Promise<boolean> {
  const clock = options.clock ?? systemClock;
  const rows = await db
    .update(mcpTokens)
    .set({ revokedAt: clock.now() })
    .where(and(eq(mcpTokens.id, options.tokenId), eq(mcpTokens.userId, options.userId), isNull(mcpTokens.revokedAt)))
    .returning({ id: mcpTokens.id });
  return rows.length > 0;
}
