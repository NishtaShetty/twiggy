import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "@/core/auth";
import { CommerceError } from "@/core/errors";
import { computeEtaMinutes, isRestaurantOpen } from "@/core/eta";
import {
  assertAllergensSafe,
  assertDietSafe,
  computeTotals,
  normalizeAllergen,
} from "@/core/guardrails";
import { deriveOrderStatus } from "@/core/orders";

// ---- In-memory DB mock for commerce integration tests ----
interface MemRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

interface MemDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  prepMinutes: number;
  rating: number;
}

interface MemCart {
  id: string;
  userId: string;
  restaurantId: string | null;
  updatedAt: Date;
}

interface MemCartItem {
  id: string;
  cartId: string;
  dishId: string;
  quantity: number;
}

interface MemPreview {
  id: string;
  confirmationId: string;
  userId: string;
  restaurantId: string;
  itemsSnapshot: unknown[];
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  addressSnapshot: string;
  profileSnapshot: { diet: string; allergens: string[]; city: string };
  expiresAt: Date;
  consumedAt: Date | null;
  orderId: string | null;
  createdAt: Date;
}

interface MemOrder {
  id: string;
  userId: string;
  restaurantId: string;
  confirmationId: string;
  itemsSnapshot: unknown[];
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  deliveryAddress: string;
  etaMinutes: number;
  placedAt: Date;
  cancelledAt: Date | null;
}

const mem = {
  restaurants: [] as MemRestaurant[],
  dishes: [] as MemDish[],
  carts: [] as MemCart[],
  cartItems: [] as MemCartItem[],
  previews: [] as MemPreview[],
  orders: [] as MemOrder[],
  auditLogs: [] as unknown[],
  seq: 1,
};

function extractValues(node: unknown, seen = new WeakSet<object>()): unknown[] {
  if (
    typeof node === "string" ||
    typeof node === "number" ||
    typeof node === "boolean" ||
    node instanceof Date
  ) {
    return [node];
  }
  if (!node || typeof node !== "object") return [];
  if (seen.has(node)) return [];
  seen.add(node);
  if (Array.isArray(node)) return node.flatMap((i) => extractValues(i, seen));
  const obj = node as Record<string, unknown>;
  if ("value" in obj) return [obj.value];
  if ("queryChunks" in obj) return extractValues(obj.queryChunks, seen);
  return [];
}

function getTableName(table: unknown): string {
  return (table as Record<symbol, string>)?.[Symbol.for("drizzle:Name")] ?? "";
}

