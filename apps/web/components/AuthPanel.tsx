"use client";

import { CITIES, DIETS } from "@twiggy/core";
import { useState } from "react";

type Mode = "login" | "signup";

const DIET_LABELS: Record<string, string> = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-vegetarian"
};

/**
 * Log in or sign up. Both calls go through this app's own Route Handlers, which
 * forward the API's `Set-Cookie`, so the httpOnly session cookie lands on the
 * web app's domain even though the API lives on Render.
 */
export default function AuthPanel({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState<string>("nonveg");
  const [allergens, setAllergens] = useState("");
  const [city, setCity] = useState<string>("Bengaluru");
  const [budget, setBudget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const body =
      mode === "login"
        ? { email, password }
        : {
            email,
            password,
            diet,
            allergens: allergens
              .split(",")
              .map((value) => value.trim())
              .filter((value) => value !== ""),
            city,
            ...(budget.trim() === "" ? {} : { budget: Number(budget) })
          };

    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; message?: string; details?: unknown }
        | null;

      if (!response.ok) {
        if (payload?.error === "invalid_credentials") setError("That email and password do not match.");
        else if (payload?.error === "email_taken") setError("An account with that email already exists.");
        else setError(payload?.message ?? "Something went wrong. Please check your details and try again.");
        return;
      }
      onAuthenticated();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-10">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-brand text-xl font-bold text-white">
          G
        </span>
        <h1 className="text-xl font-semibold text-neutral-100">Twiggy Genie</h1>
        <p className="mt-1 text-sm text-neutral-400">Order food by chatting. Genie handles the rest.</p>
      </div>

      <div className="card p-5">
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-neutral-800 p-1">
          {(["login", "signup"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setMode(value);
                setError(null);
              }}
              className={`rounded-md px-3 py-1.5 text-sm transition ${
                mode === value ? "bg-brand text-white" : "text-neutral-400 hover:text-neutral-200"
              }`}
            >
              {value === "login" ? "Log in" : "Sign up"}
            </button>
          ))}
        </div>

        <form className="space-y-3" onSubmit={submit}>
          <div>
            <label className="label" htmlFor="email">
              Email
            </label>
            <input
              id="email"
              className="input"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div>
            <label className="label" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              className="input"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              minLength={mode === "signup" ? 8 : 1}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          {mode === "signup" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="diet">
                    Diet
                  </label>
                  <select
                    id="diet"
                    className="input"
                    value={diet}
                    onChange={(event) => setDiet(event.target.value)}
                  >
                    {DIETS.map((value) => (
                      <option key={value} value={value}>
                        {DIET_LABELS[value] ?? value}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="city">
                    City
                  </label>
                  <select
                    id="city"
                    className="input"
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                  >
                    {CITIES.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="label" htmlFor="allergens">
                  Allergens (comma separated, optional)
                </label>
                <input
                  id="allergens"
                  className="input"
                  placeholder="peanut, dairy"
                  value={allergens}
                  onChange={(event) => setAllergens(event.target.value)}
                />
              </div>

              <div>
                <label className="label" htmlFor="budget">
                  Default budget in Rs (optional)
                </label>
                <input
                  id="budget"
                  className="input"
                  type="number"
                  min={1}
                  placeholder="500"
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                />
              </div>
            </>
          )}

          {error && (
            <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
              {error}
            </p>
          )}

          <button type="submit" className="btn-primary w-full" disabled={busy}>
            {busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>
      </div>
    </main>
  );
}
