import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthenticatedUser } from "@/core/auth";
import { addToCart, updateCartItem, viewCart } from "@/core/cart";
import { getMenu, searchRestaurants } from "@/core/catalog";
import { CommerceError } from "@/core/errors";
import { cancelOrder, previewOrder, placeOrder, trackOrder } from "@/core/orders";

const DishSchema = z.object({
  id: z.string(),
  restaurantId: z.string(),
  name: z.string(),
  vegType: z.enum(["veg", "egg", "nonveg"]),
  jainFriendly: z.boolean(),
  spiceLevel: z.number(),
  allergens: z.array(z.string()),
  pricePaise: z.number(),
  priceRupees: z.number(),
  prepMinutes: z.number(),
  etaMinutes: z.number(),
  rating: z.number(),
});

const CartItemSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  quantity: z.number(),
  unitPricePaise: z.number(),
  unitPriceRupees: z.number(),
  lineTotalPaise: z.number(),
  vegType: z.string(),
  jainFriendly: z.boolean(),
  allergens: z.array(z.string()),
});

const cartOutputShape = {
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      isOpenNow: z.boolean(),
    })
    .nullable(),
  items: z.array(CartItemSchema),
  itemCount: z.number(),
  subtotalPaise: z.number(),
  deliveryFeePaise: z.number(),
  taxPaise: z.number(),
  totalPaise: z.number(),
  totalRupees: z.number(),
  requiresHighValueConfirmation: z.boolean(),
};

const orderOutputShape = {
  id: z.string(),
  confirmationId: z.string(),
  restaurantId: z.string(),
  restaurantName: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  items: z.array(
    z.object({
      dishId: z.string(),
      dishName: z.string(),
      quantity: z.number(),
      unitPricePaise: z.number(),
      lineTotalPaise: z.number(),
    })
  ),
  subtotalPaise: z.number(),
  deliveryFeePaise: z.number(),
  taxPaise: z.number(),
  totalPaise: z.number(),
  totalRupees: z.number(),
  deliveryAddress: z.string(),
  etaMinutes: z.number(),
  placedAt: z.string(),
  cancelledAt: z.string().nullable(),
};

function okResult<T extends Record<string, unknown>>(data: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function errResult(err: unknown) {
  if (err instanceof CommerceError) {
    return {
      isError: true as const,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: { code: err.code, message: err.message, details: err.details },
          }),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : "Unexpected server error.";
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: { code: "INTERNAL_ERROR", message } }),
      },
    ],
  };
}

