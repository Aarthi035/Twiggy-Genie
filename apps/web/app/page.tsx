"use client";

import { useCallback, useEffect, useState } from "react";
import AuthPanel from "@/components/AuthPanel";
import GenieWorkspace from "@/components/GenieWorkspace";

interface User {
  id: string;
  email?: string;
}

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);

  const loadMe = useCallback(async () => {
    setChecking(true);
    try {
      // `/api/me` also mints the MCP token on first load, so the chat route can
      // rely on it being present.
      const response = await fetch("/api/me", { cache: "no-store" });
      const payload = response.ok ? ((await response.json()) as { user?: User }) : null;
      setUser(payload?.user ?? null);
    } catch {
      setUser(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    setUser(null);
  }, []);

  if (checking) {
    return (
      <main className="grid min-h-screen place-items-center">
        <p className="text-sm text-neutral-500">Loading Genie…</p>
      </main>
    );
  }

  if (!user) return <AuthPanel onAuthenticated={() => void loadMe()} />;

  return <GenieWorkspace user={user} onLogout={() => void logout()} />;
}
