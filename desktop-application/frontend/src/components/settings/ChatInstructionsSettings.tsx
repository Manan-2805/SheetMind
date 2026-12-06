import { useEffect, useState } from "react";

import { getChatContext } from "@/api/chatApi";
import { updateSettings } from "@/api/settingsApi";
import type { ChatContextUsage } from "@/types/ChatMessage";

export function ChatInstructionsSettings({ initial }: { initial: string }) {
  const [instructions, setInstructions] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [lastPreview, setPreview] = useState<{ saved: string; data: ChatContextUsage } | null>(
    null
  );
  const preview = lastPreview?.saved === saved ? lastPreview.data : null;
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void getChatContext({}, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setPreview({ saved, data });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [saved]);

  const save = async (value: string) => {
    setBusy(true);
    try {
      const settings = await updateSettings({ chat_instructions: value });
      setInstructions(settings.chat_instructions);
      setSaved(settings.chat_instructions);
      setStatus(value ? "Chat instructions saved." : "Default instructions restored.");
    } catch {
      setStatus("Could not save the chat instructions.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="material-surface grid gap-3 rounded-2xl p-5"
      aria-labelledby="chat-instructions-heading"
    >
      <h2 className="text-panel-heading" id="chat-instructions-heading">
        Chat instructions
      </h2>
      <label className="grid gap-2 text-body">
        Custom instructions
        <textarea
          className="desktop-field min-h-24 resize-y rounded-lg p-3"
          value={instructions}
          maxLength={6000}
          disabled={busy}
          onChange={(event) => setInstructions(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="desktop-list-action"
          disabled={busy || instructions === saved}
          onClick={() => void save(instructions)}
        >
          Save instructions
        </button>
        <button
          type="button"
          className="desktop-list-action"
          disabled={busy || (!saved && !instructions)}
          onClick={() => void save("")}
        >
          Reset to default
        </button>
        {status && <output className="text-ui-label">{status}</output>}
      </div>
      {preview && (
        <details className="text-body">
          <summary className="cursor-pointer">
            Effective prompt preview · ≈{preview.estimated_input_tokens.toLocaleString()} input
            tokens
          </summary>
          <p className="my-2 text-ui-label text-text-secondary">
            This preview uses the current saved settings. A chat inserts its own selected schemas,
            question, and conversation context.
          </p>
          {preview.sections.map((section) => (
            <details key={section.name} className="mt-2 border-t border-border-subtle pt-2">
              <summary className="cursor-pointer">
                {section.name} · ≈{section.tokens.toLocaleString()} tokens
              </summary>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap text-ui-label text-text-secondary">
                {section.text || "No text in this section for the preview."}
              </pre>
            </details>
          ))}
        </details>
      )}
    </section>
  );
}
