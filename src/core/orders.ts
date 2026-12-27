import crypto from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import {
  cartItems,
  carts,
  dishes,
  orderPreviews,
  orders,
  restaurants,
  type DietType,
  type OrderItemSnapshot,
} from "@/db/schema";
import { logAudit } from "./audit";
import type { AuthenticatedUser } from "./auth";
import { clearCart, type SessionConstraints } from "./cart";
import { resolveCity } from "./cities";
import { CommerceError } from "./errors";
import { computeEtaMinutes, isRestaurantOpen } from "./eta";
import {
  assertAllergensSafe,
  assertDietSafe,
  computeTotals,
  HIGH_VALUE_THRESHOLD_PAISE,
} from "./guardrails";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

const PREVIEW_TTL_MS = 10 * 60 * 1000;

function stricterDiet(profileDiet: DietType, sessionDiet?: DietType): DietType {
  if (!sessionDiet) return profileDiet;
  const rank: Record<DietType, number> = { jain: 4, veg: 3, eggetarian: 2, nonveg: 1 };
  return rank[sessionDiet] > rank[profileDiet] ? sessionDiet : profileDiet;
}

export function deriveOrderStatus(
  order: { placedAt: Date; cancelledAt: Date | null; etaMinutes: number },
  now: Date = new Date()
): OrderStatus {
  if (order.cancelledAt) return "CANCELLED";
  const elapsedMin = (now.getTime() - order.placedAt.getTime()) / 60_000;
  if (elapsedMin < 2) return "PLACED";
  if (elapsedMin < 5) return "ACCEPTED";
  if (elapsedMin < 15) return "PREPARING";
  if (elapsedMin < order.etaMinutes) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

function normalizeItemsSnapshot(items: OrderItemSnapshot[]): string {
  return JSON.stringify(
    [...items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => ({
        dishId: i.dishId,
        quantity: i.quantity,
        unitPricePaise: i.unitPricePaise,
      }))
  );
}

export async function previewOrder(
  user: AuthenticatedUser,
  input: { deliveryAddress?: string } & SessionConstraints = {},
  clock: () => Date = () => new Date()
) {
  const db = getDb();
  const now = clock();

  const [cart] = await db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
  if (!cart || !cart.restaurantId) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);
  if (!rest) {
    throw new CommerceError("NOT_FOUND", "Restaurant not found.", 404);
  }

  if (!isRestaurantOpen(rest, now)) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "RESTAURANT_CLOSED",
      details: { restaurantId: rest.id, stage: "preview" },
    });
    throw new CommerceError("RESTAURANT_CLOSED", `${rest.name} is currently closed.`, 400);
  }

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  const effectiveDiet = stricterDiet(user.diet, input.sessionDiet);
  const effectiveAllergens = Array.from(
    new Set([...user.allergens, ...(input.sessionAllergens ?? [])])
  ).sort();

  const itemsSnapshot: OrderItemSnapshot[] = [];
  for (const row of rows) {
    try {
      assertDietSafe(effectiveDiet, row.dish.vegType, row.dish.jainFriendly, row.dish.name);
      assertAllergensSafe(effectiveAllergens, row.dish.allergens, row.dish.name);
    } catch (err) {
      if (err instanceof CommerceError) {
        await logAudit({
          userId: user.id,
          action: "BLOCKED",
          reasonCode: err.code,
          details: { dishId: row.dishId, stage: "preview", ...err.details },
        });
      }
      throw err;
    }

    itemsSnapshot.push({
      dishId: row.dishId,
      dishName: row.dish.name,
      quantity: row.quantity,
      unitPricePaise: row.dish.pricePaise,
      lineTotalPaise: row.dish.pricePaise * row.quantity,
    });
  }

  const totals = computeTotals(itemsSnapshot);
  const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
  const cityCoords = resolveCity(user.city);
  const etaMinutes = computeEtaMinutes({
    restaurantLat: rest.lat,
    restaurantLng: rest.lng,
    userLat: user.lat ?? cityCoords?.lat ?? 12.9716,
    userLng: user.lng ?? cityCoords?.lng ?? 77.5946,
    prepMinutes: maxPrep,
  });

  const addressSnapshot = input.deliveryAddress?.trim() || user.address;
  const confirmationId = `cfm_${crypto.randomBytes(16).toString("hex")}`;
  const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS);

  await db.insert(orderPreviews).values({
    confirmationId,
    userId: user.id,
    restaurantId: rest.id,
    itemsSnapshot,
    subtotalPaise: totals.subtotalPaise,
    deliveryFeePaise: totals.deliveryFeePaise,
    taxPaise: totals.taxPaise,
    totalPaise: totals.totalPaise,
    addressSnapshot,
    profileSnapshot: {
      diet: effectiveDiet,
      allergens: effectiveAllergens,
      city: user.city,
    },
    expiresAt,
  });

  await logAudit({
    userId: user.id,
    action: "PREVIEW",
    details: { confirmationId, restaurantId: rest.id, totalPaise: totals.totalPaise },
  });

  return {
    confirmationId,
    restaurant: { id: rest.id, name: rest.name, city: rest.city },
    items: itemsSnapshot.map((i) => ({
      ...i,
      unitPriceRupees: i.unitPricePaise / 100,
      lineTotalRupees: i.lineTotalPaise / 100,
    })),
    ...totals,
    totalRupees: totals.totalPaise / 100,
    deliveryAddress: addressSnapshot,
    etaMinutes,
    expiresAt: expiresAt.toISOString(),
    requiresHighValueConfirmation: totals.totalPaise > HIGH_VALUE_THRESHOLD_PAISE,
  };
}

