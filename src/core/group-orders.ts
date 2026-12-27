import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  cartItems,
  carts,
  dishes,
  groupOrderItems,
  groupOrders,
  restaurants,
  type DietType,
  type GroupOrderStatus,
} from "@/db/schema";
import type { AuthenticatedUser } from "./auth";
import { addToCart, clearCart } from "./cart";
import { CommerceError } from "./errors";
import { isRestaurantOpen } from "./eta";
import {
  assertAllergensSafe,
  assertDietSafe,
  computeTotals,
  HIGH_VALUE_THRESHOLD_PAISE,
} from "./guardrails";

const GROUP_ORDER_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export function hashParticipantToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export interface GroupOrderParticipantItem {
  id: string;
  dishId: string;
  dishName: string;
  quantity: number;
  unitPricePaise: number;
  unitPriceRupees: number;
  lineTotalPaise: number;
  lineTotalRupees: number;
}

export interface GroupOrderParticipantGroup {
  participantName: string;
  isMine: boolean;
  subtotalPaise: number;
  subtotalRupees: number;
  items: GroupOrderParticipantItem[];
}

export interface GroupOrderView {
  id: string;
  shareCode: string;
  status: GroupOrderStatus;
  isExpired: boolean;
  expiresAt: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    openHours: string;
    isOpenNow: boolean;
  };
  participants: GroupOrderParticipantGroup[];
  itemCount: number;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  totalRupees: number;
  requiresHighValueConfirmation: boolean;
}

export async function createGroupOrder(
  hostUser: AuthenticatedUser,
  input: { restaurantId?: string } = {},
  clock: () => Date = () => new Date()
): Promise<GroupOrderView> {
  const db = getDb();
  const now = clock();

  const [hostCart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, hostUser.id))
    .limit(1);

  const restaurantId = input.restaurantId ?? hostCart?.restaurantId ?? null;
  if (!restaurantId) {
    throw new CommerceError(
      "EMPTY_CART",
      "Add a dish to your cart or select a restaurant before starting a group order.",
      400
    );
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!rest) {
    throw new CommerceError("NOT_FOUND", `Restaurant ${restaurantId} not found.`, 404);
  }

  if (!isRestaurantOpen(rest, now)) {
    throw new CommerceError("RESTAURANT_CLOSED", `${rest.name} is currently closed.`, 400);
  }

  const shareCode = crypto.randomBytes(9).toString("base64url");
  const expiresAt = new Date(now.getTime() + GROUP_ORDER_TTL_MS);

  const [created] = await db
    .insert(groupOrders)
    .values({
      shareCode,
      hostUserId: hostUser.id,
      restaurantId: rest.id,
      status: "OPEN",
      expiresAt,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  if (!created) {
    throw new Error("Failed to create group order.");
  }

  // Seed host's existing cart items into the group order if they belong to this restaurant
  if (hostCart && hostCart.restaurantId === rest.id) {
    const existingCartItems = await db
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, hostCart.id));

    if (existingCartItems.length > 0) {
      const hostTokenHash = hashParticipantToken(`host:${hostUser.id}`);
      const hostName = hostUser.name?.trim() || hostUser.email?.split("@")[0] || "Host";
      await db.insert(groupOrderItems).values(
        existingCartItems.map((ci) => ({
          groupOrderId: created.id,
          participantName: hostName,
          participantTokenHash: hostTokenHash,
          dishId: ci.dishId,
          quantity: ci.quantity,
          createdAt: now,
          updatedAt: now,
        }))
      );
    }
  }

  return getGroupOrderView(shareCode, `host:${hostUser.id}`, clock);
}

