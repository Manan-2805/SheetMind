import { useEffect, useState } from "react";

import { clearChatHistory, deleteAllFiles, getSettings } from "@/api/settingsApi";
import { ChatInstructionsSettings } from "@/components/settings/ChatInstructionsSettings";
import { ModelSettings } from "@/components/settings/ModelSettings";
import { useAppDialog } from "@/hooks/useAppDialog";
import { useSettingsAutosave } from "@/hooks/useSettingsAutosave";
import { useTheme } from "@/hooks/useTheme";
import { useToast } from "@/hooks/useToast";
import type { Settings, Theme } from "@/types/Settings";

interface DestructiveButtonProps {
  label: string;
  description: string;
  onConfirm: () => Promise<void>;
}

function DestructiveButton({ label, description, onConfirm }: DestructiveButtonProps) {
  const { confirmAction } = useAppDialog();
  const { addToast } = useToast();
  const [isLoading, setIsLoading] = useState(false);

  const handleClick = async () => {
    if (isLoading || !(await confirmAction({ title: label, description, confirmLabel: label }))) {
      return;
    }
    setIsLoading(true);
    try {
      await onConfirm();
    } catch (error) {
      addToast({
        type: "error",
        title: "Could not complete the request",
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="flex items-center justify-between gap-3 py-4"
      style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
    >
      <div>
        <p className="text-body-em" style={{ color: "var(--color-text-primary)" }}>
          {label}
        </p>
        <p className="text-body mt-0.5" style={{ color: "var(--color-text-tertiary)" }}>
          {description}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={isLoading}
        className="rounded-lg border border-border-default px-4 py-2 text-xs font-semibold text-destructive disabled:opacity-50"
      >
        {isLoading ? "Processing..." : label}
      </button>
    </div>
  );
}

export function SettingsPage() {
  const { addToast } = useToast();
  const { theme, setTheme } = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [resultRowLimit, setResultRowLimit] = useState("500");
  const [autoSqlRetry, setAutoSqlRetry] = useState(true);
  const [autoSqlRetryMax, setAutoSqlRetryMax] = useState("3");
  const [autoChartDisplay, setAutoChartDisplay] = useState(false);
  const [allowHostedSuggestions, setAllowHostedSuggestions] = useState(false);
  const autosave = useSettingsAutosave();

  useEffect(() => {
    const request = new AbortController();
    void getSettings(request.signal)
      .then((saved) => {
        if (request.signal.aborted) return;
        setSettings(saved);
        setResultRowLimit(String(saved.result_row_limit));
        setAutoSqlRetry(saved.auto_sql_retry);
        setAutoSqlRetryMax(String(saved.auto_sql_retry_max));
        setAutoChartDisplay(saved.auto_chart_display);
        setAllowHostedSuggestions(saved.allow_hosted_suggestions);
      })
      .catch((error: { message?: string }) => {
        if (!request.signal.aborted)
          addToast({ type: "error", title: "Could not load settings", description: error.message });
      });
    return () => request.abort();
  }, [addToast]);

  const changeNumber = (
    input: HTMLInputElement,
    field: "result_row_limit" | "auto_sql_retry_max",
    setDraft: (value: string) => void
  ) => {
    setDraft(input.value);
    if (input.validity.valid && input.value !== "" && Number.isInteger(input.valueAsNumber)) {
      autosave.queue({ [field]: input.valueAsNumber }, true);
    } else {
      autosave.cancel(field);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header
        className="flex shrink-0 items-center justify-between border-b px-8 py-5"
        style={{ borderColor: "var(--color-border-default)" }}
      >
        <div>
          <h1 className="text-page-heading" style={{ color: "var(--color-text-primary)" }}>
            Settings
          </h1>
          <p className="text-body mt-1" style={{ color: "var(--color-text-tertiary)" }}>
            Configure your application preferences and AI providers.
          </p>
        </div>
        {autosave.status !== "idle" && (
          <div className="flex items-center gap-2 text-ui-label text-text-secondary">
            <output>
              {autosave.status === "saving"
                ? "Saving…"
                : autosave.status === "saved"
                  ? "Saved"
                  : "Save failed"}
            </output>
            {autosave.status === "failed" && (
              <button
                type="button"
                className="desktop-list-action"
                onClick={() => void autosave.flush()}
              >
                Retry
              </button>
            )}
          </div>
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-3 py-5 sm:px-8 sm:py-8 scrollbar-thin">
        <div className="mx-auto max-w-2xl space-y-8">
          {/* Appearance Section */}
          <section>
            <h3
              className="text-ui-label mb-4 uppercase tracking-wider"
              style={{ color: "var(--color-text-tertiary)" }}
            >
              Appearance
            </h3>
            <div className="material-surface rounded-2xl p-3 sm:p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-body-em" style={{ color: "var(--color-text-primary)" }}>
                    Theme
                  </p>
                  <p className="text-body text-xs" style={{ color: "var(--color-text-tertiary)" }}>
                    Follow your system theme or choose a fixed appearance
                  </p>
                </div>
                <fieldset
                  className="m-0 flex min-w-0 flex-wrap gap-1 rounded-xl border-0 p-1"
                  style={{ backgroundColor: "var(--color-bg-hover)" }}
                >
                  <legend className="sr-only">Theme</legend>
                  {(["light", "dark", "system"] as Theme[]).map((t) => (
                    <button
                      type="button"
                      key={t}
                      onClick={() => {
                        setTheme(t);
                        autosave.queue({ theme: t });
                      }}
                      aria-pressed={theme === t}
                      className="rounded-lg px-4 py-1.5 text-xs font-medium capitalize transition-all"
                      style={{
                        backgroundColor: theme === t ? "var(--color-bg-elevated)" : "transparent",
                        color:
                          theme === t ? "var(--color-text-primary)" : "var(--color-text-secondary)",
                        boxShadow: theme === t ? "0 2px 4px rgba(0,0,0,0.1)" : "none",
                      }}
                    >
                      {t}
                    </button>
                  ))}
                </fieldset>
              </div>
            </div>
          </section>

          <ModelSettings
            profiles={settings?.provider_profiles ?? []}
            activeId={settings?.active_provider_id ?? null}
            onUpdate={setSettings}
          />

          <label className="material-surface flex gap-3 rounded-xl p-4 text-body">
            <input
              type="checkbox"
              checked={allowHostedSuggestions}
              disabled={!settings}
              onChange={(event) => {
                const value = event.target.checked;
                setAllowHostedSuggestions(value);
                autosave.queue({ allow_hosted_suggestions: value });
              }}
            />
            <span>
              Allow hosted models to generate background suggestions using selected schemas and
              recent questions.
            </span>
          </label>

          {settings && <ChatInstructionsSettings initial={settings.chat_instructions} />}

          {/* Chat Behavior Section */}
          <section>
            <h3
              className="text-ui-label mb-4 uppercase tracking-wider"
              style={{ color: "var(--color-text-tertiary)" }}
            >
              Chat Behavior
            </h3>
            <div className="material-surface rounded-2xl px-3 sm:px-6">
              {/* Result Row Limit */}
              <div
                className="flex items-center justify-between gap-3 py-4"
                style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
              >
                <div>
                  <label
                    htmlFor="query-row-limit"
                    className="text-body-em"
                    style={{ color: "var(--color-text-primary)" }}
                  >
                    Result Row Limit
                  </label>
                  <p
                    className="text-body mt-0.5 text-xs"
                    style={{ color: "var(--color-text-tertiary)" }}
                  >
                    Max rows returned per query
                  </p>
                </div>
                <input
                  type="number"
                  id="query-row-limit"
                  min="1"
                  max="5000"
                  value={resultRowLimit}
                  required
                  disabled={!settings}
                  onChange={(event) =>
                    changeNumber(event.currentTarget, "result_row_limit", setResultRowLimit)
                  }
                  onBlur={() => void autosave.flush()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  className="desktop-field w-20 shrink-0 text-center text-body"
                  style={{
                    backgroundColor: "var(--color-bg-hover)",
                    border: "1px solid var(--color-border-default)",
                    color: "var(--color-text-primary)",
                  }}
                />
              </div>

              {/* Auto SQL Retry */}
              <div
                className="flex items-center justify-between gap-3 py-4"
                style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
              >
                <div>
                  <p className="text-body-em" style={{ color: "var(--color-text-primary)" }}>
                    Auto SQL Error Retry
                  </p>
                  <p
                    className="text-body mt-0.5 text-xs"
                    style={{ color: "var(--color-text-tertiary)" }}
                  >
                    Automatically correct SQL syntax errors and retry query execution
                  </p>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input
                    type="checkbox"
                    aria-label="Auto SQL Error Retry"
                    checked={autoSqlRetry}
                    disabled={!settings}
                    onChange={(event) => {
                      const value = event.target.checked;
                      setAutoSqlRetry(value);
                      autosave.queue({ auto_sql_retry: value });
                    }}
                    className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
                  />
                  <div
                    className="peer h-6 w-11 rounded-full bg-gray-600 after:absolute after:top-[2px] after:left-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--color-accent)] peer-checked:after:translate-x-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--material-focus)]"
                    style={{ transition: "background-color 0.2s" }}
                  />
                </label>
              </div>

              {/* Max Retry Attempts */}
              {autoSqlRetry && (
                <div
                  className="flex items-center justify-between gap-3 py-4 animate-in fade-in slide-in-from-top-1"
                  style={{ borderBottom: "1px solid var(--color-border-subtle)" }}
                >
                  <div>
                    <label
                      htmlFor="retry-attempts"
                      className="text-body-em"
                      style={{ color: "var(--color-text-primary)" }}
                    >
                      Max Retry Attempts
                    </label>
                    <p
                      className="text-body mt-0.5 text-xs"
                      style={{ color: "var(--color-text-tertiary)" }}
                    >
                      Number of automatic correction attempts
                    </p>
                  </div>
                  <input
                    type="number"
                    id="retry-attempts"
                    min="1"
                    max="10"
                    value={autoSqlRetryMax}
                    required
                    disabled={!settings}
                    onChange={(event) =>
                      changeNumber(event.currentTarget, "auto_sql_retry_max", setAutoSqlRetryMax)
                    }
                    onBlur={() => void autosave.flush()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                    className="desktop-field w-16 shrink-0 text-center text-body"
                    style={{
                      backgroundColor: "var(--color-bg-hover)",
                      border: "1px solid var(--color-border-default)",
                      color: "var(--color-text-primary)",
                    }}
                  />
                </div>
              )}

              {/* Auto-Generate Chart */}
              <div className="flex items-center justify-between gap-3 py-4">
                <div>
                  <p className="text-body-em" style={{ color: "var(--color-text-primary)" }}>
                    Auto-Generate Charts
                  </p>
                  <p
                    className="text-body mt-0.5 text-xs"
                    style={{ color: "var(--color-text-tertiary)" }}
                  >
                    Suggest and display chart visualization above result tables
                  </p>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input
                    type="checkbox"
                    aria-label="Auto-Generate Charts"
                    checked={autoChartDisplay}
                    disabled={!settings}
                    onChange={(event) => {
                      const value = event.target.checked;
                      setAutoChartDisplay(value);
                      autosave.queue({ auto_chart_display: value });
                    }}
                    className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
                  />
                  <div
                    className="peer h-6 w-11 rounded-full bg-gray-600 after:absolute after:top-[2px] after:left-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--color-accent)] peer-checked:after:translate-x-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--material-focus)]"
                    style={{ transition: "background-color 0.2s" }}
                  />
                </label>
              </div>
            </div>
          </section>

          {/* Data & Performance Section */}
          <section>
            <h3
              className="text-ui-label mb-4 uppercase tracking-wider"
              style={{ color: "var(--color-text-tertiary)" }}
            >
              Data & Performance
            </h3>
            <div className="material-surface rounded-2xl px-3 sm:px-6">
              <DestructiveButton
                label="Clear Chat History"
                description="Permanently delete all conversations, messages, and associated charts."
                onConfirm={async () => {
                  await clearChatHistory();
                  addToast({ type: "success", title: "History Cleared" });
                }}
              />
              <DestructiveButton
                label="Delete All Files"
                description="Permanently delete all uploaded files, imported sheets, and workbook backups."
                onConfirm={async () => {
                  await deleteAllFiles();
                  addToast({ type: "success", title: "Files Deleted" });
                }}
              />
            </div>
          </section>

          <div className="pb-12 pt-4 text-center">
            <p
              className="text-[10px] uppercase tracking-widest"
              style={{ color: "var(--color-text-tertiary)" }}
            >
              SheetMind Production v1.0.4
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
