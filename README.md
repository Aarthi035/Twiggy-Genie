# Twiggy-Genie
AI-powered food ordering platform built with MCP (Model Context Protocol), featuring a secure commerce API, intelligent food recommendations, personalized dietary and allergen guardrails, and conversational ordering through Genie AI.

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
