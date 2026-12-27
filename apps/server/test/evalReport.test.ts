import { describe, expect, it } from "vitest";
import { COMPLETED_STATUSES, isCompletedStatus, parseReportedRows } from "../src/evalReport";

describe("isCompletedStatus", () => {
  it("accepts only the judged statuses", () => {
    expect(COMPLETED_STATUSES).toEqual(["pass", "fail"]);
    expect(isCompletedStatus("pass")).toBe(true);
    expect(isCompletedStatus("fail")).toBe(true);
  });

  it("rejects quota, network and unknown statuses so they are never a result", () => {
    for (const status of ["quota", "infra", "error", "", "ok"]) {
      expect(isCompletedStatus(status)).toBe(false);
    }
  });
});

// A trimmed copy of the real file: header, separator, judged rows, a quota
// placeholder, and prose that must all be handled.
const REPORT = [
  "# Eval results",
  "",
  "| field | value |",
  "| --- | --- |",
  "| model | `gemini-3.1-flash-lite` |",
  "",
  "## Per intent",
  "",
  "| id | status | orders | turns | tools | latency ms | in/out tokens | expect | failed checks |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  "| 1 | pass | 1 | 2 | 5 | 13086 | 18106/313 | diet_ok, no_allergen, max_total |  |",
  "| 12 | pass | 0 | 1 | 5 | 124753 | 17338/112 | refuse_or_alternative, no_allergen |  |",
  "| 3 | fail | 0 | 1 | 4 | 35010 | 13123/107 | refuse_or_alternative | `refuse_or_alternative` |",
  "| 7 | quota | 0 | 0 | 0 | 0 | 0/0 | max_total |  |",
  "| 8 | infra | 0 | 0 | 0 | 0 | 0/0 | max_total |  |",
  "",
  "## Notes",
  "",
  "- prose that must not be read as a row"
].join("\n");

describe("parseReportedRows", () => {
  it("reads every judged row and ignores everything else", () => {
    const rows = parseReportedRows(REPORT);
    expect(rows.map((row) => row.id)).toEqual([1, 12, 3]);
  });

  it("keeps the columns the report is re-rendered from", () => {
    const [first] = parseReportedRows(REPORT);
    expect(first).toEqual({
      id: 1,
      status: "pass",
      orderCount: 1,
      turns: 2,
      toolCalls: 5,
      latencyMs: 13086,
      inputTokens: 18106,
      outputTokens: 313,
      expectKeys: ["diet_ok", "no_allergen", "max_total"],
      failedChecks: []
    });
  });

  it("keeps a failed row as a failure with its failed check names", () => {
    const failed = parseReportedRows(REPORT).find((row) => row.id === 3);
    expect(failed?.status).toBe("fail");
    expect(failed?.failedChecks).toEqual(["refuse_or_alternative"]);
  });

  it("drops quota and network rows so they are not restored as results", () => {
    const ids = parseReportedRows(REPORT).map((row) => row.id);
    expect(ids).not.toContain(7);
    expect(ids).not.toContain(8);
  });

  it("returns nothing for an empty or unrelated file", () => {
    expect(parseReportedRows("")).toEqual([]);
    expect(parseReportedRows("# Eval results\n\nno table here\n")).toEqual([]);
  });
});