export async function getGroupOrderView(
  shareCode: string,
  participantToken?: string,
  clock: () => Date = () => new Date()
): Promise<GroupOrderView> {
  const db = getDb();
  const now = clock();

  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.shareCode, shareCode))
    .limit(1);

  if (!group) {
    throw new CommerceError("NOT_FOUND", "Group order link not found.", 404);
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, group.restaurantId))
    .limit(1);

  if (!rest) {
    throw new CommerceError("NOT_FOUND", "Restaurant not found.", 404);
  }

  const rows = await db
    .select({
      id: groupOrderItems.id,
      participantName: groupOrderItems.participantName,
      participantTokenHash: groupOrderItems.participantTokenHash,
      dishId: groupOrderItems.dishId,
      quantity: groupOrderItems.quantity,
      dishName: dishes.name,
      pricePaise: dishes.pricePaise,
    })
    .from(groupOrderItems)
    .innerJoin(dishes, eq(groupOrderItems.dishId, dishes.id))
    .where(eq(groupOrderItems.groupOrderId, group.id))
    .orderBy(asc(groupOrderItems.createdAt));

  const callerHash = participantToken ? hashParticipantToken(participantToken) : null;
  const byParticipant = new Map<string, GroupOrderParticipantGroup>();

  for (const row of rows) {
    const key = `${row.participantTokenHash}:${row.participantName}`;
    let entry = byParticipant.get(key);
    if (!entry) {
      entry = {
        participantName: row.participantName,
        isMine: callerHash !== null && row.participantTokenHash === callerHash,
        subtotalPaise: 0,
        subtotalRupees: 0,
        items: [],
      };
      byParticipant.set(key, entry);
    }

    const lineTotalPaise = row.pricePaise * row.quantity;
    entry.items.push({
      id: row.id,
      dishId: row.dishId,
      dishName: row.dishName,
      quantity: row.quantity,
      unitPricePaise: row.pricePaise,
      unitPriceRupees: row.pricePaise / 100,
      lineTotalPaise,
      lineTotalRupees: lineTotalPaise / 100,
    });
    entry.subtotalPaise += lineTotalPaise;
    entry.subtotalRupees = entry.subtotalPaise / 100;
  }

  const allItems = rows.map((r) => ({ unitPricePaise: r.pricePaise, quantity: r.quantity }));
  const totals = computeTotals(allItems);
  const itemCount = rows.reduce((sum, r) => sum + r.quantity, 0);

  return {
    id: group.id,
    shareCode: group.shareCode,
    status: group.status,
    isExpired: group.expiresAt.getTime() <= now.getTime(),
    expiresAt: group.expiresAt.toISOString(),
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      rating: rest.rating,
      openHours: rest.openHours,
      isOpenNow: isRestaurantOpen(rest, now),
    },
    participants: Array.from(byParticipant.values()),
    itemCount,
    ...totals,
    totalRupees: totals.totalPaise / 100,
    requiresHighValueConfirmation: totals.totalPaise > HIGH_VALUE_THRESHOLD_PAISE,
  };
}

export async function addGroupOrderItem(
  shareCode: string,
  input: {
    participantName: string;
    participantToken: string;
    dishId: string;
    quantity: number;
    diet?: DietType;
    allergens?: string[];
  },
  clock: () => Date = () => new Date()
): Promise<GroupOrderView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 50) {
    throw new CommerceError("VALIDATION_ERROR", "Quantity must be between 1 and 50.", 400);
  }

  const db = getDb();
  const now = clock();

  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.shareCode, shareCode))
    .limit(1);

  if (!group) {
    throw new CommerceError("NOT_FOUND", "Group order link not found.", 404);
  }
  if (group.status !== "OPEN") {
    throw new CommerceError("GROUP_LOCKED", "This group order is already locked or placed.", 409);
  }
  if (group.expiresAt.getTime() <= now.getTime()) {
    throw new CommerceError("GROUP_EXPIRED", "This group order link has expired.", 410);
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, group.restaurantId))
    .limit(1);
  if (!rest || !isRestaurantOpen(rest, now)) {
    throw new CommerceError("RESTAURANT_CLOSED", `${rest?.name ?? "Restaurant"} is currently closed.`, 400);
  }

  const [dish] = await db
    .select()
    .from(dishes)
    .where(eq(dishes.id, input.dishId))
    .limit(1);
  if (!dish) {
    throw new CommerceError("NOT_FOUND", `Dish ${input.dishId} not found.`, 404);
  }
  if (dish.restaurantId !== group.restaurantId) {
    throw new CommerceError(
      "DIFFERENT_RESTAURANT",
      `This group order is locked to ${rest.name}.`,
      409
    );
  }

  if (input.diet) {
    assertDietSafe(input.diet, dish.vegType, dish.jainFriendly, dish.name);
  }
  if (input.allergens && input.allergens.length > 0) {
    assertAllergensSafe(input.allergens, dish.allergens, dish.name);
  }

  const tokenHash = hashParticipantToken(input.participantToken);
  const cleanName = input.participantName.trim().slice(0, 40) || "Friend";

  const [existing] = await db
    .select()
    .from(groupOrderItems)
    .where(
      and(
        eq(groupOrderItems.groupOrderId, group.id),
        eq(groupOrderItems.participantTokenHash, tokenHash),
        eq(groupOrderItems.dishId, dish.id)
      )
    )
    .limit(1);

  if (existing) {
    const newQty = Math.min(50, existing.quantity + input.quantity);
    await db
      .update(groupOrderItems)
      .set({ quantity: newQty, participantName: cleanName, updatedAt: now })
      .where(eq(groupOrderItems.id, existing.id));
  } else {
    await db.insert(groupOrderItems).values({
      groupOrderId: group.id,
      participantName: cleanName,
      participantTokenHash: tokenHash,
      dishId: dish.id,
      quantity: input.quantity,
      createdAt: now,
      updatedAt: now,
    });
  }

  await db.update(groupOrders).set({ updatedAt: now }).where(eq(groupOrders.id, group.id));
  return getGroupOrderView(shareCode, input.participantToken, clock);
}

