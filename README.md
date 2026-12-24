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
Command: TODO

| Metric | Result |
|---|---|
| Intents run | not run |
| Task success | not run |
| Constraint violations | not run |
| Average tool calls | not run |
| Latency (median / p95) | not run |
| Cost per intent | not run |

Model and date: TODO

## Known limitations
TODO
