import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { type ChatSuggestion, getChatSuggestions } from "@/api/chatApi";
import logo from "@/assets/logo.png";

interface ChatEmptyStateProps {
  onSuggestion: (text: string) => void;
  sheetIds: string[];
  isComposing: boolean;
}

function choose(pool: ChatSuggestion[]) {
  const options = [...pool];
  const selection = [];
  while (selection.length < 3 && options.length) {
    const index = Math.floor(Math.random() * options.length);
    selection.push(options.splice(index, 1)[0]);
  }
  return selection;
}

export function ChatEmptyState({ onSuggestion, sheetIds, isComposing }: ChatEmptyStateProps) {
  const sourceKey = JSON.stringify([...sheetIds].sort());
  const interacting = useRef(false);
  const composing = useRef(isComposing);
  const [pool, setPool] = useState<{ key: string; suggestions: ChatSuggestion[] } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    composing.current = isComposing;
  }, [isComposing]);
  useEffect(() => {
    const ids: string[] = JSON.parse(sourceKey);
    if (!ids.length) return;
    const controller = new AbortController();
    let pending = false;
    const apply = (suggestions: ChatSuggestion[]) => {
      if (!controller.signal.aborted) {
        setPool((current) =>
          current?.key === sourceKey && (interacting.current || composing.current)
            ? current
            : { key: sourceKey, suggestions: choose(suggestions) }
        );
      }
    };
    const load = async () => {
      if (pending) return;
      pending = true;
      setLoading(true);
      try {
        const result = await getChatSuggestions(ids, false, controller.signal);
        apply(result.suggestions);
        if (result.needs_refresh)
          apply((await getChatSuggestions(ids, true, controller.signal)).suggestions);
      } catch {
        apply([]);
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    const interval = window.setInterval(() => void load(), 15 * 60 * 1000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [sourceKey]);

  const visible = pool?.key === sourceKey ? pool.suggestions : [];
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-16">
      <img src={logo} alt="" className="mb-4 size-12 shrink-0 rounded-sm shadow-sm" />
      <h1 className="text-page-heading mb-1 text-center text-primary">SheetMind</h1>
      <p className="mb-10 max-w-sm text-center text-body text-text-secondary">
        Ask questions about your Excel data in plain English.
      </p>
      <div
        className="flex w-full max-w-lg flex-col gap-2"
        onPointerEnter={() => {
          interacting.current = true;
        }}
        onPointerLeave={() => {
          interacting.current = false;
        }}
      >
        {visible.map(({ text }) => (
          <button
            type="button"
            key={text}
            onFocus={() => {
              interacting.current = true;
            }}
            onBlur={() => {
              interacting.current = false;
            }}
            onClick={() => onSuggestion(text)}
            className="desktop-glass flex items-center gap-3 rounded-xl px-4 py-3 text-left text-body text-text-secondary hover:text-primary"
          >
            <Sparkles className="size-4 shrink-0 text-accent" aria-hidden="true" />
            {text}
          </button>
        ))}
        {!visible.length && loading && (
          <output className="text-center text-ui-label text-text-secondary">
            Preparing suggestions…
          </output>
        )}
      </div>
    </div>
  );
}
