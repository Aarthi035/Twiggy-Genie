/**
 * Shared helpers for the MCP tests.
 *
 * The MCP suite always talks to the real `/mcp` endpoint through the official
 * `@modelcontextprotocol/client` SDK, so the tests exercise the same handshake,
 * bearer auth and JSON-RPC framing a real assistant would use.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Express } from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

/** A clock the test can move backwards and forwards, injected into the app. */
export interface MutableClock {
  now(): Date;
  set(iso: string): void;
  advance(ms: number): void;
}

export function mutableClock(iso: string): MutableClock {
  let current = new Date(iso);
  return {
    now: () => new Date(current.getTime()),
    set: (next) => {
      current = new Date(next);
    },
    advance: (ms) => {
      current = new Date(current.getTime() + ms);
    }
  };
}

/** Listen on an ephemeral port so the official client has a real URL to call. */
export async function startServer(app: Express): Promise<{ url: string; close: () => Promise<void> }> {
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  };
}

/** Connect one official MCP client, authenticated with one user's bearer token. */
export async function connectClient(baseUrl: string, token: string): Promise<Client> {
  const client = new Client({ name: "twiggy-genie-tests", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    authProvider: { token: async () => token }
  });
  await client.connect(transport);
  return client;
}

/** Run `fn` against a freshly connected client, then close it. */
export async function withClient<T>(baseUrl: string, token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = await connectClient(baseUrl, token);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

/** The `structuredContent` of a tool result, typed by the caller. */
export function payload<T = Record<string, unknown>>(result: { structuredContent?: unknown }): T {
  return result.structuredContent as T;
}

/** A refusal's stable code, or null when the call succeeded. */
export function errorCode(result: { isError?: boolean; structuredContent?: unknown }): string | null {
  if (result.isError !== true) return null;
  const content = result.structuredContent as { code?: string } | undefined;
  return content?.code ?? null;
}
