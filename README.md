# Twiggy-Genie
AI-powered food ordering platform built with MCP (Model Context Protocol), featuring a secure commerce API, intelligent food recommendations, personalized dietary and allergen guardrails, and conversational ordering through Genie AI.

## Live

| What | URL |
| --- | --- |
| API + `/mcp` (Render) | `https://twiggy-genie-9i8t.onrender.com` (`/health` for the health check) |
| Genie web app (Vercel) | `https://<your-app>.vercel.app` |
| Architecture | [ARCHITECTURE.md](ARCHITECTURE.md) |

> The Vercel URL is filled in after the web app is deployed; replace the
> placeholder with the real project URL.

## Genie web app

`apps/web` is a Next.js app (Vercel AI SDK + Tailwind) where Genie talks to our
own `/mcp` endpoint **as an MCP client**, authenticated with the signed-in
user's bearer token. It ships a streaming chat, a collapsible tool-call trace, a
live cart panel and an order tracker (SSE).

Every browser call goes to a Next.js **Route Handler on the same origin**, which
forwards it to the Render API and copies the upstream `Set-Cookie` back onto the
web app's own domain. That is what makes the login cookie work across the two
hosts: the browser never makes a cross-site request, so no third-party cookie is
involved.

### The code gate on `place_order`

The model can never place an order by itself. `place_order` is wrapped in
[`apps/web/lib/genie.ts`](apps/web/lib/genie.ts) and only runs when the host's
gate in [`apps/web/lib/gate.ts`](apps/web/lib/gate.ts) allows it. The gate allows
the call only when a preview was recorded in an **earlier** turn, is unexpired,
and the customer confirmed with a clear "yes" or the Confirm button. A preview
produced in the same turn cannot unlock it. Orders over budget or over ₹2,000
require a second confirmation. The pending record is signed and stored in an
httpOnly cookie, so neither the browser nor the model can forge it. This
behaviour is covered by [`apps/web/test/gate.model.test.ts`](apps/web/test/gate.model.test.ts),
which drives a mocked model that calls `preview_order` and `place_order` in one
turn and asserts the order is refused without touching MCP.

### Deploy the web app to Vercel

Create a Vercel project from this repo and use these exact settings.

**Project settings**

| Setting | Value |
| --- | --- |
| Framework Preset | `Next.js` |
| Root Directory | `apps/web` |
| Include files outside the Root Directory in the Build Step | **On** (the pnpm workspace and `packages/core` live at the repo root) |
| Install Command | `pnpm install` (default) |
| Build Command | `next build` (default) |
| Output Directory | `.next` (default) |
| Node.js Version | `24.x` |

**Environment Variables** (Production and Preview)

| Key | Value | Notes |
| --- | --- | --- |
| `API_URL` | `https://twiggy-genie-9i8t.onrender.com` | Server-only. Render API + MCP base URL, no trailing slash. |
| `NEXT_PUBLIC_API_URL` | `https://twiggy-genie-9i8t.onrender.com` | Same URL, used to display the `/mcp` URL on the settings page. |
| `LLM_PROVIDER` | `google` | or `groq`. |
| `LLM_MODEL` | `gemini-3.1-flash-lite` | e.g. `llama-3.3-70b-versatile` for Groq. |
| `GOOGLE_API_KEY` | *(your key)* | Required when `LLM_PROVIDER=google`. |
| `GROQ_API_KEY` | *(your key)* | Required when `LLM_PROVIDER=groq`. |
| `GATE_SECRET` | *(random 64-hex string)* | Signs the confirmation-gate cookie. Generate with `openssl rand -hex 32`. |

`gemini-3.1-flash-lite` is a Gemini 3 model, so it needs the AI SDK v5 provider line
(`ai@5` + `@ai-sdk/google@2`): Gemini 3 signs every function call with a
`thoughtSignature` and requires it back on the next step. The v4 provider line
drops it and Gemini answers `400 INVALID_ARGUMENT`.

On the Render service, add the Vercel domain to `MCP_ALLOWED_ORIGINS` (comma
separated, no ports) so the server-to-server MCP connection's Origin check passes.

The same keys work locally in `apps/web/.env.local` — see
[`apps/web/.env.example`](apps/web/.env.example).

## Local setup

Requires **Node 24.x** and **pnpm 12.15.0** (`corepack enable`).

```powershell
pnpm install
Copy-Item .env.example .env                 # then set DATABASE_URL (Neon) and TEST_DATABASE_URL
pnpm db:migrate                             # apply the Drizzle migrations
pnpm seed                                   # idempotent: 120 restaurants, 3,000 dishes
pnpm dev                                    # apps/server on http://localhost:3000
```

Web app, in a second terminal:

```powershell
Copy-Item apps/web/.env.example apps/web/.env.local   # set LLM keys, GATE_SECRET, API_URL=http://localhost:3000
pnpm --filter @twiggy/web dev                          # http://localhost:3001 (Next.js auto-picks 3001 while the server holds 3000)
```

Useful commands: `pnpm typecheck`, `pnpm test`, `pnpm grader <base-url>`,
`pnpm --filter @twiggy/web build`.

## Get a test token

`POST /api/eval/token` creates a **fresh** user with the given profile and
returns an MCP bearer token. No other credential is needed.

```powershell
curl.exe -s -X POST https://twiggy-genie-9i8t.onrender.com/api/eval/token `
  -H "Content-Type: application/json" `
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":400}'
# -> {"token":"..."}
```

`diet` is one of `veg | jain | eggetarian | nonveg`. Use the returned token as
`Authorization: Bearer <token>` against `/mcp`.

## Connect an MCP client

The MCP endpoint is `https://twiggy-genie-9i8t.onrender.com/mcp` (Streamable
HTTP) and needs a bearer token from the step above.

**MCP Inspector**

```powershell
npx @modelcontextprotocol/inspector
```

Choose transport **Streamable HTTP**, enter the `/mcp` URL, and add header
`Authorization: Bearer <token>`.

**Cursor** — add to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-9i8t.onrender.com/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

**Claude Desktop** — through `mcp-remote` (in `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-9i8t.onrender.com/mcp",
        "--header",
        "Authorization: Bearer <token>"
      ]
    }
  }
}
```

The server exposes exactly eight tools: `search_restaurants`, `get_menu`,
`add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`,
`cancel_order`.

## Eval results

Generated by `pnpm eval`; each intent runs through the real Genie agent and the
real Twiggy MCP server with a fresh user and is judged from database state.

| field | value |
| --- | --- |
| model | `gemini-3.1-flash-lite` |
| run date | 2026-12-26 |
| code version | `d242b67` |
| intents completed | 40 of 40 |
| task success | 100% (40/40) |
| constraint violations | 0 |
| avg tool calls / intent | 4.60 |
| latency p50 / p95 | 39492 ms / 332965 ms |
| tokens (in / out) | 692152 / 8845 |
| cost | $0.0728 at an assumed $0.1/0.4 per 1M in/out tokens |

The report is a union, never a replacement: an intent already listed in
`evals/results.md` is carried forward until a newer run judges it, and a quota
or network error is never saved as a completed result. A scoped run
(`EVAL_ONLY=…`) or a run cut short by rate limits therefore cannot erase another
run's results, and `evals/results.md` records the `code version` each run was
made from. Each completed intent is checkpointed in `evals/.checkpoint.jsonl`
(git-ignored) so a run resumes instead of repeating work.

Full table: [`evals/results.md`](evals/results.md). Failures and fixes:
[`evals/failures.md`](evals/failures.md).
