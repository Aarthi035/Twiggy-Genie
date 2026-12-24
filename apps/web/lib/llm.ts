/**
 * LLM provider resolution.
 *
 * Provider, model and key all come from the environment, so nothing about the
 * model is hard-coded. Failures are turned into one clear, user-facing message
 * per class of problem, with rate limits called out explicitly.
 */
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import { LLM_MODEL, LLM_PROVIDER, llmApiKey } from "./env";

export class LlmConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmConfigError";
  }
}

/** Build the configured chat model. Throws `LlmConfigError` when misconfigured. */
export function resolveModel(): LanguageModel {
  const { key, envName } = llmApiKey();
  if (!key) {
    throw new LlmConfigError(
      `No ${envName} is set. Add it to the web app's environment variables (provider: ${LLM_PROVIDER}).`
    );
  }

  if (LLM_PROVIDER === "groq") return createGroq({ apiKey: key })(LLM_MODEL);
  if (LLM_PROVIDER === "google") return createGoogleGenerativeAI({ apiKey: key })(LLM_MODEL);

  throw new LlmConfigError(`Unknown LLM_PROVIDER "${LLM_PROVIDER}". Use "google" or "groq".`);
}

export interface LlmFailure {
  /** HTTP status the route should answer with. */
  status: number;
  /** A safe, clear message the UI can show as-is. */
  message: string;
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const candidate = error as { message?: unknown; statusCode?: unknown; responseBody?: unknown };
    const parts = [candidate.message, candidate.statusCode, candidate.responseBody]
      .filter((part) => part !== undefined && part !== null)
      .map((part) => (typeof part === "string" ? part : JSON.stringify(part)));
    return parts.join(" ");
  }
  return "";
}

/** Map any provider error to a status + clear message. Rate limits get their own. */
export function describeLlmError(error: unknown): LlmFailure {
  if (error instanceof LlmConfigError) return { status: 500, message: error.message };

  const text = errorText(error).toLowerCase();
  const status =
    error && typeof error === "object" && "statusCode" in error
      ? Number((error as { statusCode?: unknown }).statusCode)
      : undefined;

  const rateLimited =
    status === 429 ||
    text.includes("429") ||
    text.includes("rate limit") ||
    text.includes("rate_limit") ||
    text.includes("resource_exhausted") ||
    text.includes("quota");

  if (rateLimited) {
    return {
      status: 429,
      message: "The AI model is rate-limited right now. Please wait a few seconds and try again."
    };
  }

  if (status === 401 || status === 403 || text.includes("api key") || text.includes("permission")) {
    return {
      status: 502,
      message: "The AI provider rejected our credentials. Check the LLM API key in the deployment settings."
    };
  }

  return {
    status: 502,
    message: "The AI model could not answer just now. Please try again in a moment."
  };
}
