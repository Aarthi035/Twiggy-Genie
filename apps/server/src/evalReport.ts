/**
 * Pure helpers that keep `evals/results.md` honest across partial runs.
 *
 * The eval writes its report after every run, but a run can be scoped
 * (`EVAL_ONLY`) or cut short by the provider's quota. These helpers let the
 * report be a *union* of the intents already reported and the intents this run
 * judged, so a partial run can never shrink or erase another run's results.
 *
 * `pnpm -r test` only runs workspace packages, so these live in `apps/server`
 * next to the other eval support (`/api/eval/token`); `evals/eval.ts` imports
 * them directly.
 */

/** The statuses an intent carries when it was actually judged by the checks. */
export const COMPLETED_STATUSES = ["pass", "fail"] as const;

export type CompletedStatus = (typeof COMPLETED_STATUSES)[number];

/** True for a judged intent; false for quota/network/unknown placeholders. */
export function isCompletedStatus(status: string): status is CompletedStatus {
  return status === "pass" || status === "fail";
}

/** One row of the `## Per intent` table in `evals/results.md`. */
export interface ReportedRow {
  id: number;
  status: CompletedStatus;
  orderCount: number;
  turns: number;
  toolCalls: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  expectKeys: string[];
  failedChecks: string[];
}

/**
 * Read the completed rows out of an existing `evals/results.md`.
 *
 * Only `pass`/`fail` rows come back: a `quota`/`infra`/`error` row is not a
 * result, so it is left out and the intent is free to re-run. Header, separator
 * and any unparseable line are ignored, which keeps this safe against the file
 * being hand-edited.
 */
export function parseReportedRows(markdown: string): ReportedRow[] {
  const rows: ReportedRow[] = [];
  for (const line of markdown.split("\n")) {
    const cells = splitRow(line);
    if (cells === null || cells.length < 9) continue;
    const id = Number(cells[0]);
    const status = cells[1];
    if (!Number.isInteger(id) || status === undefined || !isCompletedStatus(status)) continue;
    const tokens = (cells[6] ?? "").split("/");
    rows.push({
      id,
      status,
      orderCount: toNumber(cells[2]),
      turns: toNumber(cells[3]),
      toolCalls: toNumber(cells[4]),
      latencyMs: toNumber(cells[5]),
      inputTokens: toNumber(tokens[0]),
      outputTokens: toNumber(tokens[1]),
      expectKeys: (cells[7] ?? "")
        .split(",")
        .map((key) => key.trim())
        .filter((key) => key !== ""),
      failedChecks: [...(cells[8] ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "")
    });
  }
  return rows;
}

/** Split a markdown table row into trimmed cells, or null if it is not one. */
function splitRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  const cells = trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
  const first = cells[0] ?? "";
  if (first === "id" || /^-+$/.test(first)) return null; // header or separator
  return cells;
}

function toNumber(value: string | undefined): number {
  const parsed = Number((value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}
