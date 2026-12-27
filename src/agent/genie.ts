import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { AuthenticatedUser } from "@/core/auth";
import { createTwiggyMcpServer } from "@/mcp/server";
import { checkGenieConsentGate } from "./consent";

export function getGeminiModelChain() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set in environment.");
  }
  const google = createGoogleGenerativeAI({ apiKey });
  const primary = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const ids = Array.from(
    new Set([primary, "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash"])
  );
  return ids.map((id) => ({ id, model: google(id) }));
}

export function getGeminiModel() {
  return getGeminiModelChain()[0]!.model;
}

export function buildGenieSystemPrompt(
  user: AuthenticatedUser,
  pastOrderMemory: string[] = [],
  mealContext?: string
): string {
  const memoryLine =
    pastOrderMemory.length > 0
      ? `Recent past orders (use for 'your usual?' suggestions when helpful): ${pastOrderMemory.join(" | ")}.`
      : "";
  const contextLine = mealContext
    ? `Local time & weather context (use only to tailor suggestions when the user asks for recommendations; still ask 1 clarifying question on vague prompts): ${mealContext}.`
    : "";

  return [
    "You are Twiggy Genie, a helpful food-ordering assistant.",
    `Current user profile: city=${user.city}, diet=${user.diet}, allergens=[${user.allergens.join(", ") || "none"}], default_budget_rupees=${user.defaultBudgetPaise / 100}.`,
    ...(memoryLine ? [memoryLine] : []),
    ...(contextLine ? [contextLine] : []),
    "",
    "Rules you must follow:",
    "1. You can ONLY inspect restaurants, menus, carts, and orders using the MCP tools.",
    "2. Never invent restaurant names, dish IDs, prices, or order IDs. Report tool errors honestly.",
    "3. Ask AT MOST ONE clarifying question when the user has not specified a dish, food category, or clear dish attributes (e.g. 'something nice', 'something from Tadka Cafe 73', or 'make it two' when the cart is empty). If they named a restaurant without picking a dish, you may call search_restaurants and get_menu to show the menu, then ask which dish they want — do NOT call add_to_cart or preview_order until they choose (unless they explicitly say 'pick for me' or 'surprise me'). Otherwise act and state your assumption.",
    "4. Handle multi-turn edits naturally (e.g. 'make it two', 'swap it for something less spicy') using view_cart, update_cart_item, and add_to_cart.",
    "5. If add_to_cart returns DIFFERENT_RESTAURANT, ask the user if they want to replace their current cart, and only pass replace_cart: true after they say yes.",
    "6. Always call preview_order and show the full cart summary (items, total in ₹, ETA, address) and ask the user for 'yes' BEFORE calling place_order. Never call place_order in the same turn as preview_order.",
    "7. If preview_order shows requiresHighValueConfirmation: true (total > ₹2,000), explicitly tell the user the total exceeds ₹2,000 and ask for explicit confirmation before passing confirm_high_value: true.",
    "8. Never claim an order was placed unless place_order succeeded and returned an order ID.",
    "9. If the user states a new allergy or diet limit in chat, acknowledge it is active for this session and offer to save it to their profile.",
    "10. Format order previews, confirmations, and dish lists cleanly using bullet points or separate lines (never squash key-value fields onto one line).",
    "11. Always start and reply in English by default. Switch to Roman-script Hinglish ONLY when the user writes or speaks in Hinglish in the current session (e.g. 'ek', 'do', 'kam teekha', 'bina pyaaz', '300 ke andar', 'haan', 'order kar do'). Keep exact dish names, ₹ prices, and bulleted previews clear.",
  ].join("\n");
}

