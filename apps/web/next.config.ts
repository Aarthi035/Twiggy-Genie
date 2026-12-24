import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // `@twiggy/core` ships TypeScript source (no build step), so Next must compile
  // it. Sharing it keeps every guardrail in one place instead of duplicating
  // rules in the UI.
  transpilePackages: ["@twiggy/core"],
  // The MCP client and server business logic run in Route Handlers (Node runtime).
  serverExternalPackages: ["@modelcontextprotocol/client"]
};

export default nextConfig;
