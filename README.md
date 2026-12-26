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

Use the returned token as `Authorization: Bearer <token>`. TODO: confirm allergen and city values match the dataset.

## Connect an MCP client
TODO: tested steps for MCP Inspector and Claude.

## MCP tools
TODO: one line per tool, with inputs and errors.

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
