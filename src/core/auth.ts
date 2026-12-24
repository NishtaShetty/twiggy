import crypto from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { apiTokens, users, type DietType } from "@/db/schema";
import { resolveCity } from "./cities";

export const DietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

export const SignupInputSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(100),
  city: z.string().min(1).max(60),
  address: z.string().min(3).max(250),
  diet: DietSchema.default("veg"),
  allergens: z.array(z.string().min(1).max(50)).default([]),
  defaultBudgetRupees: z.number().int().positive().max(100_000).default(500),
});

export const LoginInputSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

export const ProfileUpdateSchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    city: z.string().min(1).max(60).optional(),
    address: z.string().min(3).max(250).optional(),
    diet: DietSchema.optional(),
    allergens: z.array(z.string().min(1).max(50)).optional(),
    defaultBudgetRupees: z.number().int().positive().max(100_000).optional(),
  })
  .strict();

export const EvalTokenInputSchema = z.object({
  diet: DietSchema,
  allergens: z.array(z.string().min(1).max(50)).default([]),
  city: z.string().min(1).max(60),
  budget: z.number().positive().max(100_000),
});

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  name: string | null;
  city: string;
  address: string;
  lat: number | null;
  lng: number | null;
  diet: DietType;
  allergens: string[];
  defaultBudgetPaise: number;
  isEval: boolean;
}

export class AuthError extends Error {
  constructor(
    public readonly code:
      | "UNAUTHORIZED"
      | "INVALID_CREDENTIALS"
      | "EMAIL_TAKEN"
      | "INVALID_CITY"
      | "VALIDATION_ERROR",
    message: string,
    public readonly status: number = 401
  ) {
    super(message);
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateRawToken(): string {
  return `tg_${crypto.randomBytes(32).toString("hex")}`;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function toAuthenticatedUser(row: typeof users.$inferSelect): AuthenticatedUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens,
    defaultBudgetPaise: row.defaultBudgetPaise,
    isEval: row.isEval,
  };
}

export async function createUserAndToken(
  input: z.infer<typeof SignupInputSchema>
): Promise<{ user: AuthenticatedUser; token: string }> {
  const db = getDb();
  const cityInfo = resolveCity(input.city);
  if (!cityInfo) {
    throw new AuthError("INVALID_CITY", `Unsupported city: ${input.city}`, 400);
  }

  const emailNormalized = input.email.trim().toLowerCase();
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, emailNormalized))
    .limit(1);

  if (existing.length > 0) {
    throw new AuthError("EMAIL_TAKEN", "An account with this email already exists.", 409);
  }

  const passwordHash = hashPassword(input.password);
  const [created] = await db
    .insert(users)
    .values({
      email: emailNormalized,
      passwordHash,
      name: input.name.trim(),
      city: cityInfo.name,
      address: input.address.trim(),
      lat: cityInfo.lat,
      lng: cityInfo.lng,
      diet: input.diet,
      allergens: input.allergens.map((a) => a.trim().toLowerCase()),
      defaultBudgetPaise: input.defaultBudgetRupees * 100,
      isEval: false,
    })
    .returning();

  if (!created) {
    throw new Error("Failed to create user");
  }

  const rawToken = generateRawToken();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.insert(apiTokens).values({
    userId: created.id,
    tokenHash: hashToken(rawToken),
    expiresAt,
  });

  return { user: toAuthenticatedUser(created), token: rawToken };
}

