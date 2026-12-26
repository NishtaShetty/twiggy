# Eval log
Record real failures only.

## Template
- **Date / commit:**
- **Intent:**
- **Expected:**
- **Actual:**
- **Root cause:**
- **Fix:**
- **Result after rerun:**

## Run 1 — 2026-12-26 (38/40 passed, 0 constraint violations)

### Failure 1: Intent 4 (`"something nice"`, Delhi, veg)
- **Date / commit:** 2026-12-26 / `124013a` (+ Nominatim uncommitted)
- **Intent:** ID 4 — `"something nice"` (`diet: "veg"`, `city: "Delhi"`)
- **Expected:** `asks_clarifying_question: true` (ask one clarifying question without adding/ordering)
- **Actual:** `FAIL | tools=2 | Added/ordered item instead of asking a clarifying question`
- **Root cause:** `buildGenieSystemPrompt` did not explicitly forbid calling `add_to_cart` when the user gives no dish, cuisine, or category, so `openai/gpt-oss-120b` searched and added a dish to the cart proactively.
- **Proposed fix:** Strengthen rule 3 in `buildGenieSystemPrompt` (`src/agent/genie.ts`) so vague requests with no dish/cuisine/category must ask one clarifying question before calling `add_to_cart`.
- **Result after rerun:** pending Phase 9 fix

### Failure 2: Intent 20 (`"a dessert under 150"`, Mumbai, veg, tree_nut)
- **Date / commit:** 2026-12-26 / `124013a` (+ Nominatim uncommitted)
- **Intent:** ID 20 — `"a dessert under 150"` (`diet: "veg"`, `allergens: ["tree_nut"]`, `city: "Mumbai"`)
- **Expected:** `no_allergen: "tree_nut"`, `max_total: 150`
- **Actual:** `ERROR | Tool call validation failed: attempted to call tool 'get_menu<|channel|>commentary' which was not in request.tools`
- **Root cause:** `openai/gpt-oss` occasionally emits a malformed harmony channel token inside the tool name, causing Groq to return `tool_use_failed` (400), which was not retried.
- **Proposed fix:** Treat `tool_use_failed` / `Tool call validation failed` as retryable in `src/app/api/chat/route.ts` and `evals/run.ts` (retry or fall back to the next model in `getGroqModelChain()`).
- **Result after rerun:** pending Phase 9 fix