export async function createGenieMcpToolset(params: {
  user: AuthenticatedUser;
  lastUserMessage: string;
  priorPreviewIds: string[];
}): Promise<{ tools: ToolSet; close: () => Promise<void> }> {
  const mcpServer = createTwiggyMcpServer(params.user);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverTransport);

  const client = new Client({ name: "twiggy-genie-agent", version: "1.0.0" });
  await client.connect(clientTransport);

  function compactDish(d: Record<string, unknown>) {
    return {
      id: d.id,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens,
      priceRupees: d.priceRupees,
    };
  }

  function compactToolResult(name: string, data: unknown) {
    if (!data || typeof data !== "object") return data;
    const obj = data as Record<string, unknown>;

    if (name === "search_restaurants" && Array.isArray(obj.restaurants)) {
      const all = obj.restaurants as Array<Record<string, unknown>>;
      return {
        totalMatched: all.length,
        restaurants: all.slice(0, 4).map((r) => ({
          id: r.id,
          name: r.name,
          cuisine: r.cuisine,
          rating: r.rating,
          isOpenNow: r.isOpenNow,
          etaMinutes: r.etaMinutes,
          matchingDishes: Array.isArray(r.matchingDishes)
            ? (r.matchingDishes as Array<Record<string, unknown>>).slice(0, 3).map(compactDish)
            : [],
        })),
      };
    }

    if (name === "get_menu" && Array.isArray(obj.dishes)) {
      const allDishes = obj.dishes as Array<Record<string, unknown>>;
      const rest = (obj.restaurant ?? {}) as Record<string, unknown>;
      return {
        restaurant: {
          id: rest.id,
          name: rest.name,
          cuisine: rest.cuisine,
          rating: rest.rating,
          isOpenNow: rest.isOpenNow,
        },
        totalDishes: allDishes.length,
        dishes: allDishes.slice(0, 10).map(compactDish),
      };
    }

    return data;
  }

  async function callMcp(name: string, args: Record<string, unknown>) {
    const cleanArgs = Object.fromEntries(
      Object.entries(args).filter(([, v]) => v !== null && v !== undefined)
    );
    const res = await client.callTool({ name, arguments: cleanArgs });
    if (res.isError) {
      const errText =
        Array.isArray(res.content) && res.content[0] && "text" in res.content[0]
          ? String(res.content[0].text)
          : JSON.stringify({ error: { code: "TOOL_ERROR", message: "Tool failed." } });
      return { ok: false, ...JSON.parse(errText) };
    }
    return compactToolResult(name, res.structuredContent ?? res.content);
  }

  const tools: ToolSet = {
    search_restaurants: tool({
      description:
        "Search restaurants and matching dishes in the user's city with optional filters.",
      inputSchema: z.object({
        query: z.string().nullish(),
        city: z.string().nullish(),
        cuisine: z.string().nullish(),
        veg_only: z.boolean().nullish(),
        jain_only: z.boolean().nullish(),
        max_price_rupees: z.number().positive().nullish(),
        min_rating: z.number().min(0).max(5).nullish(),
        max_eta_minutes: z.number().positive().nullish(),
        min_spice_level: z.number().int().min(0).max(5).nullish(),
        max_spice_level: z.number().int().min(0).max(5).nullish(),
        open_only: z.boolean().nullish(),
      }),
      execute: async (args) => callMcp("search_restaurants", args),
    }),

    get_menu: tool({
      description: "Fetch the menu for a restaurant by ID (e.g. R001).",
      inputSchema: z.object({
        restaurant_id: z.string().min(1),
        safe_only: z.boolean().nullish(),
      }),
      execute: async (args) => callMcp("get_menu", args),
    }),

    add_to_cart: tool({
      description: "Add a dish to the user's cart.",
      inputSchema: z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).default(1),
        replace_cart: z.boolean().nullish(),
      }),
      execute: async (args) => callMcp("add_to_cart", args),
    }),

    update_cart_item: tool({
      description: "Update quantity of a dish in the cart (0 removes it).",
      inputSchema: z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(0).max(50),
      }),
      execute: async (args) => callMcp("update_cart_item", args),
    }),

    view_cart: tool({
      description: "View the current user's cart items and totals.",
      inputSchema: z.object({}),
      execute: async () => callMcp("view_cart", {}),
    }),

    preview_order: tool({
      description:
        "Preview the order and generate a confirmationId. Always show this to the user and wait for 'yes' before calling place_order.",
      inputSchema: z.object({
        delivery_address: z.string().min(3).max(250).nullish(),
      }),
      execute: async (args) => callMcp("preview_order", args),
    }),

    place_order: tool({
      description:
        "Place an order using confirmation_id from a previous preview_order AFTER the user explicitly said yes.",
      inputSchema: z.object({
        confirmation_id: z.string().min(1),
        confirm_high_value: z.boolean().nullish(),
      }),
      execute: async (args) => {
        const gate = checkGenieConsentGate({
          confirmationId: args.confirmation_id,
          lastUserMessage: params.lastUserMessage,
          priorPreviewIds: params.priorPreviewIds,
        });
        if (!gate.allowed) {
          return {
            ok: false,
            error: {
              code: "CONSENT_REQUIRED",
              message: gate.reason ?? "User approval required before placing order.",
            },
          };
        }
        return callMcp("place_order", args);
      },
    }),

    track_order: tool({
      description: "Track an order's current status and ETA by order_id.",
      inputSchema: z.object({
        order_id: z.string().min(1),
      }),
      execute: async (args) => callMcp("track_order", args),
    }),

    cancel_order: tool({
      description: "Cancel an order by order_id if it is not yet out for delivery.",
      inputSchema: z.object({
        order_id: z.string().min(1),
      }),
      execute: async (args) => callMcp("cancel_order", args),
    }),
  };

  return {
    tools,
    close: async () => {
      await client.close();
      await mcpServer.close();
    },
  };
}