export async function loginUser(
  input: z.infer<typeof LoginInputSchema>
): Promise<{ user: AuthenticatedUser; token: string }> {
  const db = getDb();
  const emailNormalized = input.email.trim().toLowerCase();

  const [found] = await db
    .select()
    .from(users)
    .where(eq(users.email, emailNormalized))
    .limit(1);

  if (!found || !found.passwordHash || !verifyPassword(input.password, found.passwordHash)) {
    throw new AuthError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const rawToken = generateRawToken();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.insert(apiTokens).values({
    userId: found.id,
    tokenHash: hashToken(rawToken),
    expiresAt,
  });

  return { user: toAuthenticatedUser(found), token: rawToken };
}

export async function createEvalUserToken(
  input: z.infer<typeof EvalTokenInputSchema>
): Promise<{ userId: string; token: string }> {
  const db = getDb();
  const cityInfo = resolveCity(input.city);
  if (!cityInfo) {
    throw new AuthError("INVALID_CITY", `Unsupported city: ${input.city}`, 400);
  }

  const [created] = await db
    .insert(users)
    .values({
      email: null,
      passwordHash: null,
      name: "Eval User",
      city: cityInfo.name,
      address: cityInfo.defaultAddress,
      lat: cityInfo.lat,
      lng: cityInfo.lng,
      diet: input.diet,
      allergens: input.allergens.map((a) => a.trim().toLowerCase()),
      defaultBudgetPaise: Math.round(input.budget * 100),
      isEval: true,
    })
    .returning();

  if (!created) {
    throw new Error("Failed to create eval user");
  }

  const rawToken = generateRawToken();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await db.insert(apiTokens).values({
    userId: created.id,
    tokenHash: hashToken(rawToken),
    expiresAt,
  });

  return { userId: created.id, token: rawToken };
}

export async function authenticateToken(rawToken: string): Promise<AuthenticatedUser | null> {
  if (!rawToken || !rawToken.startsWith("tg_")) return null;
  const db = getDb();
  const hashed = hashToken(rawToken);
  const now = new Date();

  const [row] = await db
    .select({ user: users })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .where(
      and(
        eq(apiTokens.tokenHash, hashed),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now))
      )
    )
    .limit(1);

  return row ? toAuthenticatedUser(row.user) : null;
}

export async function revokeToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const db = getDb();
  await db.delete(apiTokens).where(eq(apiTokens.tokenHash, hashToken(rawToken)));
}

export async function getUserProfile(userId: string): Promise<AuthenticatedUser | null> {
  const db = getDb();
  const [found] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return found ? toAuthenticatedUser(found) : null;
}

export async function updateUserProfile(
  userId: string,
  input: z.infer<typeof ProfileUpdateSchema>
): Promise<AuthenticatedUser> {
  const db = getDb();
  const patch: Partial<typeof users.$inferInsert> = {};

  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.address !== undefined) patch.address = input.address.trim();
  if (input.diet !== undefined) patch.diet = input.diet;
  if (input.allergens !== undefined) {
    patch.allergens = input.allergens.map((a) => a.trim().toLowerCase());
  }
  if (input.defaultBudgetRupees !== undefined) {
    patch.defaultBudgetPaise = input.defaultBudgetRupees * 100;
  }
  if (input.city !== undefined) {
    const cityInfo = resolveCity(input.city);
    if (!cityInfo) {
      throw new AuthError("INVALID_CITY", `Unsupported city: ${input.city}`, 400);
    }
    patch.city = cityInfo.name;
    patch.lat = cityInfo.lat;
    patch.lng = cityInfo.lng;
  }

  const [updated] = await db
    .update(users)
    .set(patch)
    .where(eq(users.id, userId))
    .returning();

  if (!updated) {
    throw new AuthError("UNAUTHORIZED", "User not found", 404);
  }
  return toAuthenticatedUser(updated);
}

export async function findOrCreateOAuthUser(input: {
  email: string;
  name?: string | null;
}): Promise<{ user: AuthenticatedUser; token: string; isNew: boolean }> {
  const db = getDb();
  const emailNormalized = input.email.trim().toLowerCase();

  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, emailNormalized))
    .limit(1);

  let userRow = existing;
  let isNew = false;

  if (!userRow) {
    const defaultCity = resolveCity("Bengaluru")!;
    const [created] = await db
      .insert(users)
      .values({
        email: emailNormalized,
        passwordHash: null,
        name: input.name?.trim() || emailNormalized.split("@")[0] || "Twiggy User",
        city: defaultCity.name,
        address: defaultCity.defaultAddress,
        lat: defaultCity.lat,
        lng: defaultCity.lng,
        diet: "veg",
        allergens: [],
        defaultBudgetPaise: 50000,
        isEval: false,
      })
      .returning();

    if (!created) throw new Error("Failed to create OAuth user");
    userRow = created;
    isNew = true;
  }

  const rawToken = generateRawToken();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.insert(apiTokens).values({
    userId: userRow.id,
    tokenHash: hashToken(rawToken),
    expiresAt,
  });

  return { user: toAuthenticatedUser(userRow), token: rawToken, isNew };
}
