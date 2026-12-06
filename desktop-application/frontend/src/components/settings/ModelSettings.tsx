import { useState } from "react";

import {
  activateProvider,
  deleteProvider,
  discoverModels,
  saveProvider,
  testLLM,
} from "@/api/settingsApi";
import { useAppDialog } from "@/hooks/useAppDialog";
import type {
  LLMProvider,
  ProviderProfile,
  ProviderProfileDraft,
  Settings,
} from "@/types/Settings";

const field = "desktop-field w-full rounded-lg px-3 py-2";
const urls = { openai: "https://api.openai.com/v1", ollama: "http://localhost:11434" };
const labels = { openai: "OpenAI-compatible", ollama: "Ollama" };
const fresh = (): ProviderProfileDraft => ({
  name: "",
  provider: "openai",
  model: "",
  url: urls.openai,
  api_key: "",
  max_input_tokens: 4000,
  context_window: null,
});

interface ModelSettingsProps {
  profiles: ProviderProfile[];
  activeId: string | null;
  onUpdate: (settings: Settings) => void;
}

function message(error: unknown): string {
  return typeof error === "object" &&
    error &&
    "message" in error &&
    typeof error.message === "string"
    ? error.message
    : "The request could not be completed.";
}

export function ModelSettings({ profiles, activeId, onUpdate }: ModelSettingsProps) {
  const { confirmAction } = useAppDialog();
  const [draft, setDraft] = useState<ProviderProfileDraft | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const original = profiles.find((item) => item.id === editing);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await action();
    } catch (error) {
      setStatus(message(error));
    } finally {
      setBusy(false);
    }
  };

  const edit = (profile?: ProviderProfile) => {
    setEditing(profile?.id ?? null);
    setDraft(
      profile
        ? {
            name: profile.name,
            provider: profile.provider,
            url: profile.url,
            model: profile.model,
            max_input_tokens: profile.max_input_tokens,
            context_window: profile.context_window,
          }
        : fresh()
    );
    setModels([]);
    setStatus(null);
  };

  const test = async (profile: ProviderProfile) => {
    const result = await testLLM({
      provider: profile.provider,
      url: profile.url,
      model: profile.model,
      profile_id: profile.id,
    });
    setStatus(
      `${profile.name} · ${result.message}${result.success ? ` (${result.latency_ms} ms)` : ""}`
    );
  };

  const remove = async (profile: ProviderProfile) => {
    if (
      !(await confirmAction({
        title: "Delete model",
        description: `Remove “${profile.name}” and its connection settings.`,
        confirmLabel: "Delete model",
      }))
    )
      return;
    await run(async () => {
      onUpdate(await deleteProvider(profile.id));
      if (editing === profile.id) setDraft(null);
      setStatus("Model deleted.");
    });
  };

  return (
    <section
      aria-labelledby="settings-models"
      className="material-surface space-y-4 rounded-2xl p-5"
    >
      <header className="flex items-center justify-between gap-3">
        <h2 id="settings-models" className="text-panel-heading font-semibold">
          Models
        </h2>
        <button
          type="button"
          className="desktop-list-action"
          onClick={() => edit()}
          disabled={busy}
        >
          Add model
        </button>
      </header>
      {profiles.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-ui-label">
            <thead>
              <tr>
                {[
                  "Name",
                  "Provider",
                  "Model ID",
                  "Context window",
                  "Input budget",
                  "Status",
                  "Actions",
                ].map((label) => (
                  <th className="px-2 py-2 font-medium" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {profiles.map((profile) => (
                <tr key={profile.id} className="border-t border-border-subtle">
                  <td className="p-2 font-medium">{profile.name}</td>
                  <td className="p-2">{labels[profile.provider]}</td>
                  <td className="p-2 break-all">{profile.model}</td>
                  <td className="p-2">{profile.context_window?.toLocaleString() ?? "Unknown"}</td>
                  <td className="p-2">{profile.max_input_tokens.toLocaleString()}</td>
                  <td className="p-2">{profile.id === activeId ? "Active" : "Inactive"}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        className="desktop-list-action"
                        onClick={() => edit(profile)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="desktop-list-action"
                        onClick={() => void run(() => test(profile))}
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        disabled={busy || profile.id === activeId}
                        className="desktop-list-action"
                        onClick={() =>
                          void run(async () => {
                            onUpdate(await activateProvider(profile.id));
                            setStatus(`Using ${profile.name}.`);
                          })
                        }
                      >
                        Set active
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="desktop-list-action text-destructive"
                        onClick={() => void remove(profile)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-body text-text-secondary">
          No models saved. Add a model and set it active to start.
        </p>
      )}
      {draft && (
        <form
          className="space-y-3 border-t border-border-subtle pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              onUpdate(await saveProvider(draft, editing ?? undefined));
              setDraft(null);
              setStatus("Model saved.");
            });
          }}
        >
          <h3 className="text-body-em">{editing ? "Edit model" : "Add model"}</h3>
          <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              Display name
              <input
                required
                maxLength={80}
                className={field}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label className="grid gap-1">
              Provider
              <select
                className={field}
                value={draft.provider}
                onChange={(event) => {
                  const provider = event.target.value as LLMProvider;
                  setDraft({
                    ...draft,
                    provider,
                    url: urls[provider],
                    model: "",
                    api_key: "",
                    context_window: null,
                  });
                  setModels([]);
                }}
              >
                <option value="openai">OpenAI-compatible</option>
                <option value="ollama">Ollama</option>
              </select>
            </label>
            <label className="grid gap-1">
              API base URL
              <input
                required
                type="url"
                className={field}
                value={draft.url}
                onChange={(event) => {
                  setDraft({ ...draft, url: event.target.value });
                  setModels([]);
                }}
              />
            </label>
            {draft.provider === "openai" && (
              <label className="grid gap-1">
                API key
                <input
                  type="password"
                  autoComplete="off"
                  className={field}
                  value={draft.api_key ?? ""}
                  placeholder={
                    original?.api_key_set && original.url === draft.url
                      ? "Key saved"
                      : "Enter API key"
                  }
                  onChange={(event) => setDraft({ ...draft, api_key: event.target.value })}
                />
              </label>
            )}
            <label className="grid gap-1">
              Model ID
              <input
                required
                maxLength={200}
                list="settings-model-options"
                className={field}
                value={draft.model}
                onChange={(event) =>
                  setDraft({ ...draft, model: event.target.value, context_window: null })
                }
              />
            </label>
            <datalist id="settings-model-options">
              {models.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
            <label className="grid gap-1">
              Context window
              <input
                type="number"
                min={1}
                placeholder="Unknown"
                className={field}
                value={draft.context_window ?? ""}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    context_window: event.target.value ? Number(event.target.value) : null,
                  })
                }
              />
            </label>
            <label className="grid gap-1">
              Usable input budget
              <input
                required
                type="number"
                min={1}
                className={field}
                value={draft.max_input_tokens}
                onChange={(event) =>
                  setDraft({ ...draft, max_input_tokens: Number(event.target.value) })
                }
              />
            </label>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="desktop-list-action"
              disabled={busy || !draft.url}
              onClick={() =>
                void run(async () => {
                  const found = await discoverModels({ ...draft, profile_id: editing ?? "new" });
                  setModels(found);
                  setStatus(
                    found.length
                      ? `Found ${found.length} models. Choose one in Model ID.`
                      : "No models were found."
                  );
                })
              }
            >
              Discover models
            </button>
            <button
              type="button"
              className="desktop-list-action"
              disabled={busy || !draft.model}
              onClick={() =>
                void run(async () => {
                  const result = await testLLM({ ...draft, profile_id: editing ?? "new" });
                  setStatus(result.message);
                  if (result.context_window && !draft.context_window)
                    setDraft({ ...draft, context_window: result.context_window });
                })
              }
            >
              Test connection
            </button>
            <button
              type="submit"
              className="desktop-list-action bg-accent text-white"
              disabled={busy}
            >
              Save model
            </button>
            <button
              type="button"
              className="desktop-list-action"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setStatus(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {(busy || status) && (
        <output className="block text-body text-text-secondary">
          {busy ? "Contacting provider…" : status}
        </output>
      )}
    </section>
  );
}
