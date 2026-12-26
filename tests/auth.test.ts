import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  generateRawToken,
  hashPassword,
  hashToken,
  ProfileUpdateSchema,
  verifyPassword,
} from "@/core/auth";
import { loginRateLimiter, SlidingWindowRateLimiter } from "@/core/rate-limit";

// In-memory store mocking Drizzle queries for route-level isolation tests
interface MockUser {
  id: string;
  email: string | null;
  passwordHash: string | null;
  name: string | null;
  city: string;
  address: string;
  lat: number | null;
  lng: number | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  defaultBudgetPaise: number;
  isEval: boolean;
  createdAt: Date;
}

interface MockToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date | null;
  createdAt: Date;
}

const memUsers: MockUser[] = [];
const memTokens: MockToken[] = [];
let seq = 1;

function extractStrings(node: unknown, seen = new WeakSet<object>()): string[] {
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object") return [];
  if (seen.has(node)) return [];
  seen.add(node);
  if (Array.isArray(node)) return node.flatMap((item) => extractStrings(item, seen));
  const obj = node as Record<string, unknown>;
  if ("value" in obj && typeof obj.value === "string") return [obj.value];
  if ("queryChunks" in obj) return extractStrings(obj.queryChunks, seen);
  return [];
}

function makeMockDb() {
  return {
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const tableName = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
        const isJoin = (t: string) => t === "api_tokens";
        const execWhere = (predicate?: (row: Record<string, unknown>) => boolean) => {
          if (tableName === "users" || !isJoin(tableName)) {
            const rows = predicate ? memUsers.filter((u) => predicate(u as unknown as Record<string, unknown>)) : memUsers;
            return { limit: async (n: number) => rows.slice(0, n) };
          }
          return { limit: async () => [] };
        };

        return {
          where: (cond: unknown) => {
            const vals = extractStrings(cond);
            if (tableName === "users") {
              const filtered = memUsers.filter((u) => {
                if (u.email && vals.includes(u.email)) return true;
                if (vals.includes(u.id)) return true;
                return false;
              });
              return { limit: async (n: number) => filtered.slice(0, n) };
            }
            return execWhere();
          },
          innerJoin: () => ({
            where: (cond: unknown) => {
              const vals = extractStrings(cond);
              const matched = memTokens
                .filter((t) => vals.includes(t.tokenHash))
                .map((t) => {
                  const user = memUsers.find((u) => u.id === t.userId);
                  return user ? { user } : null;
                })
                .filter(Boolean);
              return {
                limit: async (n: number) => (fields ? matched.slice(0, n) : matched.slice(0, n)),
              };
            },
          }),
        };
      },
    }),
    insert: (table: unknown) => {
      const tableName = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
      return {
        values: (val: Record<string, unknown>) => {
          if (tableName === "users") {
            const row: MockUser = {
              id: `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
              email: (val.email as string | null) ?? null,
              passwordHash: (val.passwordHash as string | null) ?? null,
              name: (val.name as string | null) ?? null,
              city: val.city as string,
              address: val.address as string,
              lat: (val.lat as number | null) ?? null,
              lng: (val.lng as number | null) ?? null,
              diet: (val.diet as MockUser["diet"]) ?? "veg",
              allergens: (val.allergens as string[]) ?? [],
              defaultBudgetPaise: (val.defaultBudgetPaise as number) ?? 50000,
              isEval: Boolean(val.isEval),
              createdAt: new Date(),
            };
            memUsers.push(row);
            return { returning: async () => [row] };
          }
          if (tableName === "api_tokens") {
            const row: MockToken = {
              id: `tok-${seq++}`,
              userId: val.userId as string,
              tokenHash: val.tokenHash as string,
              expiresAt: (val.expiresAt as Date | null) ?? null,
              createdAt: new Date(),
            };
            memTokens.push(row);
            return { returning: async () => [row] };
          }
          return { returning: async () => [] };
        },
      };
    },
    update: () => ({
      set: (patch: Partial<MockUser>) => ({
        where: (cond: unknown) => {
          const vals = extractStrings(cond);
          const idx = memUsers.findIndex((u) => vals.includes(u.id));
          if (idx >= 0 && memUsers[idx]) {
            memUsers[idx] = { ...memUsers[idx], ...patch };
            return { returning: async () => [memUsers[idx]] };
          }
          return { returning: async () => [] };
        },
      }),
    }),
    delete: () => ({
      where: async (cond: unknown) => {
        const vals = extractStrings(cond);
        for (let i = memTokens.length - 1; i >= 0; i--) {
          if (vals.includes(memTokens[i]!.tokenHash)) {
            memTokens.splice(i, 1);
          }
        }
      },
    }),
  };
}

vi.mock("@/db", () => ({
  getDb: () => makeMockDb(),
}));

describe("password and token hashing", () => {
  it("hashes passwords with random salts and verifies securely", () => {
    const h1 = hashPassword("supersecret123");
    const h2 = hashPassword("supersecret123");
    expect(h1).not.toBe(h2);
    expect(h1.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("supersecret123", h1)).toBe(true);
    expect(verifyPassword("wrongpassword", h1)).toBe(false);
    expect(verifyPassword("supersecret123", "malformed")).toBe(false);
  });

  it("generates tg_ tokens and stores deterministic SHA-256 hashes", () => {
    const raw = generateRawToken();
    expect(raw.startsWith("tg_")).toBe(true);
    const hashed = hashToken(raw);
    expect(hashed).toHaveLength(64);
    expect(hashed).not.toBe(raw);
    expect(hashToken(raw)).toBe(hashed);
  });
});

describe("sliding-window rate limiter", () => {
  it("blocks requests over the limit and recovers after window expires", () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowRateLimiter(3, 60_000, () => now);
    expect(limiter.check("ip1").allowed).toBe(true);
    expect(limiter.check("ip1").allowed).toBe(true);
    expect(limiter.check("ip1").allowed).toBe(true);
    const blocked = limiter.check("ip1");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);

    now += 61_000;
    expect(limiter.check("ip1").allowed).toBe(true);
  });
});

describe("auth routes and per-user isolation", () => {
  beforeEach(() => {
    memUsers.length = 0;
    memTokens.length = 0;
    loginRateLimiter.reset();
  });

  it("isolates user A and user B profiles and rejects unauthenticated or cross-user attempts", async () => {
    const { POST: signup } = await import("@/app/api/auth/signup/route");
    const { GET: getProfile, PATCH: patchProfile } = await import("@/app/api/auth/profile/route");

    const resA = await signup(
      new NextRequest("http://localhost/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" },
        body: JSON.stringify({
          email: "alice@example.com",
          password: "password123",
          name: "Alice",
          city: "Bengaluru",
          address: "Indiranagar, Bengaluru",
          diet: "veg",
          allergens: ["peanut"],
        }),
      })
    );
    expect(resA.status).toBe(201);
    const bodyA = (await resA.json()) as { user: { id: string; email: string }; token: string };

    const resB = await signup(
      new NextRequest("http://localhost/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "2.2.2.2" },
        body: JSON.stringify({
          email: "bob@example.com",
          password: "password123",
          name: "Bob",
          city: "Mumbai",
          address: "Bandra, Mumbai",
          diet: "nonveg",
          allergens: [],
        }),
      })
    );
    expect(resB.status).toBe(201);
    const bodyB = (await resB.json()) as { user: { id: string; email: string }; token: string };

    // Unauthenticated request fails
    const unauth = await getProfile(new NextRequest("http://localhost/api/auth/profile"));
    expect(unauth.status).toBe(401);

    // Wrong token fails
    const wrongTok = await getProfile(
      new NextRequest("http://localhost/api/auth/profile", {
        headers: { authorization: "Bearer tg_invalidtoken" },
      })
    );
    expect(wrongTok.status).toBe(401);

    // Token A reads only Alice
    const profA = await getProfile(
      new NextRequest("http://localhost/api/auth/profile", {
        headers: { authorization: `Bearer ${bodyA.token}` },
      })
    );
    expect(profA.status).toBe(200);
    const profAJson = (await profA.json()) as { user: { id: string; email: string } };
    expect(profAJson.user.id).toBe(bodyA.user.id);
    expect(profAJson.user.email).toBe("alice@example.com");

    // Attempting to pass Bob's userId in PATCH is rejected by strict schema
    expect(ProfileUpdateSchema.safeParse({ userId: bodyB.user.id, city: "Delhi" }).success).toBe(
      false
    );
    const crossPatch = await patchProfile(
      new NextRequest("http://localhost/api/auth/profile", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bodyA.token}`,
        },
        body: JSON.stringify({ userId: bodyB.user.id, city: "Delhi" }),
      })
    );
    expect(crossPatch.status).toBe(400);

    // Valid PATCH with Token A updates Alice only; Bob remains in Mumbai
    const validPatch = await patchProfile(
      new NextRequest("http://localhost/api/auth/profile", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bodyA.token}`,
        },
        body: JSON.stringify({ city: "Pune" }),
      })
    );
    expect(validPatch.status).toBe(200);
    const profB = await getProfile(
      new NextRequest("http://localhost/api/auth/profile", {
        headers: { authorization: `Bearer ${bodyB.token}` },
      })
    );
    const profBJson = (await profB.json()) as { user: { city: string } };
    expect(profBJson.user.city).toBe("Mumbai");
  });

  it("creates fresh eval users via POST /api/eval/token and rate-limits login", async () => {
    const { POST: evalToken } = await import("@/app/api/eval/token/route");
    const { GET: getProfile } = await import("@/app/api/auth/profile/route");
    const { POST: login } = await import("@/app/api/auth/login/route");

    const res = await evalToken(
      new NextRequest("http://localhost/api/eval/token", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "3.3.3.3" },
        body: JSON.stringify({
          diet: "jain",
          allergens: ["peanut"],
          city: "Delhi",
          budget: 500,
        }),
      })
    );
    expect(res.status).toBe(201);
    const { token } = (await res.json()) as { token: string };
    expect(token.startsWith("tg_")).toBe(true);

    const prof = await getProfile(
      new NextRequest("http://localhost/api/auth/profile", {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    expect(prof.status).toBe(200);
    const { user } = (await prof.json()) as {
      user: { diet: string; allergens: string[]; city: string; defaultBudgetPaise: number; isEval: boolean };
    };
    expect(user).toMatchObject({
      diet: "jain",
      allergens: ["peanut"],
      city: "Delhi",
      defaultBudgetPaise: 50000,
      isEval: true,
    });

    // Rate limit login after 15 attempts from same IP
    for (let i = 0; i < 15; i++) {
      const r = await login(
        new NextRequest("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" },
          body: JSON.stringify({ email: "nobody@example.com", password: "wrong" }),
        })
      );
      expect(r.status).toBe(401);
    }
    const limited = await login(
      new NextRequest("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" },
        body: JSON.stringify({ email: "nobody@example.com", password: "wrong" }),
      })
    );
    expect(limited.status).toBe(429);
  });

  it("rejects signup when delivery address mentions a different city", async () => {
    const { POST: signup } = await import("@/app/api/auth/signup/route");

    const res = await signup(
      new NextRequest("http://localhost/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "4.4.4.4" },
        body: JSON.stringify({
          email: "mismatch@example.com",
          password: "password123",
          name: "Mismatch",
          city: "Mumbai",
          address: "MG Road, Bengaluru",
          diet: "veg",
          allergens: [],
        }),
      })
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toContain("Bengaluru");
  });

  it("validates neighborhood address via Nominatim geocoding and saves real coordinates", async () => {
    const { POST: signup } = await import("@/app/api/auth/signup/route");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify([
            {
              lat: "19.0596",
              lon: "72.8295",
              address: { city: "Mumbai" },
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
    );

    try {
      // "Bandra West" without city name -> rejected when city is Bengaluru
      const badRes = await signup(
        new NextRequest("http://localhost/api/auth/signup", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "5.5.5.5" },
          body: JSON.stringify({
            email: "bandra-blr@example.com",
            password: "password123",
            name: "Bandra Test",
            city: "Bengaluru",
            address: "Bandra West",
            diet: "veg",
            allergens: [],
          }),
        })
      );
      expect(badRes.status).toBe(400);

      // Accepted when city is Mumbai, and saves real geocoded lat/lng
      const goodRes = await signup(
        new NextRequest("http://localhost/api/auth/signup", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "6.6.6.6" },
          body: JSON.stringify({
            email: "bandra-bom@example.com",
            password: "password123",
            name: "Bandra Test",
            city: "Mumbai",
            address: "Bandra West",
            diet: "veg",
            allergens: [],
          }),
        })
      );
      expect(goodRes.status).toBe(201);
      const goodBody = (await goodRes.json()) as { user: { lat: number; lng: number } };
      expect(goodBody.user.lat).toBeCloseTo(19.0596, 3);
      expect(goodBody.user.lng).toBeCloseTo(72.8295, 3);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
