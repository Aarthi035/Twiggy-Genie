/**
 * The MCP client.
 *
 * Genie is an MCP **client** of our own `/mcp` endpoint, authenticated with the
 * logged-in user's bearer token. It has no private tools of its own: every
 * capability comes from the eight tools the server exposes, so the guardrails
 * enforced in the server and in `packages/core` apply to the web agent too.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { API_URL } from "./env";

/** A tool as advertised by `/mcp`, reduced to what the LLM bridge needs. */
export interface McpToolDescriptor {
  name: string;
  description?: string;
  /** The JSON Schema of the tool's arguments, exactly as the server published it. */
  inputSchema: Record<string, unknown>;
}

export interface McpToolResult {
  isError: boolean;
  /** `structuredContent` when present, otherwise a text fallback. */
  data: unknown;
  /** The short text summary the tool returned. */
  text: string;
}

export interface McpSession {
  tools: McpToolDescriptor[];
  call(name: string, args: Record<string, unknown>): Promise<McpToolResult>;
  close(): Promise<void>;
}

/** Connect an authenticated MCP client to `/mcp` and list the tools. */
export async function connectMcp(token: string): Promise<McpSession> {
  const client = new Client({ name: "twiggy-genie-web", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${API_URL}/mcp`), {
    authProvider: { token: async () => token }
  });

  await client.connect(transport);
  const { tools } = await client.listTools();

  return {
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: (tool.inputSchema ?? { type: "object" }) as Record<string, unknown>
    })),
    async call(name, args) {
      const result = await client.callTool({ name, arguments: args });
      const structured = (result as { structuredContent?: unknown }).structuredContent;
      const content = (result as { content?: unknown }).content;

      let text = "";
      if (Array.isArray(content)) {
        text = content
          .filter((part): part is { type: string; text: string } => {
            return typeof part === "object" && part !== null && (part as { type?: unknown }).type === "text";
          })
          .map((part) => part.text)
          .join("\n");
      }

      return {
        isError: (result as { isError?: boolean }).isError === true,
        data: structured ?? { text },
        text
      };
    },
    close: () => client.close()
  };
}
