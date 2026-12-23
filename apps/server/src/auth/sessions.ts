import { and, eq, gt } from "drizzle-orm";
import type { Database } from "../db/client";
import { sessions } from "../db/schema";
import { systemClock, type Clock } from "../clock";
import { generateToken, hashToken } from "./tokens";

const HOUR_MS = 60 * 60 * 1000;

export interface CreatedSession {
  token: string;
  expiresAt: Date;
}

export async function createSession(
  db: Database,
  options: { userId: string; ttlHours: number; clock?: Clock }
): Promise<CreatedSession> {
  const clock = options.clock ?? systemClock;
  const token = generateToken();
  const expiresAt = new Date(clock.now().getTime() + options.ttlHours * HOUR_MS);
  await db.insert(sessions).values({ userId: options.userId, tokenHash: hashToken(token), expiresAt });
  return { token, expiresAt };
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
}

export async function resolveSession(
  db: Database,
  token: string,
  clock: Clock = systemClock
): Promise<ResolvedSession | null> {
  if (token === "") return null;
  const rows = await db
    .select({ id: sessions.id, userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, clock.now())))
    .limit(1);

  const row = rows[0];
  return row ? { sessionId: row.id, userId: row.userId } : null;
}

export async function destroySession(db: Database, token: string): Promise<void> {
  if (token === "") return;
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}
