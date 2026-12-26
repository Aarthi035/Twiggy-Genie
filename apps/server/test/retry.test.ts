/**
 * The transient-failure classifier and the bounded retry loop.
 *
 * Reads (search/menu/cart/track) may be retried; a domain refusal such as an
 * allergen block or a budget decision must never be retried, and neither must a
 * state-changing operation. These tests pin both halves of that contract.
 */
import { describe, expect, it, vi } from "vitest";
import { createPool } from "../src/db/client";
import { isTransientConnectionError, withRetry } from "../src/db/retry";

describe("isTransientConnectionError", () => {
  it("recognises socket and postgres connection errors", () => {
    expect(isTransientConnectionError(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }))).toBe(true);
    expect(isTransientConnectionError(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }))).toBe(true);
    expect(isTransientConnectionError(new Error("fetch failed"))).toBe(true);
    expect(isTransientConnectionError(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isTransientConnectionError(new Error("server closed the connection unexpectedly"))).toBe(true);
  });

  it("treats a domain decision as not transient", () => {
    expect(isTransientConnectionError(new Error("ALLERGEN_BLOCKED"))).toBe(false);
    expect(isTransientConnectionError(Object.assign(new Error("over budget"), { code: "OVER_BUDGET" }))).toBe(false);
    expect(isTransientConnectionError(null)).toBe(false);
  });

  it("looks through AggregateError and cause", () => {
    const aggregate = new AggregateError([
      new Error("nothing here"),
      Object.assign(new Error("dns"), { code: "EAI_AGAIN" })
    ]);
    expect(isTransientConnectionError(aggregate)).toBe(true);
    expect(
      isTransientConnectionError(new Error("outer", { cause: Object.assign(new Error("inner"), { code: "ECONNRESET" }) }))
    ).toBe(true);
  });

  it("treats the AI SDK's exhausted-retry error as transient", () => {
    // The shape the AI SDK throws when maxRetries is spent on a network drop:
    // name AI_RetryError, reason maxRetriesExceeded, the nested errors, lastError.
    const retryError = Object.assign(new Error("Failed after 3 attempts. Last error: Cannot connect to API"), {
      name: "AI_RetryError",
      reason: "maxRetriesExceeded",
      errors: [
        Object.assign(new Error("Cannot connect to API: fetch failed"), {
          cause: Object.assign(new Error("getaddrinfo ENOTFOUND generativelanguage.googleapis.com"), { code: "ENOTFOUND" })
        })
      ]
    });
    Object.assign(retryError, { lastError: retryError.errors[0] });
    expect(isTransientConnectionError(retryError)).toBe(true);

    // A non-retryable variant must not be swept in with it.
    expect(
      isTransientConnectionError(
        Object.assign(new Error("Failed after 2 attempts with non-retryable error: 'bad request'"), {
          name: "AI_RetryError",
          reason: "errorNotRetryable",
          errors: [new Error("bad request")]
        })
      )
    ).toBe(false);
  });
});

describe("withRetry", () => {
  it("returns the first success without retrying", async () => {
    let calls = 0;
    const value = await withRetry(async () => {
      calls += 1;
      return "ok";
    });
    expect(value).toBe("ok");
    expect(calls).toBe(1);
  });

  it("retries a transient failure and then succeeds", async () => {
    let calls = 0;
    const value = await withRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
        return calls;
      },
      { baseDelayMs: 1 }
    );
    expect(value).toBe(3);
    expect(calls).toBe(3);
  });

  it("does not retry a non-transient error", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw new Error("ALLERGEN_BLOCKED");
        },
        { baseDelayMs: 1 }
      )
    ).rejects.toThrow("ALLERGEN_BLOCKED");
    expect(calls).toBe(1);
  });

  it("gives up after the attempt budget", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw Object.assign(new Error("still down"), { code: "ECONNRESET" });
        },
        { attempts: 3, baseDelayMs: 1 }
      )
    ).rejects.toThrow("still down");
    expect(calls).toBe(3);
  });
});

describe("createPool", () => {
  it("survives a dropped idle connection instead of crashing the process", async () => {
    // A bogus connection string is fine: the test never checks out a client.
    const pool = createPool("postgres://user:secret@127.0.0.1:1/none");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    // `pg` emits 'error' on the pool when an idle client dies. An EventEmitter
    // throws when 'error' has no listener, so the handler is what keeps the
    // process alive; emitting must not throw and must be logged.
    expect(pool.listenerCount("error")).toBeGreaterThan(0);
    expect(() => pool.emit("error", new Error("Connection terminated unexpectedly"))).not.toThrow();
    expect(logged).toHaveBeenCalled();

    logged.mockRestore();
    await pool.end();
  });
});