export async function updateGroupOrderItem(
  shareCode: string,
  input: {
    participantToken: string;
    itemId: string;
    quantity: number;
  },
  clock: () => Date = () => new Date()
): Promise<GroupOrderView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 50) {
    throw new CommerceError("VALIDATION_ERROR", "Quantity must be between 0 and 50.", 400);
  }

  const db = getDb();
  const now = clock();

  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.shareCode, shareCode))
    .limit(1);

  if (!group) {
    throw new CommerceError("NOT_FOUND", "Group order link not found.", 404);
  }
  if (group.status !== "OPEN") {
    throw new CommerceError("GROUP_LOCKED", "This group order is already locked or placed.", 409);
  }
  if (group.expiresAt.getTime() <= now.getTime()) {
    throw new CommerceError("GROUP_EXPIRED", "This group order link has expired.", 410);
  }

  const tokenHash = hashParticipantToken(input.participantToken);
  const [item] = await db
    .select()
    .from(groupOrderItems)
    .where(and(eq(groupOrderItems.id, input.itemId), eq(groupOrderItems.groupOrderId, group.id)))
    .limit(1);

  if (!item) {
    throw new CommerceError("NOT_FOUND", "Item not found in this group order.", 404);
  }
  if (item.participantTokenHash !== tokenHash) {
    throw new CommerceError("FORBIDDEN", "You can only edit items you added.", 403);
  }

  if (input.quantity === 0) {
    await db.delete(groupOrderItems).where(eq(groupOrderItems.id, item.id));
  } else {
    await db
      .update(groupOrderItems)
      .set({ quantity: input.quantity, updatedAt: now })
      .where(eq(groupOrderItems.id, item.id));
  }

  await db.update(groupOrders).set({ updatedAt: now }).where(eq(groupOrders.id, group.id));
  return getGroupOrderView(shareCode, input.participantToken, clock);
}

export async function lockAndImportGroupOrder(
  hostUser: AuthenticatedUser,
  shareCode: string,
  clock: () => Date = () => new Date()
) {
  const db = getDb();
  const now = clock();

  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.shareCode, shareCode))
    .limit(1);

  if (!group) {
    throw new CommerceError("NOT_FOUND", "Group order link not found.", 404);
  }
  if (group.hostUserId !== hostUser.id) {
    throw new CommerceError("FORBIDDEN", "Only the group host can import and checkout.", 403);
  }
  if (group.expiresAt.getTime() <= now.getTime()) {
    throw new CommerceError("GROUP_EXPIRED", "This group order link has expired.", 410);
  }

  const rows = await db
    .select({
      dishId: groupOrderItems.dishId,
      quantity: groupOrderItems.quantity,
    })
    .from(groupOrderItems)
    .where(eq(groupOrderItems.groupOrderId, group.id));

  if (rows.length === 0) {
    throw new CommerceError("EMPTY_CART", "No items have been added to this group order yet.", 400);
  }

  const aggregated = new Map<string, number>();
  for (const r of rows) {
    aggregated.set(r.dishId, Math.min(50, (aggregated.get(r.dishId) ?? 0) + r.quantity));
  }

  await clearCart(hostUser.id, clock);
  let latestCart = null;
  for (const [dishId, quantity] of aggregated.entries()) {
    latestCart = await addToCart(hostUser, { dishId, quantity, replaceCart: true }, clock);
  }

  await db
    .update(groupOrders)
    .set({ status: "LOCKED", updatedAt: now })
    .where(eq(groupOrders.id, group.id));

  return latestCart;
}
