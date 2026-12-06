import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  AppDialogContext,
  type ConfirmationOptions,
  type TextPromptOptions,
} from "@/hooks/useAppDialog";

export function AppDialogProvider({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const resolvePending = useRef<((value: string | null) => void) | null>(null);
  const [request, setRequest] = useState<ConfirmationOptions | TextPromptOptions | null>(null);
  const [value, setValue] = useState("");
  const prompt = request && "initialValue" in request ? request : null;

  const actions = useMemo(() => {
    const ask = (options: ConfirmationOptions | TextPromptOptions) => {
      if (resolvePending.current) return Promise.resolve(null);
      return new Promise<string | null>((resolve) => {
        resolvePending.current = resolve;
        setValue("initialValue" in options ? options.initialValue : "");
        setRequest(options);
      });
    };
    return {
      confirmAction: async (options: ConfirmationOptions) => (await ask(options)) !== null,
      promptText: (options: TextPromptOptions) => ask(options),
    };
  }, []);

  useLayoutEffect(() => {
    if (request && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      cancelButton.current?.focus();
    }
  }, [request]);

  const finish = (result: string | null) => {
    const resolve = resolvePending.current;
    if (!resolve) return;
    resolvePending.current = null;
    dialog.current?.close();
    setRequest(null);
    resolve(result);
  };

  return (
    <AppDialogContext.Provider value={actions}>
      {children}
      <dialog
        ref={dialog}
        className="desktop-app-dialog material-popover material-dialog"
        aria-labelledby="app-dialog-title"
        aria-describedby="app-dialog-description"
        onKeyDown={(event) => {
          if (event.key === "Escape") event.stopPropagation();
        }}
        onCancel={(event) => {
          event.preventDefault();
          finish(null);
        }}
      >
        {request && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const result = value.trim();
              if (!prompt || result) finish(result);
            }}
          >
            <header className="grid gap-2">
              <h2 id="app-dialog-title" className="text-panel-heading font-semibold">
                {request.title}
              </h2>
              <p id="app-dialog-description" className="text-body text-text-secondary">
                {request.description}
              </p>
            </header>
            {prompt && (
              <label className="grid gap-2 text-body">
                {prompt.label}
                <input
                  className="desktop-field w-full rounded-lg px-3 py-2"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  required
                />
              </label>
            )}
            <footer className="flex flex-wrap justify-end gap-2">
              <button
                ref={cancelButton}
                type="button"
                className="desktop-list-action px-4 py-2"
                onClick={() => finish(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(prompt && !value.trim())}
                className={`rounded-lg px-4 py-2 text-body font-medium text-white disabled:opacity-50 ${prompt ? "bg-accent" : "bg-destructive"}`}
              >
                {request.confirmLabel}
              </button>
            </footer>
          </form>
        )}
      </dialog>
    </AppDialogContext.Provider>
  );
}
