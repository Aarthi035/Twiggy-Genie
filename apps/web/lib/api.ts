/**
 * The proxy layer.
 *
 * The browser only ever talks to this Next.js app. Every call to the Render API
 * and to `/mcp` happens here, on the server, so the httpOnly session cookie is
 * set on this app's own domain and silently forwarded upstream. That is what
 * makes login work across a Vercel front end and a Render back end without any
 * third-party-cookie problem.
 */
import { API_URL, COOKIE, IS_PRODUCTION } from "./env";

export interface UpstreamResult {
  status: number;
  /** Parsed JSON when the body was JSON, otherwise null. */
  body: unknown;
  /** The raw text, for error messages. */
  text: string;
  /** Every `Set-Cookie` the upstream sent, verbatim. */
  setCookies: string[];
}

interface CallOptions {
  method: string;
  /** The visitor's Cookie header, forwarded upstream unchanged. */
  cookie?: string;
  /** A JSON body; serialised for you. */
  json?: unknown;
  /** The login user's MCP bearer token, for /mcp and authenticated routes. */
  bearer?: string;
  signal?: AbortSignal;
}

/** One call to the upstream API. Never throws for a non-2xx; it reports it. */
export async function callApi(path: string, options: CallOptions): Promise<UpstreamResult> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
  if (options.json !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${API_URL}${path}`, {
    method: options.method,
    headers,
    body: options.json === undefined ? undefined : JSON.stringify(options.json),
    signal: options.signal,
    cache: "no-store"
  });

  const text = await response.text();
  let body: unknown = null;
  if (text !== "") {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  return {
    status: response.status,
    body,
    text,
    setCookies: readSetCookies(response)
  };
}

/** Node's fetch exposes `getSetCookie()`; fall back to a single header. */
function readSetCookies(response: Response): string[] {
  const withGetter = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === "function") return withGetter.getSetCookie();
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

export interface CookieOptions {
  maxAgeSeconds?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none";
}

/** Build a `Set-Cookie` value. Kept tiny on purpose; we do not depend on a lib. */
export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=/`);
  if (options.maxAgeSeconds !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAgeSeconds)}`);
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if ((options.secure ?? IS_PRODUCTION) === true) parts.push("Secure");
  parts.push(`SameSite=${options.sameSite ?? "lax"}`);
  return parts.join("; ");
}

/** Read one cookie out of a raw Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }
  return null;
}

export { COOKIE };
