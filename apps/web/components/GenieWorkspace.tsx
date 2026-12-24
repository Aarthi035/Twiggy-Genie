"use client";

import { useState } from "react";
import type { Order } from "@/lib/types";
import CartPanel from "./CartPanel";
import GenieChat from "./GenieChat";

/**
 * The signed-in workspace: the streaming chat on the left, the live cart panel
 * on the right (stacked on small screens).
 */
export default function GenieWorkspace({
  user,
  onLogout
}: {
  user: { id: string; email?: string };
  onLogout: () => void;
}) {
  const [refreshKey, setRefreshKey] = useState(0);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-4 p-4 lg:h-screen lg:flex-row lg:overflow-hidden">
      <div className="h-[62vh] min-h-0 lg:h-full lg:flex-1">
        <GenieChat
          user={user}
          onTurnComplete={() => setRefreshKey((value) => value + 1)}
          onLogout={onLogout}
        />
      </div>
      <div className="h-[62vh] min-h-0 lg:h-full lg:w-[360px]">
        <CartPanel
          refreshKey={refreshKey}
          activeOrder={activeOrder}
          onOrderPlaced={setActiveOrder}
          onClearOrder={() => setActiveOrder(null)}
        />
      </div>
    </main>
  );
}
