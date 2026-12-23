import { createGroq } from "@ai-sdk/groq";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { AuthenticatedUser } from "@/core/auth";
import { createTwiggyMcpServer } from "@/mcp/server";
import { checkGenieConsentGate } from "./consent";

export function getGroqModel() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not set in environment.");
  }
  const groq = createGroq({ apiKey });
  const modelId = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  return groq(modelId);
}

export function buildGenieSystemPrompt(user: AuthenticatedUser): string {
  return [
    "You are Twiggy Genie, a helpful food-ordering assistant.",
    `Current user profile: city=${user.city}, diet=${user.diet}, allergens=[${user.allergens.join(", ") || "none"}], default_budget_rupees=${user.defaultBudgetPaise / 100}.`,
    "",
    "Rules you must follow:",
    "1. You can ONLY inspect restaurants, menus, carts, and orders using the MCP tools.",
    "2. Never invent restaurant names, dish IDs, prices, or order IDs. Report tool errors honestly.",
    "3. Ask AT MOST ONE clarifying question only when a request is genuinely ambiguous and cannot be inferred (e.g. 'something nice' or 'make it two' when the cart is empty). Otherwise act and state your assumption.",
    "4. Handle multi-turn edits naturally (e.g. 'make it two', 'swap it for something less spicy') using view_cart, update_cart_item, and add_to_cart.",
    "5. If add_to_cart returns DIFFERENT_RESTAURANT, ask the user if they want to replace their current cart, and only pass replace_cart: true after they say yes.",
    "6. Always call preview_order and show the full cart summary (items, total in ₹, ETA, address) and ask the user for 'yes' BEFORE calling place_order.",
    "7. If preview_order shows requiresHighValueConfirmation: true (total > ₹2,000), explicitly tell the user the total exceeds ₹2,000 and ask for explicit confirmation before passing confirm_high_value: true.",
    "8. Never claim an order was placed unless place_order succeeded and returned an order ID.",
    "9. If the user states a new allergy or diet limit in chat, acknowledge it is active for this session and offer to save it to their profile.",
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

  async function callMcp(name: string, args: Record<string, unknown>) {
    const res = await client.callTool({ name, arguments: args });
    if (res.isError) {
      const errText =
        Array.isArray(res.content) && res.content[0] && "text" in res.content[0]
          ? String(res.content[0].text)
          : JSON.stringify({ error: { code: "TOOL_ERROR", message: "Tool failed." } });
      return { ok: false, ...JSON.parse(errText) };
    }
    return res.structuredContent ?? res.content;
  }

  const tools: ToolSet = {
    search_restaurants: tool({
      description:
        "Search restaurants and matching dishes in the user's city with optional filters.",
      inputSchema: z.object({
        query: z.string().optional(),
        city: z.string().optional(),
        cuisine: z.string().optional(),
        veg_only: z.boolean().optional(),
        jain_only: z.boolean().optional(),
        max_price_rupees: z.number().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_minutes: z.number().positive().optional(),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        open_only: z.boolean().optional(),
      }),
      execute: async (args) => callMcp("search_restaurants", args),
    }),

    get_menu: tool({
      description: "Fetch the menu for a restaurant by ID (e.g. R001).",
      inputSchema: z.object({
        restaurant_id: z.string().min(1),
        safe_only: z.boolean().optional(),
      }),
      execute: async (args) => callMcp("get_menu", args),
    }),

    add_to_cart: tool({
      description: "Add a dish to the user's cart.",
      inputSchema: z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).default(1),
        replace_cart: z.boolean().optional(),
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
        delivery_address: z.string().min(3).max(250).optional(),
      }),
      execute: async (args) => callMcp("preview_order", args),
    }),

    place_order: tool({
      description:
        "Place an order using confirmation_id from a previous preview_order AFTER the user explicitly said yes.",
      inputSchema: z.object({
        confirmation_id: z.string().min(1),
        confirm_high_value: z.boolean().optional(),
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