function formatOrderResponse(
  order: typeof orders.$inferSelect,
  restName: string,
  now: Date
) {
  return {
    id: order.id,
    confirmationId: order.confirmationId,
    restaurantId: order.restaurantId,
    restaurantName: restName,
    status: deriveOrderStatus(order, now),
    items: order.itemsSnapshot,
    subtotalPaise: order.subtotalPaise,
    deliveryFeePaise: order.deliveryFeePaise,
    taxPaise: order.taxPaise,
    totalPaise: order.totalPaise,
    totalRupees: order.totalPaise / 100,
    deliveryAddress: order.deliveryAddress,
    etaMinutes: order.etaMinutes,
    placedAt: order.placedAt.toISOString(),
    cancelledAt: order.cancelledAt ? order.cancelledAt.toISOString() : null,
  };
}

export async function placeOrder(
  user: AuthenticatedUser,
  input: {
    confirmationId: string;
    confirmHighValue?: boolean;
  } & SessionConstraints,
  clock: () => Date = () => new Date()
) {
  const db = getDb();
  const now = clock();

  const [preview] = await db
    .select()
    .from(orderPreviews)
    .where(
      and(
        eq(orderPreviews.confirmationId, input.confirmationId),
        eq(orderPreviews.userId, user.id)
      )
    )
    .limit(1);

  if (!preview) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "PREVIEW_NOT_FOUND",
      details: { confirmationId: input.confirmationId },
    });
    throw new CommerceError("PREVIEW_NOT_FOUND", "Confirmation ID not found for this user.", 404);
  }

  // Idempotent retry: already consumed -> return the same order
  if (preview.consumedAt && preview.orderId) {
    const [existingOrder] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, preview.orderId), eq(orders.userId, user.id)))
      .limit(1);
    if (existingOrder) {
      const [rest] = await db
        .select({ name: restaurants.name })
        .from(restaurants)
        .where(eq(restaurants.id, existingOrder.restaurantId))
        .limit(1);
      return formatOrderResponse(existingOrder, rest?.name ?? existingOrder.restaurantId, now);
    }
  }

  if (preview.consumedAt) {
    throw new CommerceError("PREVIEW_INVALIDATED", "This confirmation ID has already been used.", 409);
  }

  if (preview.expiresAt.getTime() <= now.getTime()) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "PREVIEW_EXPIRED",
      details: { confirmationId: input.confirmationId },
    });
    throw new CommerceError("PREVIEW_EXPIRED", "Order preview expired. Please preview again.", 400);
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, preview.restaurantId))
    .limit(1);
  if (!rest || !isRestaurantOpen(rest, now)) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "RESTAURANT_CLOSED",
      details: { restaurantId: preview.restaurantId, stage: "place" },
    });
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${rest?.name ?? "Restaurant"} is closed and cannot accept orders.`,
      400
    );
  }

  // Verify cart, prices, and profile haven't changed since preview
  const [cart] = await db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
  if (!cart || cart.restaurantId !== preview.restaurantId) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "PREVIEW_INVALIDATED",
      details: { reason: "cart_restaurant_changed" },
    });
    throw new CommerceError(
      "PREVIEW_INVALIDATED",
      "Cart changed since preview. Please preview your order again.",
      409
    );
  }

  const currentRows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  const currentSnapshot: OrderItemSnapshot[] = currentRows.map((r) => ({
    dishId: r.dishId,
    dishName: r.dish.name,
    quantity: r.quantity,
    unitPricePaise: r.dish.pricePaise,
    lineTotalPaise: r.dish.pricePaise * r.quantity,
  }));

  if (normalizeItemsSnapshot(currentSnapshot) !== normalizeItemsSnapshot(preview.itemsSnapshot)) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "PREVIEW_INVALIDATED",
      details: { reason: "cart_or_price_changed" },
    });
    throw new CommerceError(
      "PREVIEW_INVALIDATED",
      "Cart items or dish prices changed since preview. Please preview your order again.",
      409
    );
  }

  const effectiveDiet = stricterDiet(user.diet, input.sessionDiet);
  const effectiveAllergens = Array.from(
    new Set([...user.allergens, ...(input.sessionAllergens ?? [])])
  ).sort();
  if (
    effectiveDiet !== preview.profileSnapshot.diet ||
    JSON.stringify(effectiveAllergens) !== JSON.stringify([...preview.profileSnapshot.allergens].sort())
  ) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "PREVIEW_INVALIDATED",
      details: { reason: "profile_changed" },
    });
    throw new CommerceError(
      "PREVIEW_INVALIDATED",
      "Diet or allergen profile changed since preview. Please preview again.",
      409
    );
  }

  for (const row of currentRows) {
    assertDietSafe(effectiveDiet, row.dish.vegType, row.dish.jainFriendly, row.dish.name);
    assertAllergensSafe(effectiveAllergens, row.dish.allergens, row.dish.name);
  }

  if (preview.totalPaise > HIGH_VALUE_THRESHOLD_PAISE && input.confirmHighValue !== true) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      details: { totalPaise: preview.totalPaise },
    });
    throw new CommerceError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total ₹${preview.totalPaise / 100} exceeds ₹2,000. Explicit second confirmation (confirm_high_value: true) is required.`,
      400
    );
  }

  // Atomic single-use consumption
  const consumed = await db
    .update(orderPreviews)
    .set({ consumedAt: now })
    .where(and(eq(orderPreviews.id, preview.id), isNull(orderPreviews.consumedAt)))
    .returning();

  if (consumed.length === 0) {
    const [reread] = await db
      .select()
      .from(orderPreviews)
      .where(eq(orderPreviews.id, preview.id))
      .limit(1);
    if (reread?.orderId) {
      const [existingOrder] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, reread.orderId), eq(orders.userId, user.id)))
        .limit(1);
      if (existingOrder) {
        return formatOrderResponse(existingOrder, rest.name, now);
      }
    }
    throw new CommerceError("CONFLICT", "Order placement already in progress.", 409);
  }

  const maxPrep = Math.max(...currentRows.map((r) => r.dish.prepMinutes));
  const cityCoords = resolveCity(user.city);
  const etaMinutes = computeEtaMinutes({
    restaurantLat: rest.lat,
    restaurantLng: rest.lng,
    userLat: user.lat ?? cityCoords?.lat ?? 12.9716,
    userLng: user.lng ?? cityCoords?.lng ?? 77.5946,
    prepMinutes: maxPrep,
  });

  const [createdOrder] = await db
    .insert(orders)
    .values({
      userId: user.id,
      restaurantId: rest.id,
      confirmationId: preview.confirmationId,
      itemsSnapshot: preview.itemsSnapshot,
      subtotalPaise: preview.subtotalPaise,
      deliveryFeePaise: preview.deliveryFeePaise,
      taxPaise: preview.taxPaise,
      totalPaise: preview.totalPaise,
      deliveryAddress: preview.addressSnapshot,
      etaMinutes,
      placedAt: now,
    })
    .returning();

  if (!createdOrder) throw new Error("Failed to insert order");

  await db
    .update(orderPreviews)
    .set({ orderId: createdOrder.id })
    .where(eq(orderPreviews.id, preview.id));

  await clearCart(user.id, clock);

  await logAudit({
    userId: user.id,
    action: "PLACE",
    details: { orderId: createdOrder.id, confirmationId: preview.confirmationId, totalPaise: preview.totalPaise },
  });

  return formatOrderResponse(createdOrder, rest.name, now);
}