export function createTwiggyMcpServer(user: AuthenticatedUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search restaurants and matching dishes in the user's city with optional cuisine, diet, price, rating, spice, and ETA filters.",
      inputSchema: {
        query: z.string().optional().describe("Dish, cuisine, or restaurant name query"),
        city: z.string().optional().describe("City override (defaults to user profile city)"),
        cuisine: z.string().optional(),
        veg_only: z.boolean().optional(),
        jain_only: z.boolean().optional(),
        max_price_rupees: z.number().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_minutes: z.number().positive().optional(),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        open_only: z.boolean().optional(),
      },
      outputSchema: {
        restaurants: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            city: z.string(),
            cuisine: z.string(),
            rating: z.number(),
            openHours: z.string(),
            isOpen: z.boolean(),
            isOpenNow: z.boolean(),
            priceBand: z.number(),
            etaMinutes: z.number(),
            matchingDishes: z.array(DishSchema),
          })
        ),
      },
    },
    async (args) => {
      try {
        const restaurants = await searchRestaurants(user, {
          query: args.query,
          city: args.city,
          cuisine: args.cuisine,
          vegOnly: args.veg_only,
          jainOnly: args.jain_only,
          maxPriceRupees: args.max_price_rupees,
          minRating: args.min_rating,
          maxEtaMinutes: args.max_eta_minutes,
          minSpiceLevel: args.min_spice_level,
          maxSpiceLevel: args.max_spice_level,
          openOnly: args.open_only,
        });
        return okResult({ restaurants });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Menu",
      description: "Fetch the menu for a restaurant by ID (e.g. R001).",
      inputSchema: {
        restaurant_id: z.string().min(1),
        safe_only: z.boolean().optional().describe("Filter out dishes conflicting with user diet/allergens"),
      },
      outputSchema: {
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          lat: z.number(),
          lng: z.number(),
          rating: z.number(),
          openHours: z.string(),
          isOpen: z.boolean(),
          isOpenNow: z.boolean(),
          priceBand: z.number(),
        }),
        dishes: z.array(DishSchema),
      },
    },
    async (args) => {
      try {
        const menu = await getMenu(user, args.restaurant_id, { safeOnly: args.safe_only ?? true });
        return okResult(menu);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add to Cart",
      description:
        "Add a dish to the user's cart. Enforces open-restaurant, diet, allergen, and single-restaurant rules.",
      inputSchema: {
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).default(1),
        replace_cart: z
          .boolean()
          .optional()
          .describe("Set true only after user confirms replacing items from another restaurant"),
      },
      outputSchema: cartOutputShape,
    },
    async (args) => {
      try {
        const cart = await addToCart(user, {
          dishId: args.dish_id,
          quantity: args.quantity,
          replaceCart: args.replace_cart,
        });
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "update_cart_item",
    {
      title: "Update Cart Item",
      description: "Change the quantity of a dish in the cart, or set quantity to 0 to remove it.",
      inputSchema: {
        dish_id: z.string().min(1),
        quantity: z.number().int().min(0).max(50),
      },
      outputSchema: cartOutputShape,
    },
    async (args) => {
      try {
        const cart = await updateCartItem(user, {
          dishId: args.dish_id,
          quantity: args.quantity,
        });
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description: "View the current user's cart items and totals.",
      inputSchema: {},
      outputSchema: cartOutputShape,
    },
    async () => {
      try {
        const cart = await viewCart(user);
        return okResult(cart as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Validate the cart and generate a single-use, expiring confirmation_id bound to user, items, total, and address.",
      inputSchema: {
        delivery_address: z.string().min(3).max(250).optional(),
      },
      outputSchema: {
        confirmationId: z.string(),
        restaurant: z.object({ id: z.string(), name: z.string(), city: z.string() }),
        items: z.array(
          z.object({
            dishId: z.string(),
            dishName: z.string(),
            quantity: z.number(),
            unitPricePaise: z.number(),
            unitPriceRupees: z.number(),
            lineTotalPaise: z.number(),
            lineTotalRupees: z.number(),
          })
        ),
        subtotalPaise: z.number(),
        deliveryFeePaise: z.number(),
        taxPaise: z.number(),
        totalPaise: z.number(),
        totalRupees: z.number(),
        deliveryAddress: z.string(),
        etaMinutes: z.number(),
        expiresAt: z.string(),
        requiresHighValueConfirmation: z.boolean(),
      },
    },
    async (args) => {
      try {
        const preview = await previewOrder(user, {
          deliveryAddress: args.delivery_address,
        });
        return okResult(preview as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order using a valid confirmation_id from preview_order. Orders above ₹2,000 require confirm_high_value: true.",
      inputSchema: {
        confirmation_id: z.string().min(1),
        confirm_high_value: z.boolean().optional(),
      },
      outputSchema: orderOutputShape,
    },
    async (args) => {
      try {
        const order = await placeOrder(user, {
          confirmationId: args.confirmation_id,
          confirmHighValue: args.confirm_high_value,
        });
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description: "Get the current derived status and ETA of an order by order_id.",
      inputSchema: {
        order_id: z.string().min(1),
      },
      outputSchema: orderOutputShape,
    },
    async (args) => {
      try {
        const order = await trackOrder(user, args.order_id);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description: "Cancel an order if it is not yet out for delivery or delivered.",
      inputSchema: {
        order_id: z.string().min(1),
      },
      outputSchema: orderOutputShape,
    },
    async (args) => {
      try {
        const order = await cancelOrder(user, args.order_id);
        return okResult(order as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

export const mcpHandler = createMcpHandler((ctx) => {
  const user = ctx.authInfo?.extra?.user as AuthenticatedUser | undefined;
  if (!user) {
    throw new Error("Authenticated user missing from MCP request context.");
  }
  return createTwiggyMcpServer(user);
});
