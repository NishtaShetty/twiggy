# Antigravity prompts
Send one at a time, in planning mode if available. Review the plan before it codes, and check the result before sending the next. If something fails, use the fix prompt at the end.

## 1. Analyse and plan
Read AGENTS.md, docs/brief.md and everything in data/. Write no code. In docs/PLAN.md give: the dataset fields and data-quality problems, what each of the 40 intents requires, every ambiguity (diet and allergen values, eggetarian, budget and fees, ETA), the injection examples you found, the proposed schema and the folder structure. Ask me your questions, then wait.

## 2. Setup, schema and seed
Implement phase 2 from docs/PLAN.md: a TypeScript Next.js project, lint, type check, Vitest, Drizzle schema, migrations and an idempotent seed script. Tell me exactly which accounts and environment variables I must set up. Show row counts after seeding. Commit and stop.

## 3. Authentication
Build sign up, login, profile and POST /api/eval/token as specified. Hash passwords and tokens, add rate limits, and test that one user cannot read or change another's data. Show the test output, commit and stop.

## 4. Commerce logic and guardrails
In src/core build search (with matching dishes), ETA, menus, carts, preview, confirmation, placement, tracking, cancellation and the audit log, plus the REST routes. Write tests that try to break every guardrail, including a restaurant closing after preview, a price change, an expired id and two simultaneous place_order calls. Commit and stop.

## 5. MCP server
Expose the required tools and update_cart_item at /mcp with bearer auth and input and output schemas, calling src/core only. Test every tool through a real MCP client, including with no token and a wrong token. Give me steps to check it in MCP Inspector. Commit and stop.

## 6. Deploy
Deploy to Vercel with Neon. List the steps I must do myself. Then run a full order against the public URL, using a fresh token from /api/eval/token. Record the URLs in README.md and stop.

## 7. Genie
Build the streaming chat, visible tool calls, live cart, order tracking and consent gate. Genie must order only through the MCP tools. Test multi-turn edits, one clarifying question, "yes" handling, a changed cart after preview and an allergy stated mid-chat. Match the simple two-column layout: chat on the left, cart on the right. Commit and stop.

## 8. Evals
Build one command that runs all 40 intents and reports the required metrics, judged from database state and tool traces. Run it, show the raw results, and log each failure in docs/eval-log.md. Propose fixes and wait. Never special-case an intent.

## 9. Fix and harden
Fix the approved failures, rerun all 40 and compare before and after. Then add 10 adversarial cases of your own and report them separately.

## 10. Finish
Check every item in docs/brief.md and mark it met, partly met or missing, with evidence. Complete README.md and ARCHITECTURE.md from the real code, check git history for secrets and verify setup from a clean clone. Stop.

## 11. Bonus (only if the core passes)
Propose Hinglish and browser voice with effort and risk. Wait for my choice.

## Fix prompt
This failed: [paste the error or behaviour]. Reproduce it, explain the root cause, write a failing test, then fix it. Do not weaken or delete any existing test.

## Walkthrough prompt (after each phase)
Explain what you built as if I must defend it: the flow, the files, two decisions with alternatives, and how it could break. Then quiz me with three questions.