export async function trackOrder(
  user: AuthenticatedUser,
  orderId: string,
  clock: () => Date = () => new Date()
) {
  const db = getDb();
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new CommerceError("NOT_FOUND", `Order ${orderId} not found.`, 404);
  }

  const [rest] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);

  return formatOrderResponse(order, rest?.name ?? order.restaurantId, clock());
}

export async function listUserOrders(
  user: AuthenticatedUser,
  clock: () => Date = () => new Date()
) {
  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  if (rows.length === 0) return [];
  const restRows = await db.select({ id: restaurants.id, name: restaurants.name }).from(restaurants);
  const nameMap = new Map(restRows.map((r) => [r.id, r.name]));

  return rows.map((o) => formatOrderResponse(o, nameMap.get(o.restaurantId) ?? o.restaurantId, clock()));
}

export async function getUserOrderMemory(userId: string): Promise<string[]> {
  const db = getDb();
  const past = await db
    .select({
      restaurantId: orders.restaurantId,
      itemsSnapshot: orders.itemsSnapshot,
      cancelledAt: orders.cancelledAt,
    })
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(10);

  const restIds = Array.from(new Set(past.filter((o) => !o.cancelledAt).map((o) => o.restaurantId)));
  if (restIds.length === 0) return [];

  const restRows = await db
    .select({ id: restaurants.id, name: restaurants.name })
    .from(restaurants);
  const nameMap = new Map(restRows.map((r) => [r.id, r.name]));

  const summaries: string[] = [];
  for (const ord of past) {
    if (ord.cancelledAt) continue;
    const rName = nameMap.get(ord.restaurantId) ?? ord.restaurantId;
    const items = ord.itemsSnapshot.map((i) => `${i.quantity}x ${i.dishName}`).join(", ");
    if (items) summaries.push(`${rName}: ${items}`);
    if (summaries.length >= 3) break;
  }
  return summaries;
}

export async function cancelOrder(
  user: AuthenticatedUser,
  orderId: string,
  clock: () => Date = () => new Date()
) {
  const db = getDb();
  const now = clock();

  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new CommerceError("NOT_FOUND", `Order ${orderId} not found.`, 404);
  }

  const currentStatus = deriveOrderStatus(order, now);
  if (currentStatus === "OUT_FOR_DELIVERY" || currentStatus === "DELIVERED") {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "ORDER_CANNOT_CANCEL",
      details: { orderId, status: currentStatus },
    });
    throw new CommerceError(
      "ORDER_CANNOT_CANCEL",
      `Order cannot be cancelled because it is already ${currentStatus}.`,
      400
    );
  }

  if (currentStatus === "CANCELLED") {
    return formatOrderResponse(order, order.restaurantId, now);
  }

  const [updated] = await db
    .update(orders)
    .set({ cancelledAt: now })
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .returning();

  await logAudit({
    userId: user.id,
    action: "CANCEL",
    details: { orderId },
  });

  return formatOrderResponse(updated ?? order, order.restaurantId, now);
}
