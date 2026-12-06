import { useState } from "react";

import { updateSettings } from "@/api/settingsApi";

export function ChatInstructionsSettings({ initial }: { initial: string }) {
  const [instructions, setInstructions] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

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
    </section>
  );
}
