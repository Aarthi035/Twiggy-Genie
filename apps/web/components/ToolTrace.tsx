"use client";

import { useState } from "react";
import type { ToolTraceEntry } from "@/lib/chatStream";

/** A short, safe preview of any value for the trace. */
function preview(value: unknown, max = 240): string {
  if (value === undefined) return "—";
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function duration(entry: ToolTraceEntry): string {
  const end = entry.finishedAt ?? entry.startedAt;
  const ms = Math.max(0, end - entry.startedAt);
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

/**
 * The collapsible trace of every tool call the assistant made this turn:
 * the tool name, its arguments, its result and how long it took.
 */
export default function ToolTrace({ entries }: { entries: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  if (entries.length === 0) return null;

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950/70">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-neutral-400 transition hover:text-neutral-200"
        aria-expanded={open}
      >
        <span>
          {entries.length} tool call{entries.length === 1 ? "" : "s"}
        </span>
        <span className="text-neutral-500">{open ? "Hide" : "Show"}</span>
      </button>

      {open && (
        <ul className="divide-y divide-neutral-800 border-t border-neutral-800">
          {entries.map((entry) => (
            <li key={entry.id} className="px-3 py-2">
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-[11px] text-brand">{entry.name}</span>
                <span className="shrink-0 font-mono text-[11px] text-neutral-500">
                  {entry.state === "running" ? "running…" : duration(entry)}
                </span>
              </div>
              <p className="mt-1 break-words font-mono text-[11px] text-neutral-500">args {preview(entry.args)}</p>
              {entry.state === "done" && (
                <p
                  className={`mt-1 break-words font-mono text-[11px] ${
                    entry.isError ? "text-amber-400" : "text-neutral-300"
                  }`}
                >
                  result {preview(entry.result)}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
