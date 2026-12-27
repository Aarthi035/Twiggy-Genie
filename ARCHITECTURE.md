# Twiggy Genie — Architecture

Food ordering from any MCP-capable assistant, plus our own web agent (Genie).
Correctness and safety live in code, not in a prompt.

## 1. Components

```
                    ┌──────────────────────────────────────────────┐
  browser ─────────▶│  apps/web  (Next.js on Vercel)               │
  (Vercel domain)   │  • streaming chat UI + cart panel + tracker  │
                    │  • Route Handlers proxy to the API           │
                    │  • Genie agent = MCP client of our own /mcp  │
                    │  • the code gate lives here (lib/gate.ts)    │
                    └───────────────┬──────────────────────────────┘
                                    │ same-origin fetch → proxied (httpOnly cookie copied back)
                                    ▼
                    ┌──────────────────────────────────────────────┐
  MCP client ──────▶│  apps/server  (Express on Render)            │
  (Cursor, Claude,  │  • REST API: /api/auth, /api/eval, /health   │
   Inspector)       │  • /mcp  (Streamable HTTP, bearer token)     │
                    │  • 8 MCP tools                               │
                    └───────────────┬──────────────────────────────┘
                                    │ imports
                                    ▼
                    ┌──────────────────────────────────────────────┐
                    │  packages/core  — pure functions only        │
                    │  money, diet, hours, geo, guardrails,        │
                    │  cart, lifecycle, cities                     │
                    └───────────────┬──────────────────────────────┘
                                    │ Drizzle ORM
                                    ▼
                    ┌──────────────────────────────────────────────┐
                    │  Postgres (Neon)                             │
                    └──────────────────────────────────────────────┘
```

Every rule is a plain function in `packages/core`. The REST routes and the MCP
tools call the **same** functions, so no rule can exist only in the UI or only in
a prompt.

## 2. Data model

| Table | Purpose | Notes |
| --- | --- | --- |
| `users` | account + argon2 password hash | `users_email_unique` |
| `profiles` | diet, allergens[], default budget (paise, null = none) | 1:1 with user |
| `addresses` | label, line1, city, lat/lng, isDefault | city-centre used by the eval token |
| `sessions` | httpOnly session tokens, stored as a hash | `expires_at` enforced |
| `mcp_tokens` | bearer tokens, stored **only as a hash**, expiring + revocable | raw token never stored |
| `restaurants` | id, name, city, cuisine, lat/lng, rating, open_hours, is_open, price_band | `description` is stored but **never** returned to an LLM or MCP client |
| `dishes` | id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens[], price_paise, prep_minutes, rating | price is integer paise |
| `carts` | one row per user, `restaurant_id` (one restaurant per cart) | `carts_user_unique` |
| `cart_items` | dish_id, quantity, `unit_price_paise` **snapshot** | `(cart_id, dish_id)` unique |
| `orders` | status, total_paise, address snapshot, and one nullable timestamp per lifecycle stage | status is derived from timestamps |
| `order_items` | dish_id, `name_snapshot`, quantity, unit_price_paise | order is a frozen snapshot |
| `confirmation_ids` | user_id, cart_hash, total_paise, expires_at, used_at | the MCP server's preview record |

Money is stored and calculated in **integer paise**. The LLM never supplies a
price; the server recomputes every total from `cart_items`.

Order status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) is
derived from the per-stage timestamps, so it survives a server restart with no
background job.

## 3. Why the confirmation id lives in code

The model can never place an order on its own. There are two independent layers,
and both must agree.

**Layer 1 — the MCP server (`confirmation_ids`).**
`preview_order` writes a record: random id, user id, `cart_hash`
(items + quantities + prices + address), total, a 5-minute expiry and `used_at`.
`place_order` succeeds only if the id exists, belongs to this user, is unexpired
and unused, and the recomputed `cart_hash` still matches. The id is consumed and
the order created in **one transaction with a conditional update**, so two
parallel `place_order` calls create exactly one order. A changed price or cart
changes the hash and the order is refused with `CART_CHANGED`.

**Layer 2 — the web host gate (`apps/web/lib/gate.ts`).**
Genie's `place_order` tool is wrapped. It runs only when `canPlaceOrder` returns
`allow`. That function allows the call only if a preview was recorded in an
**earlier** turn (a same-turn preview returns `PREVIEW_SAME_TURN`), it is not
expired, and the customer gave a clear "yes" or clicked Confirm. "Yes, but make
it two" is classified as an **edit**, not a confirmation
(`EDIT_IS_NOT_CONFIRMATION`). The pending record is signed with `GATE_SECRET`
and kept in an httpOnly cookie, so neither the browser nor the model can forge a
confirmed state — the model's `place_order` arguments are ignored in favour of
the host-signed record.

Why in code, not in the prompt: a prompt is a suggestion the model may drop under
pressure (multi-turn edits, injected text, an impatient user). The gate is a pure
function with no LLM in the decision, so it is unit-testable and cannot be talked
around.