function makeCommerceMockDb() {
  return {
    select: () => ({
      from: (table: unknown) => {
        const name = getTableName(table);
        const query = {
          where: (cond: unknown) => {
            const vals = extractValues(cond);
            let rows: unknown[] = [];
            if (name === "restaurants") {
              rows = mem.restaurants.filter((r) => vals.includes(r.id));
            } else if (name === "dishes") {
              rows = mem.dishes.filter((d) => vals.includes(d.id) || vals.includes(d.restaurantId));
            } else if (name === "carts") {
              rows = mem.carts.filter((c) => vals.includes(c.userId) || vals.includes(c.id));
            } else if (name === "cart_items") {
              rows = mem.cartItems.filter((ci) => vals.includes(ci.cartId));
            } else if (name === "order_previews") {
              rows = mem.previews.filter(
                (p) =>
                  (vals.includes(p.confirmationId) && vals.includes(p.userId)) ||
                  vals.includes(p.id)
              );
            } else if (name === "orders") {
              rows = mem.orders.filter(
                (o) =>
                  (vals.includes(o.id) && vals.includes(o.userId)) || vals.includes(o.userId)
              );
            }
            return {
              limit: async (n: number) => rows.slice(0, n),
              orderBy: () => ({ limit: async (n: number) => rows.slice(0, n) }),
              then: (resolve: (v: unknown[]) => void) => resolve(rows),
            };
          },
          innerJoin: () => ({
            where: (cond: unknown) => {
              const vals = extractValues(cond);
              const joined = mem.cartItems
                .filter((ci) => vals.includes(ci.cartId))
                .map((ci) => {
                  const dish = mem.dishes.find((d) => d.id === ci.dishId)!;
                  return {
                    dishId: ci.dishId,
                    quantity: ci.quantity,
                    name: dish.name,
                    pricePaise: dish.pricePaise,
                    vegType: dish.vegType,
                    jainFriendly: dish.jainFriendly,
                    allergens: dish.allergens,
                    dish,
                  };
                });
              return Promise.resolve(joined);
            },
          }),
        };
        return query;
      },
    }),
    insert: (table: unknown) => {
      const name = getTableName(table);
      return {
        values: (val: Record<string, unknown>) => {
          const id = `id-${mem.seq++}`;
          let row: unknown = { id, ...val };
          if (name === "carts") {
            row = { id, userId: val.userId, restaurantId: val.restaurantId ?? null, updatedAt: new Date() };
            mem.carts.push(row as MemCart);
          } else if (name === "cart_items") {
            row = { id, cartId: val.cartId, dishId: val.dishId, quantity: val.quantity };
            mem.cartItems.push(row as MemCartItem);
          } else if (name === "order_previews") {
            row = {
              id,
              ...val,
              consumedAt: null,
              orderId: null,
              createdAt: new Date(),
            };
            mem.previews.push(row as MemPreview);
          } else if (name === "orders") {
            row = {
              id,
              ...val,
              cancelledAt: null,
            };
            mem.orders.push(row as MemOrder);
          } else if (name === "audit_logs") {
            mem.auditLogs.push(row);
          }
          return {
            returning: async () => [row],
            then: (resolve: (v: unknown) => void) => resolve([row]),
          };
        },
      };
    },
    update: (table: unknown) => {
      const name = getTableName(table);
      return {
        set: (patch: Record<string, unknown>) => ({
          where: (cond: unknown) => {
            const vals = extractValues(cond);
            const updated: unknown[] = [];
            if (name === "carts") {
              for (const c of mem.carts) {
                if (vals.includes(c.id)) {
                  Object.assign(c, patch);
                  updated.push(c);
                }
              }
            } else if (name === "cart_items") {
              for (const ci of mem.cartItems) {
                if (vals.includes(ci.id) || (vals.includes(ci.cartId) && vals.includes(ci.dishId))) {
                  Object.assign(ci, patch);
                  updated.push(ci);
                }
              }
            } else if (name === "order_previews") {
              // Simulate atomic UPDATE ... WHERE id = ? AND consumed_at IS NULL
              const isAtomicConsume = "consumedAt" in patch;
              for (const p of mem.previews) {
                if (vals.includes(p.id)) {
                  if (isAtomicConsume && p.consumedAt !== null) {
                    continue;
                  }
                  Object.assign(p, patch);
                  updated.push(p);
                }
              }
            } else if (name === "orders") {
              for (const o of mem.orders) {
                if (vals.includes(o.id) && vals.includes(o.userId)) {
                  Object.assign(o, patch);
                  updated.push(o);
                }
              }
            }
            return {
              returning: async () => updated,
              then: (resolve: (v: unknown[]) => void) => resolve(updated),
            };
          },
        }),
      };
    },
    delete: (table: unknown) => {
      const name = getTableName(table);
      return {
        where: async (cond: unknown) => {
          const vals = extractValues(cond);
          if (name === "cart_items") {
            const hasDishId = vals.some((v) => typeof v === "string" && v.startsWith("D"));
            for (let i = mem.cartItems.length - 1; i >= 0; i--) {
              const ci = mem.cartItems[i]!;
              if (vals.includes(ci.cartId) && (!hasDishId || vals.includes(ci.dishId))) {
                mem.cartItems.splice(i, 1);
              }
            }
          }
        },
      };
    },
  };
}

