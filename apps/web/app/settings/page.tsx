"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { McpTokenSummary } from "@/lib/types";

const MCP_URL = `${(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/mcp`;

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

/**
 * MCP tokens. A signed-in customer mints a bearer token here and pastes it into
 * an MCP client (MCP Inspector, Cursor, Claude Desktop via mcp-remote). The
 * token is shown exactly once: the server only stores its hash.
 */
export default function SettingsPage() {
  const [tokens, setTokens] = useState<McpTokenSummary[]>([]);
  const [label, setLabel] = useState("");
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/auth/mcp-tokens", { cache: "no-store" });
      if (response.status === 401) {
        setError("Please log in again to manage your tokens.");
        setTokens([]);
        return;
      }
      const body = (await response.json().catch(() => null)) as { tokens?: McpTokenSummary[] } | null;
      setTokens(body?.tokens ?? []);
      setError(null);
    } catch {
      setError("Could not load your tokens.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  async function createToken(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const response = await fetch("/api/auth/mcp-tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: label.trim() === "" ? "manual" : label.trim() })
    });
    const body = (await response.json().catch(() => null)) as { token?: string; message?: string } | null;
    if (!response.ok || !body?.token) {
      setError(body?.message ?? "Could not create the token.");
      return;
    }
    setFreshToken(body.token);
    setLabel("");
    void loadTokens();
  }

  async function revokeToken(id: string) {
    const response = await fetch(`/api/auth/mcp-tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (response.status === 204 || response.ok) {
      void loadTokens();
      return;
    }
    setError("Could not revoke that token.");
  }

  return (
    <main className="mx-auto w-full max-w-2xl space-y-5 px-5 py-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-neutral-100">MCP tokens</h1>
          <p className="mt-1 text-sm text-neutral-400">
            Connect your own AI assistant to Twiggy at <span className="font-mono text-neutral-300">{MCP_URL}</span>
          </p>
        </div>
        <Link href="/" className="text-xs text-neutral-400 transition hover:text-neutral-200">
          Back to Genie
        </Link>
      </header>

      <section className="card p-4">
        <form className="flex items-end gap-2" onSubmit={createToken}>
          <div className="flex-1">
            <label className="label" htmlFor="label">
              New token label
            </label>
            <input
              id="label"
              className="input"
              placeholder="Cursor on my laptop"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary">
            Create token
          </button>
        </form>

        {freshToken && (
          <div className="mt-4 space-y-2 rounded-lg border border-brand/40 bg-brand/5 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand">Copy this token now</p>
            <p className="break-all rounded bg-neutral-950/80 p-2 font-mono text-xs text-neutral-200">{freshToken}</p>
            <button
              type="button"
              className="btn-ghost text-xs"
              onClick={() => void navigator.clipboard?.writeText(freshToken)}
            >
              Copy
            </button>
            <p className="text-[11px] text-neutral-500">
              Send it as <span className="font-mono">Authorization: Bearer &lt;token&gt;</span>. It will not be shown again.
            </p>
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
            {error}
          </p>
        )}
      </section>

      <section className="card divide-y divide-neutral-800">
        {loading && <p className="px-4 py-3 text-sm text-neutral-500">Loading tokens…</p>}
        {!loading && tokens.length === 0 && (
          <p className="px-4 py-3 text-sm text-neutral-500">No tokens yet. Create one above.</p>
        )}
        {tokens.map((token) => {
          const revoked = token.revokedAt !== null || new Date(token.expiresAt).getTime() < Date.now();
          return (
            <div key={token.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm text-neutral-100">{token.label}</p>
                <p className="text-[11px] text-neutral-500">
                  created {formatDate(token.createdAt)} · expires {formatDate(token.expiresAt)} · last used{" "}
                  {formatDate(token.lastUsedAt)}
                </p>
              </div>
              {revoked ? (
                <span className="chip">revoked</span>
              ) : (
                <button
                  type="button"
                  className="btn-ghost text-xs"
                  onClick={() => void revokeToken(token.id)}
                >
                  Revoke
                </button>
              )}
            </div>
          );
        })}
      </section>
    </main>
  );
}
