import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The gate, the signed pending cookie and the LLM bridge are all plain Node
    // modules. Nothing here needs a DOM, a database or a network.
    environment: "node",
    include: ["test/**/*.test.ts"]
  }
});
