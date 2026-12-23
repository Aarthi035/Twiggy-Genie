import { canonicalizeAllergens, type Diet } from "@twiggy/core";
import { eq } from "drizzle-orm";
import { hashPassword } from "./auth/passwords";
import type { Database } from "./db/client";
import { addresses, profiles, users } from "./db/schema";

export interface CreateUserInput {
  email: string;
  password: string;
  diet: Diet;
  /** Raw allergen words as the user typed them. */
  allergens: string[];
  city: string;
  line1: string;
  lat: number;
  lng: number;
  /** Null or undefined means "no budget limit". */
  defaultBudgetPaise?: number | null;
}

export interface CreatedUser {
  id: string;
  email: string;
}

/** Create a user together with their profile and default address, atomically. */
export async function createUser(db: Database, input: CreateUserInput): Promise<CreatedUser> {
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const userRows = await tx
      .insert(users)
      .values({ email: input.email.toLowerCase(), passwordHash })
      .returning({ id: users.id, email: users.email });

    const user = userRows[0];
    if (!user) throw new Error("createUser: insert returned no row");

    await tx.insert(profiles).values({
      userId: user.id,
      diet: input.diet,
      allergens: canonicalizeAllergens(input.allergens),
      defaultBudgetPaise: input.defaultBudgetPaise ?? null
    });

    await tx.insert(addresses).values({
      userId: user.id,
      label: "Home",
      line1: input.line1,
      city: input.city,
      lat: input.lat,
      lng: input.lng,
      isDefault: true
    });

    return user;
  });
}

export async function findUserByEmail(
  db: Database,
  email: string
): Promise<{ id: string; email: string; passwordHash: string } | null> {
  const rows = await db
    .select({ id: users.id, email: users.email, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email.toLowerCase()))
    .limit(1);
  return rows[0] ?? null;
}
