import type { ChatContextUsage } from "@/types/ChatMessage";

export function ChatContextIndicator({ usage: current }: { usage?: ChatContextUsage | null }) {
  if (!current)
    return (
      <span className="shrink-0 whitespace-nowrap text-ui-label text-text-secondary">
        Context —
      </span>
    );
  const percentage = Math.ceil(
    (100 * (current.provider_prompt_tokens ?? current.estimated_input_tokens)) /
      Math.max(1, current.input_budget)
  );
  return (
    <details className="relative shrink-0 text-ui-label text-text-secondary">
      <summary
        className={
          percentage >= 80
            ? "cursor-pointer whitespace-nowrap text-warning"
            : "cursor-pointer whitespace-nowrap"
        }
      >
        Context · {percentage}%
      </summary>
      <div className="material-popover absolute right-0 bottom-full z-20 mb-2 grid w-[min(20rem,calc(100vw-7rem))] gap-1 rounded-lg border border-border-subtle px-3 py-2">
        <p>
          Estimated input {current.estimated_input_tokens.toLocaleString()} /{" "}
          {current.input_budget.toLocaleString()} tokens.
        </p>
        {current.provider_prompt_tokens && (
          <p>
            Provider reported {current.provider_prompt_tokens.toLocaleString()} prompt tokens for
            the last answer.
          </p>
        )}
        {current.sections.map((section) => (
          <p key={section.name}>
            {section.name} · ≈{section.tokens.toLocaleString()} tokens
          </p>
        ))}
        {percentage >= 80 && <p>You are near the input limit.</p>}
        {current.compacted && <p>Original messages remain in chat history.</p>}
        {current.history_omitted && (
          <p>Some older details do not fit. Repeat any detail you still need the model to use.</p>
        )}
      </div>
    </details>
  );
}