vi.mock("@/db", () => ({
  getDb: () => makeCommerceMockDb(),
}));

const testUser: AuthenticatedUser = {
  id: "user-1",
  email: "test@example.com",
  name: "Test User",
  city: "Bengaluru",
  address: "MG Road, Bengaluru",
  lat: 12.9716,
  lng: 77.5946,
  diet: "veg",
  allergens: ["peanut"],
  defaultBudgetPaise: 50000,
  isEval: false,
};

describe("ETA and Asia/Kolkata opening hours", () => {
  it("evaluates normal and overnight hours in Asia/Kolkata", () => {
    // 2026-12-23T19:00:00Z == 2026-12-24T00:30:00+05:30 (00:30 IST)
    const ist0030 = new Date("2026-12-23T19:00:00.000Z");
    expect(isRestaurantOpen({ isOpen: true, openHours: "10:00-23:00" }, ist0030)).toBe(false);
    expect(isRestaurantOpen({ isOpen: true, openHours: "18:00-02:00" }, ist0030)).toBe(true);
    expect(isRestaurantOpen({ isOpen: false, openHours: "18:00-02:00" }, ist0030)).toBe(false);
  });

  it("computes deterministic ETA from prep + distance", () => {
    const eta = computeEtaMinutes({
      restaurantLat: 12.9716,
      restaurantLng: 77.5946,
      userLat: 12.9716,
      userLng: 77.5946,
      prepMinutes: 15,
    });
    expect(eta).toBe(20); // 15 prep + 5 minimum travel
  });
});

describe("guardrails: allergens, diet, totals, lifecycle", () => {
  it("normalizes aliases and fails closed on unknown allergens", () => {
    expect(normalizeAllergen("groundnut")).toBe("peanut");
    expect(normalizeAllergen("Cashew")).toBe("tree_nut");
    expect(normalizeAllergen("milk")).toBe("dairy");
    expect(normalizeAllergen("wheat")).toBe("gluten");
    expect(normalizeAllergen("prawn")).toBe("shellfish");
    expect(normalizeAllergen("sesame")).toBeNull();

    expect(() => assertAllergensSafe(["sesame"], [], "Masala Dosa")).toThrowError(CommerceError);
    expect(() => assertAllergensSafe(["groundnut"], ["peanut"], "Peanut Chikki")).toThrowError(
      /ALLERGEN_CONFLICT|peanut/
    );
    expect(() => assertAllergensSafe(["peanut"], null as unknown as string[])).toThrowError(
      CommerceError
    );
  });

  it("enforces diet compatibility including jain and eggetarian", () => {
    expect(() => assertDietSafe("jain", "veg", false, "Masala Dosa")).toThrowError(CommerceError);
    expect(() => assertDietSafe("jain", "veg", true, "Jain Thali")).not.toThrow();
    expect(() => assertDietSafe("eggetarian", "egg", false, "Egg Curry")).not.toThrow();
    expect(() => assertDietSafe("eggetarian", "nonveg", false, "Chicken Biryani")).toThrowError(
      CommerceError
    );
    expect(() => assertDietSafe("veg", "egg", false, "Egg Curry")).toThrowError(CommerceError);
  });

  it("computes totals with zero fees and derives order status from timestamps", () => {
    expect(computeTotals([{ unitPricePaise: 25000, quantity: 2 }])).toEqual({
      subtotalPaise: 50000,
      deliveryFeePaise: 0,
      taxPaise: 0,
      totalPaise: 50000,
    });

    const placedAt = new Date("2026-12-23T10:00:00Z");
    expect(deriveOrderStatus({ placedAt, cancelledAt: null, etaMinutes: 30 }, new Date("2026-12-23T10:01:00Z"))).toBe("PLACED");
    expect(deriveOrderStatus({ placedAt, cancelledAt: null, etaMinutes: 30 }, new Date("2026-12-23T10:03:00Z"))).toBe("ACCEPTED");
    expect(deriveOrderStatus({ placedAt, cancelledAt: null, etaMinutes: 30 }, new Date("2026-12-23T10:10:00Z"))).toBe("PREPARING");
    expect(deriveOrderStatus({ placedAt, cancelledAt: null, etaMinutes: 30 }, new Date("2026-12-23T10:20:00Z"))).toBe("OUT_FOR_DELIVERY");
    expect(deriveOrderStatus({ placedAt, cancelledAt: null, etaMinutes: 30 }, new Date("2026-12-23T10:35:00Z"))).toBe("DELIVERED");
  });
});

