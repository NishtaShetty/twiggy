# Architecture
Status: **planned design**. Update as the code is built.

```mermaid
flowchart LR
  C[External MCP client] --> M[MCP server /mcp]
  G[Genie web agent] --> M
  W[Web UI and REST API] --> S[Service layer and guardrails]
  M --> S
  S --> D[(Postgres)]
```

## Key decisions
| Decision | Why |
|---|---|
| One service layer | A rule is written once and applies to every entry point |
| Guardrails in code | A model can be talked out of a prompt rule |
| User identity from the token only | A tool argument cannot switch users |
| Confirmation id stored server-side, single use | No order without a current preview |
| Separate consent gate in Genie | An id proves a preview happened, not that the user agreed |
| Order status from timestamps | No background worker needed |
| Descriptions never sent to a model | Removes that injection route |

## Limit to be honest about
An external MCP client's model can call `preview_order` and `place_order` back to back. The server cannot verify that a person said yes there.

## Data model
All money is stored as integer **paise** (`1 INR = 100 paise`). All timestamps are UTC (`timestamptz`), with opening hours evaluated in `Asia/Kolkata`.

- `users`: profile (`city`, `address`, `lat`, `lng`, `diet`, `allergens`, `default_budget_paise`), `email`, `password_hash`, `is_eval`.
- `api_tokens`: `user_id`, `token_hash` (SHA-256), `expires_at`.
- `restaurants`: canonical IDs `R001`–`R120`, `city`, `cuisine`, `description` (untrusted, never sent to any LLM), `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band`.
- `dishes`: canonical IDs `D0001`–`D3000`, `restaurant_id`, `name`, `veg_type` (`veg|egg|nonveg`), `jain_friendly`, `spice_level` (`0..5`), `allergens` (`jsonb`), `price_paise`, `prep_minutes`, `rating`.
- `carts` & `cart_items`: one cart per user (`carts.user_id` unique), scoped to one restaurant at a time.
- `order_previews`: random `confirmation_id`, `user_id`, `items_snapshot`, `subtotal_paise`, `delivery_fee_paise`, `tax_paise`, `total_paise`, `address_snapshot`, `profile_snapshot`, `expires_at`, `consumed_at`, `order_id`.
- `orders`: `user_id`, `restaurant_id`, `confirmation_id`, `items_snapshot`, totals in paise, `delivery_address`, `eta_minutes`, `placed_at`, `cancelled_at`. Status is derived from `placed_at` and `cancelled_at` vs current time.
- `conversations` & `messages`: per-user chat history plus `session_diet` and `session_allergens`.
- `audit_logs`: `user_id`, `action` (`PREVIEW|PLACE|CANCEL|BLOCKED`), `reason_code`, `details`.

## Order flow
1. **Preview (`previewOrder`)**: Validates non-empty cart, restaurant open status, and every item's diet/allergens. Computes totals (`delivery_fee = 0`, `tax = 0`) and ETA, snapshots cart items, prices, address, and profile into `order_previews` with a random `cfm_` confirmation ID and 10-minute TTL, and logs `PREVIEW` in `audit_logs`.
2. **Place (`placeOrder`)**: Verifies user-scoped `confirmationId`, returns the existing order idempotently if already consumed, rejects expired previews or changed cart/prices/profile/closed restaurant, requires `confirmHighValue: true` above ₹2,000, consumes the preview atomically (`WHERE consumed_at IS NULL`), creates the order, clears the cart, and logs `PLACE`.
3. **Track & Cancel (`trackOrder`, `cancelOrder`)**: Status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) is derived from `placed_at` vs current time; SSE `/api/orders/[id]/stream` pushes status changes. Cancellation is blocked once `OUT_FOR_DELIVERY` or `DELIVERED`.

## ETA and opening hours
- **ETA** (`src/core/eta.ts`): `prep_minutes + max(5, ceil(haversine_km * 2.5))` (assumes 24 km/h urban speed and 5-minute minimum travel/handoff).
- **Opening hours**: Evaluates `is_open === true` AND current `Asia/Kolkata` time within `open_hours` (`HH:MM-HH:MM`), handling overnight windows such as `18:00-02:00`. Clock is injectable for tests.

## Ask versus act
- **Clarify (ask 1 question)** only when the request has no actionable target (`"something nice"`, `"make it two"` with an empty cart) or triggers a destructive/high-impact branch (`DIFFERENT_RESTAURANT` replacement, `> ₹2,000` second confirmation).
- **Act** when constraints are clear (or can be safely inferred from profile `city`, `diet`, `allergens`, `budget`), stating any assumptions, and **always** stop after `preview_order` to ask for `"yes"` before `place_order` (enforced in code by `checkGenieConsentGate` in `src/agent/consent.ts`).

## Rejected alternatives
- **Floating-point rupees for money**: Rejected in favor of integer paise (`price_paise`, `total_paise`) to avoid rounding drift across cart totals, previews, and ₹2,000 threshold checks.
- **Auto-generated UUIDs for restaurants/dishes**: Rejected because automated tests and `intents.json` reference canonical IDs (`R001`, `D0001`).
- **Allowing `spice_level` 1–5 only in seed validation**: Rejected after finding 430 dishes in `dishes.json` with `spice_level: 0`.
- **Single `raw_price` without fee/tax fields**: Rejected in favor of explicit `subtotal_paise`, `delivery_fee_paise` (0), `tax_paise` (0), and `total_paise` so fees can be audited and changed in one function.
- **JWTs for API/session tokens**: Rejected in favor of opaque `tg_` random tokens whose SHA-256 hashes are stored in `api_tokens`, enabling instant revocation on logout and zero secret-key rotation issues.
- **External hashing dependency (`bcrypt`/`argon2`)**: Rejected in favor of Node's built-in `crypto.scryptSync` with per-password random 16-byte salts and `crypto.timingSafeEqual` to avoid native build issues.
- **Auto-replacing cart on cross-restaurant add**: Rejected in favor of returning `DIFFERENT_RESTAURANT` (409) and requiring explicit `replaceCart: true`.
- **Background worker for order status transitions**: Rejected in favor of deriving `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` purely from `placed_at` and `now` (with SSE polling/pushing deltas).
- **Sessionful in-memory MCP transport**: Rejected in favor of `@modelcontextprotocol/server` v2 `createMcpHandler` with stateless per-request serving so `/mcp` works reliably on serverless Next.js/Vercel without sticky sessions.
- **Accepting `userId` in MCP tool arguments**: Rejected; `route.ts` verifies the Bearer token and passes `AuthenticatedUser` via `authInfo.extra.user` into the per-request `McpServer` factory.
- **Prompt-only confirmation rule in Genie**: Rejected in favor of a code-level `checkGenieConsentGate` around `place_order` that requires `confirmation_id` from a prior turn AND an explicit approval message (`yes`/`confirm`/etc.).
- **Direct service-layer calls from Genie**: Rejected; Genie connects to `createTwiggyMcpServer` over `InMemoryTransport` + `@modelcontextprotocol/client`, so every action uses the exact same MCP tools and schemas.
