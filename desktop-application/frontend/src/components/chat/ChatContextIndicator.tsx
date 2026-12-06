import { useEffect, useState } from "react";

import { getChatContext } from "@/api/chatApi";
import type { ChatContextUsage } from "@/types/ChatMessage";

interface Props {
  sessionId: string | null;
  question: string;
  sheetIds: string[];
  lastUsage?: ChatContextUsage | null;
  enabled: boolean;
}

export function ChatContextIndicator({ sessionId, question, sheetIds, lastUsage, enabled }: Props) {
  const key = JSON.stringify({
    session_id: sessionId ?? undefined,
    question,
    sheet_ids: [...sheetIds].sort(),
  });
  const [usage, setUsage] = useState<{ key: string; data: ChatContextUsage } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void getChatContext(JSON.parse(key), controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setUsage({ key, data });
        })
        .catch(() => undefined);
    }, 375);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [key, enabled]);

  const current = usage?.key === key ? usage.data : lastUsage;
  if (!current) return null;
  const percentage = Math.ceil(
    (100 * current.estimated_input_tokens) / Math.max(1, current.input_budget)
  );
  return (
    <details className="my-2 text-ui-label text-text-secondary">
      <summary className={percentage >= 80 ? "cursor-pointer text-warning" : "cursor-pointer"}>
        Context ≈ {percentage}%
        {current.over_budget
          ? " · Select fewer sheets or raise the input budget"
          : current.compacted
            ? " · Older context will be compacted"
            : percentage >= 80
              ? " · Near the input limit"
              : ""}
        {lastUsage?.compacted && " · Earlier context was compacted in the previous reply"}
      </summary>
      <div className="material-surface mt-2 grid gap-1 rounded-lg px-3 py-2">
        <p>
          Estimated input {current.estimated_input_tokens.toLocaleString()} /{" "}
          {current.input_budget.toLocaleString()} tokens.
        </p>
        {lastUsage?.provider_prompt_tokens && (
          <p>
            Provider reported {lastUsage.provider_prompt_tokens.toLocaleString()} prompt tokens for
            the last answer.
          </p>
        )}
        {current.sections.map((section) => (
          <p key={section.name}>
            {section.name} · ≈{section.tokens.toLocaleString()} tokens
          </p>
        ))}
        {current.compacted && <p>Original messages remain in chat history.</p>}
        {current.history_omitted && (
          <p>Some older details do not fit. Repeat any detail you still need the model to use.</p>
        )}
      </div>
    </details>
  );
}