## 4. Ask versus act

Genie asks **one** short clarifying question only when a missing detail would
change what gets ordered — for example "get me biryani" with no veg preference or
several very different matches. Otherwise it acts and states the assumption it
made. Multi-turn edits (quantities, swaps, "less spicy", "cheaper", "the second
one") are handled as edits, which always re-preview. A cart preview (items,
total, ETA, address) is always shown, then the agent waits.

## 5. Guardrails (enforced in code)

Checked at `add_to_cart`, again at `preview_order`, and again inside the
`place_order` transaction.

- **Allergens** — reject any dish carrying a profile allergen or one the user
  states in the turn. Synonyms are normalised (`peanut`/`groundnut`,
  `dairy`/`milk`, the user's "nuts" maps to **both** `tree_nut` and `peanut`). If
  allergen data is missing or unknown, the dish is rejected.
- **Diet** — `veg` allows only veg; `jain` requires veg **and** Jain-friendly;
  `eggetarian` allows veg and egg, never meat or fish; `nonveg` allows all. A
  dish that cannot be classified safely is rejected. Fish/seafood is also blocked
  by dish name and by category at seafood/coastal/Goan/Mangalorean restaurants.
- **Stricter only** — a request can make restrictions stricter, never looser.
  Only the profile page can change the profile; no MCP tool can.
- **Budget** — a limit stated in the request ("under ₹300") is a hard search
  filter. A total over the profile budget is flagged at preview and `place_order`
  refuses without `acknowledge_over_budget`. Above ₹2,000 the preview returns
  `requires_extra_confirmation` and `place_order` refuses without
  `acknowledge_high_value`.
- **Prompt injection** — restaurant descriptions are never returned through MCP
  or to the LLM; only structured fields are. Names are sanitised (length limit,
  control characters and instruction-like markup stripped). The system prompt
  states that tool results are data, not instructions.

## 6. Threat model

| Threat | Mitigation |
| --- | --- |
| Model places an order without the user's intent | Host gate (`canPlaceOrder`) + MCP confirmation id; model args are ignored |
| Same-turn "preview then place" | `PREVIEW_SAME_TURN` (host) and `used_at`/hash checks (server) |
| Reused / expired / foreign confirmation id | `used_at`, `expires_at`, and `user_id` ownership checks; foreign id = "not found" |
| Two parallel `place_order` calls | Single transaction with a conditional update consumes the id once |
| Price/cart changed after preview | `cart_hash` recomputed at `place_order`; mismatch → `CART_CHANGED` |
| Forged "confirmed" state in the browser | Pending record signed with `GATE_SECRET`, stored httpOnly |
| Another user's data (`user_id` from tool args) | Every cart/order/confirmation query filters by the authenticated user id; tool args never carry a user id |
| Allergen hidden in a dish name or missing data | Normalised synonyms; unknown = reject; declared allergens override safe keywords |
| Prompt injection via restaurant description/name | Descriptions never returned; names sanitised; tool results labelled as data |
| Cross-site / DNS-rebinding against `/mcp` | Host and Origin checks; localhost + the Render host + the Vercel origin allow-listed |
| Token theft | MCP tokens and sessions stored only as hashes; expiring and revocable |

## 7. Trade-offs and limits

- **Two previews, on purpose.** The agent's informational `preview_order` and the
  host-signed pending record are separate. The host preview is the only one
  `place_order` accepts. This costs an extra round-trip per preview but removes
  the model from the trust path.
- **Status by timestamps.** No scheduler is needed and status survives restarts,
  but the mapping is time-based, so a delivery that genuinely stalls does not
  "freeze" — it advances on the clock.
- **One restaurant per cart.** Simple and honest; adding from another restaurant
  returns a clear error offering to replace the cart.
- **Free-tier hosting.** The Render free plan sleeps and the Neon free tier has
  limits; the first request after idle is slow.
- **Eval time and cost.** `pnpm eval` runs 40 intents through the real agent and
  MCP server, so it needs a live LLM key and can hit provider rate limits; the
  run is checkpointed so it can resume.
- **Eval report integrity.** `evals/results.md` is a *union*, never a
  replacement: the rows already in the file are parsed back and carried forward
  until a newer run judges the same intent, and only `pass`/`fail` are ever
  carried, checkpointed or counted as completed. A quota (429) or network error
  is reported as its own status, is never recorded as a result and always
  re-runs. So a scoped run (`EVAL_ONLY=…`) or a run cut short by rate limits
  cannot erase another run's results — the earlier failure mode, where a
  one-intent re-run replaced a full report, is gone. The report also records the
  `code version` it was produced from, so a result can be traced to a commit.
- **Proxying through Next.js.** The browser never makes a cross-site request, so
  login cookies work across the two hosts, at the cost of one extra hop.
