/**
 * Shapes the UI reads from the browser side. They mirror the MCP output schemas
 * the server publishes, so the panel renders exactly what the agent acted on.
 */

export interface Address {
  line1: string;
  city: string;
}

export interface CartLine {
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface Cart {
  empty: boolean;
  cartId: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  lines: CartLine[];
  itemCount: number;
  totalPaise: number;
  totalRupees: number;
  etaMinutes: number | null;
  address: Address;
}

export interface OrderPreview {
  confirmationId: string;
  expiresAt: string;
  restaurantId: string;
  restaurantName: string;
  lines: CartLine[];
  itemCount: number;
  totalPaise: number;
  totalRupees: number;
  budgetPaise: number | null;
  overBudget: boolean;
  requiresExtraConfirmation: boolean;
  exceedsRequestLimit: boolean;
  acknowledgementsRequired: string[];
  etaMinutes: number;
  address: Address;
  summary: string;
}

export interface Order {
  orderId: string;
  status: string;
  isCancelled: boolean;
  totalPaise: number;
  totalRupees: number;
  placedAt: string;
  etaMinutes: number | null;
  restaurantId: string;
  restaurantName: string;
  lines: CartLine[];
  address: Address;
}

export interface McpTokenSummary {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
