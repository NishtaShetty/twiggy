import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { cartItems, carts, dishes, restaurants, type DietType } from "@/db/schema";
import { logAudit } from "./audit";
import type { AuthenticatedUser } from "./auth";
import { CommerceError } from "./errors";
import { isRestaurantOpen } from "./eta";
import {
  assertAllergensSafe,
  assertDietSafe,
  computeTotals,
  HIGH_VALUE_THRESHOLD_PAISE,
} from "./guardrails";

export interface CartItemView {
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  unitPriceRupees: number;
  lineTotalPaise: number;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
}

export interface CartView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpenNow: boolean;
  } | null;
  items: CartItemView[];
  itemCount: number;
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  totalRupees: number;
  requiresHighValueConfirmation: boolean;
}

export interface SessionConstraints {
  sessionDiet?: DietType;
  sessionAllergens?: string[];
}

function stricterDiet(profileDiet: DietType, sessionDiet?: DietType): DietType {
  if (!sessionDiet) return profileDiet;
  const rank: Record<DietType, number> = { jain: 4, veg: 3, eggetarian: 2, nonveg: 1 };
  return rank[sessionDiet] > rank[profileDiet] ? sessionDiet : profileDiet;
}

export async function viewCart(
  user: AuthenticatedUser,
  clock: () => Date = () => new Date()
): Promise<CartView> {
  const db = getDb();
  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (!cart || !cart.restaurantId) {
    return {
      restaurant: null,
      items: [],
      itemCount: 0,
      subtotalPaise: 0,
      deliveryFeePaise: 0,
      taxPaise: 0,
      totalPaise: 0,
      totalRupees: 0,
      requiresHighValueConfirmation: false,
    };
  }

  const [rest] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      isOpen: restaurants.isOpen,
      openHours: restaurants.openHours,
    })
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      pricePaise: dishes.pricePaise,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  const items: CartItemView[] = rows.map((r) => ({
    dishId: r.dishId,
    name: r.name,
    quantity: r.quantity,
    unitPricePaise: r.pricePaise,
    unitPriceRupees: r.pricePaise / 100,
    lineTotalPaise: r.pricePaise * r.quantity,
    vegType: r.vegType,
    jainFriendly: r.jainFriendly,
    allergens: r.allergens,
  }));

  const totals = computeTotals(items);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return {
    restaurant: rest
      ? {
          id: rest.id,
          name: rest.name,
          city: rest.city,
          cuisine: rest.cuisine,
          isOpenNow: isRestaurantOpen(rest, clock()),
        }
      : null,
    items,
    itemCount,
    ...totals,
    totalRupees: totals.totalPaise / 100,
    requiresHighValueConfirmation: totals.totalPaise > HIGH_VALUE_THRESHOLD_PAISE,
  };
}

export async function addToCart(
  user: AuthenticatedUser,
  input: { dishId: string; quantity: number; replaceCart?: boolean } & SessionConstraints,
  clock: () => Date = () => new Date()
): Promise<CartView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 50) {
    throw new CommerceError("VALIDATION_ERROR", "Quantity must be an integer between 1 and 50.", 400);
  }

  const db = getDb();
  const [dish] = await db.select().from(dishes).where(eq(dishes.id, input.dishId)).limit(1);
  if (!dish) {
    throw new CommerceError("NOT_FOUND", `Dish ${input.dishId} not found.`, 404);
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId))
    .limit(1);

  if (!rest) {
    throw new CommerceError("NOT_FOUND", `Restaurant ${dish.restaurantId} not found.`, 404);
  }

  if (!isRestaurantOpen(rest, clock())) {
    await logAudit({
      userId: user.id,
      action: "BLOCKED",
      reasonCode: "RESTAURANT_CLOSED",
      details: { restaurantId: rest.id, dishId: dish.id },
    });
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${rest.name} is currently closed and cannot accept orders.`,
      400
    );
  }

  const effectiveDiet = stricterDiet(user.diet, input.sessionDiet);
  const effectiveAllergens = [...user.allergens, ...(input.sessionAllergens ?? [])];

  try {
    assertDietSafe(effectiveDiet, dish.vegType, dish.jainFriendly, dish.name);
    assertAllergensSafe(effectiveAllergens, dish.allergens, dish.name);
  } catch (err) {
    if (err instanceof CommerceError) {
      await logAudit({
        userId: user.id,
        action: "BLOCKED",
        reasonCode: err.code,
        details: { dishId: dish.id, restaurantId: rest.id, ...err.details },
      });
    }
    throw err;
  }

  let [cart] = await db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
  if (!cart) {
    const [inserted] = await db
      .insert(carts)
      .values({ userId: user.id, restaurantId: rest.id })
      .returning();
    cart = inserted;
  }

  if (!cart) throw new Error("Failed to initialize cart");

  const existingItems = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (existingItems.length > 0 && cart.restaurantId && cart.restaurantId !== rest.id) {
    if (!input.replaceCart) {
      throw new CommerceError(
        "DIFFERENT_RESTAURANT",
        `Your cart currently has items from another restaurant. Confirm replacing the cart to add from ${rest.name}.`,
        409,
        { currentRestaurantId: cart.restaurantId, newRestaurantId: rest.id }
      );
    }
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  }

  await db
    .update(carts)
    .set({ restaurantId: rest.id, updatedAt: clock() })
    .where(eq(carts.id, cart.id));

  const existingSameDish = existingItems.find((i) => i.dishId === dish.id && cart.restaurantId === rest.id);
  if (existingSameDish) {
    await db
      .update(cartItems)
      .set({ quantity: existingSameDish.quantity + input.quantity })
      .where(eq(cartItems.id, existingSameDish.id));
  } else {
    await db.insert(cartItems).values({
      cartId: cart.id,
      dishId: dish.id,
      quantity: input.quantity,
    });
  }

  return viewCart(user, clock);
}

export async function updateCartItem(
  user: AuthenticatedUser,
  input: { dishId: string; quantity: number },
  clock: () => Date = () => new Date()
): Promise<CartView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 50) {
    throw new CommerceError("VALIDATION_ERROR", "Quantity must be an integer between 0 and 50.", 400);
  }

  const db = getDb();
  const [cart] = await db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
  if (!cart) {
    throw new CommerceError("NOT_FOUND", "Cart is empty.", 404);
  }

  if (input.quantity === 0) {
    await db
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dishId)));
  } else {
    const updated = await db
      .update(cartItems)
      .set({ quantity: input.quantity })
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dishId)))
      .returning();
    if (updated.length === 0) {
      throw new CommerceError("NOT_FOUND", `Dish ${input.dishId} is not in your cart.`, 404);
    }
  }

  const remaining = await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
  if (remaining.length === 0) {
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: clock() })
      .where(eq(carts.id, cart.id));
  }

  return viewCart(user, clock);
}

export async function clearCart(userId: string, clock: () => Date = () => new Date()): Promise<void> {
  const db = getDb();
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  if (!cart) return;
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: clock() })
    .where(eq(carts.id, cart.id));
}
