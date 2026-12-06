import { ChevronDown, ChevronRight, Database } from "lucide-react";
import { useId, useState } from "react";

import type { DataSource } from "@/types/DataSource";

interface ChatSourcesPickerProps {
  files: DataSource[];
  selected: string[];
  disabled: boolean;
  onApply: (ids: string[]) => Promise<void>;
}

export function ChatSourcesPicker({ files, selected, disabled, onApply }: ChatSourcesPickerProps) {
  const panelId = useId();
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const [search, setSearch] = useState("");
  const [applying, setApplying] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const allIds = files.flatMap((file) => file.sheets.map((sheet) => sheet.id));
  const query = search.trim().toLowerCase();
  const visible = files
    .map((file) => ({
      file,
      sheets: file.original_filename.toLowerCase().includes(query)
        ? file.sheets
        : file.sheets.filter((sheet) => sheet.sheet_name.toLowerCase().includes(query)),
    }))
    .filter((entry) => entry.sheets.length);

  const toggle = (ids: string[], checked: boolean) => {
    setDraft((current) => {
      const updated = new Set(current);
      for (const id of ids) {
        if (checked) updated.add(id);
        else updated.delete(id);
      }
      return updated;
    });
  };

  const apply = async () => {
    if (!draft) return;
    setApplying(true);
    try {
      await onApply(allIds.filter((id) => draft.has(id)));
      setDraft(null);
    } catch {
      // The chat hook reports the request failure and leaves the draft available.
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        className="material-surface inline-flex max-w-full items-center gap-2 rounded-xl px-3 py-1.5 text-ui-label text-text-primary hover:bg-bg-hover disabled:opacity-60"
        aria-controls={draft ? panelId : undefined}
        aria-expanded={draft !== null}
        disabled={disabled || applying}
        onClick={() => {
          setSearch("");
          setDraft(draft ? null : new Set(selected));
        }}
      >
        <Database size={14} aria-hidden="true" />
        <span className="truncate">
          Sources ·{" "}
          {selected.length
            ? `${selected.length} ${selected.length === 1 ? "sheet" : "sheets"}`
            : "None"}
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {draft && (
        <section
          id={panelId}
          aria-label="Chat sources"
          className="absolute bottom-full left-0 z-20 mb-2 w-[min(29rem,calc(100vw-7rem))] rounded-2xl border border-border-default bg-bg-elevated p-3 shadow-xl"
        >
          <input
            type="search"
            aria-label="Search files or sheets"
            placeholder="Search files or sheets"
            className="desktop-field mb-2 w-full"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="mb-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              className="desktop-list-action"
              onClick={() => setDraft(new Set(allIds))}
            >
              Select all
            </button>
            <button
              type="button"
              className="desktop-list-action"
              onClick={() => setDraft(new Set())}
            >
              Deselect all
            </button>
          </div>
          <div className="max-h-[min(36vh,18rem)] overflow-y-auto">
            {visible.map(({ file, sheets }) => {
              const expanded = Boolean(query) || !collapsed.has(file.id);
              const ids = file.sheets.map((sheet) => sheet.id);
              const full = ids.every((id) => draft.has(id));
              const partial = !full && ids.some((id) => draft.has(id));
              return (
                <fieldset key={file.id} className="min-w-0 border-b border-border-subtle py-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="desktop-list-action"
                      aria-expanded={expanded}
                      aria-label={`Toggle sheets in ${file.original_filename}`}
                      disabled={Boolean(query)}
                      onClick={() =>
                        setCollapsed((current) => {
                          const next = new Set(current);
                          if (next.has(file.id)) next.delete(file.id);
                          else next.add(file.id);
                          return next;
                        })
                      }
                    >
                      {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                    <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-body font-medium hover:bg-bg-hover">
                      <input
                        type="checkbox"
                        checked={full}
                        ref={(input) => {
                          if (input) input.indeterminate = partial;
                        }}
                        onChange={() => toggle(ids, !full)}
                      />
                      <span className="truncate" title={file.original_filename}>
                        {file.original_filename}
                      </span>
                    </label>
                  </div>
                  {expanded &&
                    sheets.map((sheet) => (
                      <label
                        key={sheet.id}
                        className="ml-5 flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-ui-label text-text-secondary hover:bg-bg-hover"
                      >
                        <input
                          type="checkbox"
                          checked={draft.has(sheet.id)}
                          onChange={(event) => toggle([sheet.id], event.target.checked)}
                        />
                        <span className="truncate" title={sheet.sheet_name}>
                          {sheet.sheet_name}
                        </span>
                      </label>
                    ))}
                </fieldset>
              );
            })}
            {query && !visible.length && (
              <p className="desktop-list-meta py-2">No files or sheets match your search.</p>
            )}
            {!query && !allIds.length && (
              <p className="py-2 text-ui-label text-text-secondary">
                Import a workbook in Data Sources to add sheets.
              </p>
            )}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-ui-label text-text-secondary">
              {allIds.filter((id) => draft.has(id)).length} of {allIds.length} sheets selected
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                className="desktop-list-action"
                disabled={applying}
                onClick={() => setDraft(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-lg bg-accent px-3 py-1.5 text-ui-label text-white disabled:opacity-60"
                disabled={applying}
                onClick={apply}
              >
                {applying ? "Applying…" : "Apply"}
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