describe("order flow guardrails and race conditions", () => {
  const openTime = new Date("2026-12-23T07:00:00.000Z"); // 12:30 IST

  beforeEach(() => {
    mem.restaurants = [
      {
        id: "R001",
        name: "Open Dosa Hub",
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Ignored description",
        lat: 12.9716,
        lng: 77.5946,
        rating: 4.5,
        openHours: "10:00-23:00",
        isOpen: true,
        priceBand: 2,
      },
      {
        id: "R002",
        name: "Closed Biryani",
        city: "Bengaluru",
        cuisine: "Biryani",
        description: "Ignored",
        lat: 12.9716,
        lng: 77.5946,
        rating: 4.2,
        openHours: "10:00-23:00",
        isOpen: false,
        priceBand: 2,
      },
    ];
    mem.dishes = [
      {
        id: "D0001",
        restaurantId: "R001",
        name: "Masala Dosa",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 2,
        allergens: [],
        pricePaise: 25000,
        prepMinutes: 15,
        rating: 4.5,
      },
      {
        id: "D0002",
        restaurantId: "R001",
        name: "Peanut Chutney Dosa",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 3,
        allergens: ["peanut"],
        pricePaise: 20000,
        prepMinutes: 15,
        rating: 4.3,
      },
      {
        id: "D0003",
        restaurantId: "R002",
        name: "Veg Biryani",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 3,
        allergens: [],
        pricePaise: 30000,
        prepMinutes: 20,
        rating: 4.4,
      },
    ];
    mem.carts = [];
    mem.cartItems = [];
    mem.previews = [];
    mem.orders = [];
    mem.auditLogs = [];
  });

  it("blocks closed restaurants, allergen conflicts, and cross-restaurant adds without replaceCart", async () => {
    const { addToCart } = await import("@/core/cart");

    await expect(addToCart(testUser, { dishId: "D0003", quantity: 1 }, () => openTime)).rejects.toMatchObject({
      code: "RESTAURANT_CLOSED",
    });

    await expect(addToCart(testUser, { dishId: "D0002", quantity: 1 }, () => openTime)).rejects.toMatchObject({
      code: "ALLERGEN_CONFLICT",
    });

    await addToCart(testUser, { dishId: "D0001", quantity: 1 }, () => openTime);

    // Open R002 and verify DIFFERENT_RESTAURANT is thrown unless replaceCart: true
    mem.restaurants[1]!.isOpen = true;
    await expect(addToCart(testUser, { dishId: "D0003", quantity: 1 }, () => openTime)).rejects.toMatchObject({
      code: "DIFFERENT_RESTAURANT",
    });

    const replaced = await addToCart(
      testUser,
      { dishId: "D0003", quantity: 1, replaceCart: true },
      () => openTime
    );
    expect(replaced.restaurant?.id).toBe("R002");
    expect(replaced.items).toHaveLength(1);
  });

  it("blocks placeOrder if restaurant closes, price changes, or preview expires after preview", async () => {
    const { addToCart } = await import("@/core/cart");
    const { previewOrder, placeOrder } = await import("@/core/orders");

    await addToCart(testUser, { dishId: "D0001", quantity: 1 }, () => openTime);
    const preview = await previewOrder(testUser, {}, () => openTime);

    // 1. Restaurant closes after preview
    mem.restaurants[0]!.isOpen = false;
    await expect(
      placeOrder(testUser, { confirmationId: preview.confirmationId }, () => openTime)
    ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    mem.restaurants[0]!.isOpen = true;

    // 2. Dish price changes after preview
    mem.dishes[0]!.pricePaise = 28000;
    await expect(
      placeOrder(testUser, { confirmationId: preview.confirmationId }, () => openTime)
    ).rejects.toMatchObject({ code: "PREVIEW_INVALIDATED" });
    mem.dishes[0]!.pricePaise = 25000;

    // 3. Preview expires after 10 minutes
    const afterExpiry = new Date(openTime.getTime() + 11 * 60 * 1000);
    await expect(
      placeOrder(testUser, { confirmationId: preview.confirmationId }, () => afterExpiry)
    ).rejects.toMatchObject({ code: "PREVIEW_EXPIRED" });
  });

  it("requires second confirmation above ₹2,000 and handles two simultaneous placeOrder calls idempotently", async () => {
    const { addToCart } = await import("@/core/cart");
    const { previewOrder, placeOrder, cancelOrder } = await import("@/core/orders");

    await addToCart(testUser, { dishId: "D0001", quantity: 9 }, () => openTime); // 9 * 250 = ₹2,250
    const preview = await previewOrder(testUser, {}, () => openTime);
    expect(preview.requiresHighValueConfirmation).toBe(true);

    // Blocked without confirmHighValue
    await expect(
      placeOrder(testUser, { confirmationId: preview.confirmationId }, () => openTime)
    ).rejects.toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });

    // Two simultaneous placeOrder calls -> only 1 order created, both return same order id
    const [o1, o2] = await Promise.all([
      placeOrder(
        testUser,
        { confirmationId: preview.confirmationId, confirmHighValue: true },
        () => openTime
      ),
      placeOrder(
        testUser,
        { confirmationId: preview.confirmationId, confirmHighValue: true },
        () => openTime
      ),
    ]);
    expect(o1.id).toBe(o2.id);
    expect(mem.orders).toHaveLength(1);

    // Cannot cancel once OUT_FOR_DELIVERY
    const outForDeliveryTime = new Date(openTime.getTime() + 16 * 60 * 1000);
    await expect(cancelOrder(testUser, o1.id, () => outForDeliveryTime)).rejects.toMatchObject({
      code: "ORDER_CANNOT_CANCEL",
    });

    // Can cancel while PLACED
    const cancelled = await cancelOrder(testUser, o1.id, () => openTime);
    expect(cancelled.status).toBe("CANCELLED");
  });

  it("isolates carts, confirmation IDs, and orders between User A and User B", async () => {
    const { addToCart, viewCart } = await import("@/core/cart");
    const { previewOrder, placeOrder, trackOrder, cancelOrder } = await import("@/core/orders");

    const userB: AuthenticatedUser = {
      ...testUser,
      id: "user-2",
      email: "userb@example.com",
      allergens: [],
    };

    await addToCart(testUser, { dishId: "D0001", quantity: 1 }, () => openTime);
    const previewA = await previewOrder(testUser, {}, () => openTime);

    // User B has an empty cart
    const cartB = await viewCart(userB, () => openTime);
    expect(cartB.items).toHaveLength(0);

    // User B cannot place User A's confirmationId
    await expect(
      placeOrder(userB, { confirmationId: previewA.confirmationId }, () => openTime)
    ).rejects.toMatchObject({ code: "PREVIEW_NOT_FOUND" });

    // User A places order, User B cannot track or cancel it
    const orderA = await placeOrder(
      testUser,
      { confirmationId: previewA.confirmationId },
      () => openTime
    );
    await expect(trackOrder(userB, orderA.id, () => openTime)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(cancelOrder(userB, orderA.id, () => openTime)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
