"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { streamTurn, type ToolTraceEntry, type WireMessage } from "@/lib/chatStream";
import ToolTrace from "./ToolTrace";

interface Turn {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools: ToolTraceEntry[];
  error?: string;
}

interface Props {
  user: { id: string; email?: string };
  /** Called after each completed turn so the cart panel can refetch. */
  onTurnComplete: () => void;
  onLogout: () => void;
}

const SUGGESTIONS = [
  "Find me a good biryani nearby",
  "Something vegetarian under Rs 300",
  "Show me the top rated places in my city"
];

let counter = 0;
function nextId(): string {
  counter += 1;
  return `t${counter}-${Date.now()}`;
}

/** Replace one turn by id, leaving the rest untouched. */
function patchTurn(turns: Turn[], id: string, update: (turn: Turn) => Turn): Turn[] {
  return turns.map((turn) => (turn.id === id ? update(turn) : turn));
}

/**
 * The streaming chat. It renders text as it arrives and, inside each assistant
 * reply, the collapsible trace of the tool calls behind it.
 */
export default function GenieChat({ user, onTurnComplete, onLogout }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const history = useMemo<WireMessage[]>(
    () =>
      turns
        .filter((turn) => turn.text.trim() !== "")
        .map((turn) => ({ role: turn.role, content: turn.text })),
    [turns]
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns]);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (text === "" || streaming) return;

      const assistantId = nextId();
      setTurns((previous) => [
        ...previous,
        { id: nextId(), role: "user", text, tools: [] },
        { id: assistantId, role: "assistant", text: "", tools: [] }
      ]);

      const payload: WireMessage[] = [...history, { role: "user", content: text }];
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);

      try {
        await streamTurn(
          payload,
          {
            onText: (delta) =>
              setTurns((previous) =>
                patchTurn(previous, assistantId, (turn) => ({ ...turn, text: turn.text + delta }))
              ),
            onToolCall: (entry) =>
              setTurns((previous) =>
                patchTurn(previous, assistantId, (turn) => ({ ...turn, tools: [...turn.tools, entry] }))
              ),
            onToolResult: (update) =>
              setTurns((previous) =>
                patchTurn(previous, assistantId, (turn) => ({
                  ...turn,
                  tools: turn.tools.map((entry) =>
                    entry.id === update.id
                      ? {
                          ...entry,
                          state: "done" as const,
                          result: update.result,
                          isError: update.isError,
                          finishedAt: update.finishedAt
                        }
                      : entry
                  )
                }))
              ),
            onError: (message) =>
              setTurns((previous) => patchTurn(previous, assistantId, (turn) => ({ ...turn, error: message })))
          },
          controller.signal
        );
      } finally {
        setStreaming(false);
        abortRef.current = null;
        onTurnComplete();
      }
    },
    [history, onTurnComplete, streaming]
  );

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input;
    setInput("");
    void send(text);
  }

  return (
    <section className="card flex h-full flex-col overflow-hidden">
      <header className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand text-sm font-bold text-white">G</span>
          <div>
            <p className="text-sm font-semibold text-neutral-100">Genie</p>
            <p className="text-[11px] text-neutral-500">{user.email ?? user.id}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/settings" className="text-xs text-neutral-400 transition hover:text-neutral-200">
            MCP tokens
          </Link>
          <button
            type="button"
            onClick={onLogout}
            className="text-xs text-neutral-400 transition hover:text-neutral-200"
          >
            Log out
          </button>
        </div>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {turns.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm text-neutral-400">
              Hi! I am Genie. I order food for you — tell me what you feel like eating.
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="rounded-full border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 transition hover:border-brand hover:text-brand"
                  onClick={() => void send(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn) =>
          turn.role === "user" ? (
            <div key={turn.id} className="flex justify-end">
              <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-sm text-white">
                {turn.text}
              </p>
            </div>
          ) : (
            <div key={turn.id} className="max-w-[92%] space-y-2">
              {turn.text !== "" && (
                <p className="whitespace-pre-wrap rounded-2xl rounded-bl-sm border border-neutral-800 bg-neutral-900/70 px-3.5 py-2 text-sm text-neutral-100">
                  {turn.text}
                </p>
              )}
              {turn.text === "" && turn.tools.length > 0 && (
                <p className="text-xs text-neutral-500">Genie is working…</p>
              )}
              {turn.error && (
                <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
                  {turn.error}
                </p>
              )}
              <ToolTrace entries={turn.tools} />
            </div>
          )
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="border-t border-neutral-800 p-3">
        <div className="flex items-end gap-2">
          <textarea
            className="input max-h-40 min-h-[44px] resize-none"
            placeholder="Ask Genie to order something…"
            rows={1}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                const text = input;
                setInput("");
                void send(text);
              }
            }}
            disabled={streaming}
          />
          {streaming ? (
            <button type="button" className="btn-ghost" onClick={() => abortRef.current?.abort()}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn-primary" disabled={input.trim() === ""}>
              Send
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
