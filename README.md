# Twiggy Genie
Order food from any AI assistant over MCP, or from Twiggy's own chat agent.

**Live app:** https://twiggy-khaki.vercel.app · **MCP endpoint:** https://twiggy-khaki.vercel.app/mcp

## Features
- **Commerce API & Seeded Catalog**: 120 restaurants and 3,000 dishes across 6 Indian cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`), plus carts, previews, orders, and timestamp-derived order status tracking (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` / `CANCELLED`) with SSE live updates.
- **Streamable HTTP MCP Server (`/mcp`)**: Bearer-token authenticated MCP server exposing all 9 ordering tools (`search_restaurants`, `get_menu`, `add_to_cart`, `update_cart_item`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with structured error codes.
- **Twiggy Genie Web Chat**: Streaming AI ordering assistant powered by Gemini over the same MCP tools, featuring rich restaurant/menu/order cards, visible tool traces, live cart panel, session-level allergy/diet detection, and code-enforced consent gating (`preview_order` → explicit `"yes"` before `place_order`, plus second confirmation above ₹2,000).
- **Voice, Group Orders & Contextual Suggestions**: Sarvam AI speech-to-text / text-to-speech (`saaras:v4` & `bulbul:v4-flash`), shared group order rooms (`/group/[code]`), and `Asia/Kolkata` time-of-day + Open-Meteo weather suggestions (`/api/suggestions`).

## Run locally
### Prerequisites
- Node.js 20+ and npm
- A Neon Postgres database (`DATABASE_URL`)
- A Google AI Studio / Gemini API key (`GEMINI_API_KEY`)
- Optional: Sarvam AI API key (`SARVAM_API_KEY`) for voice input/output

### Setup & Run
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `GEMINI_API_KEY`, and (optionally) `SARVAM_API_KEY`.
3. Run database migrations and seed the catalog (`data/twiggy_genie_v1/`):
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
5. Run checks and evals:
   ```bash
   npm test
   npm run typecheck
   npm run lint
   npm run eval
   ```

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

### Web UI test logins
- **Demo account (`/login`):**
  - **Email:** `demo@twiggy.dev`
  - **Password:** `password123`
- **Self-serve Sign Up (`/login`):** Open `https://twiggy-khaki.vercel.app/login` (works in an incognito window) and switch to **Sign Up** to create a fresh account with any email, password, city, diet, allergens, and budget.
- **API login (`POST /api/auth/signup` & `POST /api/auth/login`):**
  ```bash
  curl -X POST BASE_URL/api/auth/login \
    -H "Content-Type: application/json" \
    -d '{"email":"demo@twiggy.dev","password":"password123"}'
  ```
  Returns `{ "user": ..., "token": "tg_..." }` and sets the HTTP-only session cookie.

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
Command: `npm run eval` (report saved to `evals/latest-report.json`)

| Metric | Result |
|---|---|
| Intents run | 40 |
| Task success | 40 / 40 (100.0%) |
| Constraint violations | 0 |
| Average tool calls | 3.35 |
| Latency (median / p95) | 14,462 ms / 25,580 ms |
| Cost per intent | $0.00 (7,885 avg tokens on Gemini free tier) |

Model and date: `gemini-3.5-flash-lite`, 2026-12-27

## Known limitations
- **External MCP client consent**: An external MCP client's model can call `preview_order` and `place_order` back to back; the server cannot verify human approval outside Genie's web chat.
- **Single-restaurant cart**: Carts are scoped to one restaurant at a time; adding from another restaurant returns `DIFFERENT_RESTAURANT` until `replace_cart: true` is confirmed.
- **Flat fee model**: `delivery_fee_paise` and `tax_paise` are currently `0` in `preview_order` / `place_order` totals.
- **Eval rate limits**: Running all 40 intents in `npm run eval` sequentially against free-tier LLM APIs can hit transient rate limits and trigger model fallback.

## AI usage log
- **Development assistant:** Built iteratively with AI coding assistance (schema/seed, service-layer guardrails, MCP Streamable HTTP server, Genie UI, Vitest suite, and eval runner), with every phase verified via `typecheck`, `lint`, `vitest`, and `npm run eval`.
- **Runtime agent models:** Gemini (`gemini-3.5-flash-lite` primary, with automatic fallback to `gemini-2.5-flash` and `gemini-2.0-flash`) via Vercel AI SDK (`streamText` / `generateText`), plus Sarvam AI (`saaras:v4` STT, `bulbul:v4-flash` TTS) for voice ordering.
- **Eval history:** Run 1 (2026-12-26) ran on Groq (`openai/gpt-oss-120b`, 38/40); Run 2 (2026-12-27) ran on Gemini (`gemini-3.5-flash-lite`, 40/40). Failures and fixes are documented in `docs/eval-log.md`.
