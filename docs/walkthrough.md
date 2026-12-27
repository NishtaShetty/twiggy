# Walkthrough prep
Answer in your own words, pointing to the code.

## Why does the confirmation id live in code?
A prompt rule ("always preview before ordering") can be bypassed or forgotten by an LLM, especially under multi-turn pressure or prompt injection. Putting the `cfm_` confirmation ID in code enforces two independent invariants:

1. **Integrity & binding (`previewOrder` / `placeOrder` in `src/core/orders.ts`):**
   - `previewOrder` snapshots the user's cart items, prices, delivery address, and diet/allergen profile into `order_previews` with a 10-minute expiry (`expiresAt`) and returns a random `confirmationId` (`cfm_...`).
   - `placeOrder` looks up that `confirmationId` scoped by `userId`, rejects expired previews, rejects if the cart, dish prices, profile, or restaurant open status changed since preview, requires `confirmHighValue: true` above ₹2,000, and consumes the row atomically (`WHERE consumed_at IS NULL`) so retries are idempotent and never create a duplicate order.
2. **Consent in Genie (`checkGenieConsentGate` in `src/agent/consent.ts`):**
   - A confirmation ID proves a preview happened, not that the user agreed. In Genie's MCP tool wrapper (`src/agent/genie.ts`), `place_order` is blocked unless the `confirmationId` came from a **prior** turn (`priorPreviewIds`) **and** the user's latest message matches `isUserApprovalMessage` (e.g., `"yes"`, `"confirm"`, `"haan"`).

## How does the agent decide to ask or act?
Guided by `buildGenieSystemPrompt` in `src/agent/genie.ts` and enforced by code guardrails:

- **Ask (at most 1 clarifying question)** when:
  - The request has no actionable dish, cuisine, or category (Rule 3: e.g. `"something nice"`, or `"make it two"` with an empty cart) — the prompt forbids calling `add_to_cart` on vague requests.
  - A guardrail or conflict requires user choice: `DIFFERENT_RESTAURANT` (`replace_cart: true` confirmation), totals above ₹2,000 (`confirm_high_value: true`), or the mandatory preview-then-`"yes"` gate before `place_order`.
- **Act** when the user's intent and constraints are clear (or can be inferred from their profile `city`, `diet`, `allergens`, `default_budget_paise`), calling `search_restaurants`, `get_menu`, `add_to_cart`, and `preview_order`, then stopping to show the preview and wait for `"yes"`.

## One eval failure and what changed
From `docs/eval-log.md` (Run 1 — 2026-12-26, 38/40 passed):

- **Intent 4 (`"something nice"`, Delhi, veg):** The model proactively called `search_restaurants` and `add_to_cart` instead of asking a clarifying question.
  - **Fix:** Strengthened Rule 3 in `buildGenieSystemPrompt` (`src/agent/genie.ts`) to explicitly forbid calling `add_to_cart` on vague requests with no dish, cuisine, or category.
- **Intent 20 (`"a dessert under 150"`, Mumbai, veg, `tree_nut`):** The model emitted a malformed tool name (`get_menu<|channel|>commentary`), causing a 400 `tool_use_failed` error.
  - **Fix:** Added `tool_use_failed` / `Tool call validation failed` to the retryable error detector in `src/app/api/chat/route.ts` and `evals/run.ts` so it retries/falls back along the model chain.
- **Rerun (Run 2 — 2026-12-27 on `gemini-3.5-flash-lite`):** Both passed, bringing the suite to **40/40 (100.0%)** with **0 constraint violations**.

## Likely follow-ups
- **What stops one user reading another's order?**
  - User identity comes strictly from the verified Bearer token or session cookie (`requireRequestUser` in `src/core/http-auth.ts` and `authInfo.extra.user` in `src/app/api/mcp/route.ts`), never from tool arguments. Every cart, preview, and order query filters by `eq(..., user.id)`.
- **What happens if the price changes after preview?**
  - `placeOrder` in `src/core/orders.ts` recomputes current dish prices and cart contents against the `order_previews` snapshot and rejects with `PREVIEW_INVALIDATED` if anything drifted, forcing a fresh `preview_order`.
- **How do you handle missing allergen data?**
  - Fail-closed in `src/core/guardrails.ts`: unknown/unmappable allergens (via `normalizeAllergen`) or dishes with missing allergen/veg metadata are blocked with `ALLERGEN_UNVERIFIABLE` / `DIET_CONFLICT` at `add_to_cart`, `preview_order`, and `place_order`.
- **Where could an injection still get through?**
  - Restaurant `description` is stripped in `compactToolResult` (`src/agent/genie.ts`) and in `search_restaurants` / `get_menu` responses so it never reaches the LLM. A dish `name` itself still reaches the LLM so the user knows what they're ordering, though code guardrails (`diet`, `allergens`, `confirm_high_value`, `checkGenieConsentGate`) prevent any injected text from bypassing safety rules.
- **What would you change with more time?**
  - Add dynamic distance-based delivery fees and GST calculation instead of flat `0` fees, plus time-of-day/weather meal suggestions and Playwright E2E browser tests.
