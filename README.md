# Twiggy Genie
Order food from any AI assistant over MCP, or from Twiggy's own chat agent.

**Live app:** https://twiggy-khaki.vercel.app · **MCP endpoint:** https://twiggy-khaki.vercel.app/mcp

## Features
TODO: list only what works in the deployed version.

## Run locally
TODO: prerequisites, install, environment variables (`.env.example`), migrate, seed, start, test.

## Get a test token
Replace `BASE_URL` with the deployment URL.

```bash
curl -X POST BASE_URL/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use the returned token as `Authorization: Bearer <token>`.
Supported `city` values: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`.
Supported canonical `allergens`: `gluten`, `tree_nut`, `peanut`, `soy`, `dairy`, `egg`, `shellfish` (common synonyms like `groundnut`, `cashew`, `milk`, `wheat`, `prawn` are normalized; unmappable allergens fail closed at cart/order time with `ALLERGEN_UNVERIFIABLE`).

## Connect an MCP client

### 1. MCP Inspector
1. Run `npx @modelcontextprotocol/inspector`
2. Set **Transport Type** to `Streamable HTTP`
3. Set **URL** to `https://twiggy-khaki.vercel.app/mcp` (or `http://localhost:3000/mcp` locally)
4. Under **Authentication / Custom Headers**, add:
   - Header: `Authorization`
   - Value: `Bearer <your-token>`
5. Click **Connect** → **Tools** → **List Tools** (all 9 tools appear).

### 2. Claude Desktop / Claude Code
In Claude Desktop (`claude_desktop_config.json`) or Claude Code:
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-khaki.vercel.app/mcp",
        "--header",
        "Authorization: Bearer YOUR_TOKEN"
      ]
    }
  }
}
```
Or with Claude Code CLI:
```bash
claude mcp add --transport http twiggy-genie https://twiggy-khaki.vercel.app/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

## MCP tools
- `search_restaurants` — Filter by `query`, `city`, `cuisine`, `veg_only`, `jain_only`, `max_price_rupees`, `min_rating`, `max_eta_minutes`, `min_spice_level`, `max_spice_level`, `open_only`. Strips untrusted restaurant descriptions.
- `get_menu` — Fetch menu by `restaurant_id` (optional `safe_only`). Errors: `NOT_FOUND`.
- `add_to_cart` — Add `dish_id`, `quantity`, optional `replace_cart`. Errors: `RESTAURANT_CLOSED`, `DIET_CONFLICT`, `ALLERGEN_CONFLICT`, `ALLERGEN_UNVERIFIABLE`, `DIFFERENT_RESTAURANT`.
- `update_cart_item` — Set `dish_id` `quantity` (`0` removes). Errors: `NOT_FOUND`, `VALIDATION_ERROR`.
- `view_cart` — Return current user's cart, items, and totals in paise/rupees.
- `preview_order` — Snapshot cart, address, and profile; return 10-min `confirmationId` (`cfm_...`). Errors: `EMPTY_CART`, `RESTAURANT_CLOSED`, `DIET_CONFLICT`, `ALLERGEN_CONFLICT`.
- `place_order` — Atomically consume `confirmation_id` (idempotent on retry; requires `confirm_high_value: true` above ₹2,000). Errors: `PREVIEW_NOT_FOUND`, `PREVIEW_EXPIRED`, `PREVIEW_INVALIDATED`, `RESTAURANT_CLOSED`, `HIGH_VALUE_CONFIRMATION_REQUIRED`.
- `track_order` — Derive live status (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` or `CANCELLED`) for `order_id`. Errors: `NOT_FOUND`.
- `cancel_order` — Cancel `order_id` if not yet `OUT_FOR_DELIVERY` or `DELIVERED`. Errors: `NOT_FOUND`, `ORDER_CANNOT_CANCEL`.

## Eval results
Command: `npm run eval`

| Metric | Result |
|---|---|
| Intents run | 40 |
| Task success | 38 / 40 (95.0%) |
| Constraint violations | 0 |
| Average tool calls | 2.05 |
| Latency (median / p95) | 11,325 ms / 78,830 ms |
| Cost per intent | $0.00 (5,250 avg tokens on Groq free tier) |

Model and date: `openai/gpt-oss-120b` (with fallback to `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`), 2026-12-26

## Known limitations
TODO
