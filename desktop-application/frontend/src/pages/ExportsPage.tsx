import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  deleteExports,
  downloadExport,
  getExportBlob,
  getExportData,
  listExports,
  renameExport,
} from "@/api/exportsApi";
import { ExcelPreviewGrid } from "@/components/ExcelPreviewGrid";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useAppDialog } from "@/hooks/useAppDialog";
import { useToast } from "@/hooks/useToast";
import type { ResultTable } from "@/types/ChatMessage";
import type { ExportFile } from "@/types/Export";
import { formatAbsoluteDateTime, formatFileSize } from "@/utils/formatDate";

export function ExportsPage() {
  const [files, setFiles] = useState<ExportFile[] | null>(null);
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<{ file: ExportFile; title: string } | null>(null);
  const [preview, setPreview] = useState<ExportFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { confirmAction } = useAppDialog();
  const { addToast } = useToast();

  useEffect(() => {
    let active = true;
    void listExports()
      .then((items) => {
        if (active) setFiles(items);
      })
      .catch(() => {
        if (active) setError("The exports library could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, []);

  const deleteSelection = async (ids: string[]) => {
    if (
      busy ||
      !ids.length ||
      !(await confirmAction({
        title: "Delete exports",
        description: `Permanently delete ${ids.length} generated ${ids.length === 1 ? "file" : "files"}?`,
        confirmLabel: "Delete exports",
      }))
    )
      return;
    setBusy(true);
    try {
      await deleteExports(ids);
      setFiles((current) => current?.filter(({ id }) => !ids.includes(id)) ?? []);
      setSelected((current) => current.filter((id) => !ids.includes(id)));
    } catch {
      addToast({ type: "error", title: "Exports could not be deleted" });
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renaming || busy || !renaming.title.trim()) return;
    setBusy(true);
    try {
      const updated = await renameExport(renaming.file.id, renaming.title);
      setFiles(
        (current) => current?.map((file) => (file.id === updated.id ? updated : file)) ?? []
      );
      setRenaming(null);
    } catch {
      addToast({ type: "error", title: "Export could not be renamed" });
    } finally {
      setBusy(false);
    }
  };

  const keyword = query.trim().toLowerCase();
  const visible = files?.filter(
    (file) =>
      (!format || file.format === format) &&
      `${file.title} ${file.filename} ${file.source_session_name ?? ""} ${file.source_query_name ?? ""}`
        .toLowerCase()
        .includes(keyword)
  );

  return (
    <div className="flex h-full flex-col overflow-auto">
      <header className="border-b border-border-subtle p-5">
        <h1 className="text-page-heading">Exports</h1>
      </header>
      <div className="grid gap-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-ui-label">
            Search exports
            <input
              className="desktop-field min-w-0 p-2"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-ui-label">
            File type
            <select
              className="desktop-field p-2"
              value={format}
              onChange={(event) => setFormat(event.target.value)}
            >
              <option value="">All types</option>
              <option value="xlsx">Excel</option>
              <option value="png">PNG</option>
              <option value="svg">SVG</option>
            </select>
          </label>
          {!!selected.length && (
            <button
              type="button"
              className="desktop-list-action text-destructive"
              disabled={busy}
              onClick={() => void deleteSelection(selected)}
            >
              Delete selected ({selected.length})
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-body text-destructive">
            {error}
          </p>
        )}
        {files === null && !error && <output>Loading exports…</output>}
        {visible?.length === 0 && (
          <p className="text-body">
            {files?.length
              ? "No matching exports."
              : "Export a result from Chat, Saved Queries, or a dashboard."}
          </p>
        )}
        <ul className="grid gap-2">
          {visible?.map((file) => (
            <li key={file.id} className="material-surface grid gap-2 rounded-xl p-3">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="checkbox"
                  aria-label={`Select ${file.title}`}
                  checked={selected.includes(file.id)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((current) =>
                      checked ? [...current, file.id] : current.filter((id) => id !== file.id)
                    );
                  }}
                />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-body-em">{file.title}</h2>
                  <p className="truncate text-ui-label text-text-secondary">{file.filename}</p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    className="desktop-list-action"
                    disabled={!file.available}
                    onClick={() => setPreview(file)}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    className="desktop-list-action"
                    disabled={!file.available}
                    onClick={() =>
                      void downloadExport(file).catch(() =>
                        addToast({ type: "error", title: "The generated file is unavailable" })
                      )
                    }
                  >
                    Download
                  </button>
                  <button
                    type="button"
                    className="desktop-list-action"
                    onClick={() => setRenaming({ file, title: file.title })}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="desktop-list-action text-destructive"
                    disabled={busy}
                    onClick={() => void deleteSelection([file.id])}
                  >
                    Delete
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-ui-label text-text-secondary">
                <span>{file.format.toUpperCase()}</span>
                <span>{formatFileSize(file.file_size_bytes)}</span>
                <span>{formatAbsoluteDateTime(file.created_at)}</span>
                {!file.available && <span className="text-destructive">File unavailable</span>}
                {file.source_session_id && (
                  <Link className="underline" to={`/${file.source_session_id}`}>
                    {file.source_session_name || "Conversation"}
                  </Link>
                )}
                {file.source_query_id && (
                  <Link
                    className="underline"
                    to={`/saved-queries?query=${encodeURIComponent(file.source_query_name ?? "")}`}
                  >
                    {file.source_query_name || "Saved query"}
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
      <Dialog open={renaming !== null} onOpenChange={(open) => !open && !busy && setRenaming(null)}>
        <DialogContent>
          <DialogTitle>Rename export</DialogTitle>
          {renaming && (
            <form className="grid gap-3" onSubmit={(event) => void handleRename(event)}>
              <label className="grid gap-1">
                Title
                <input
                  required
                  maxLength={150}
                  className="desktop-field p-2"
                  value={renaming.title}
                  onChange={(event) => setRenaming({ ...renaming, title: event.target.value })}
                />
              </label>
              <button
                className="desktop-list-action justify-self-start"
                type="submit"
                disabled={busy}
              >
                Save title
              </button>
            </form>
          )}
        </DialogContent>
      </Dialog>
      {preview && (
        <ExportPreview key={preview.id} file={preview} onClose={() => setPreview(null)} />
      )}
    </div>
  );
}

function ExportPreview({ file, onClose }: { file: ExportFile; onClose: () => void }) {
  const [table, setTable] = useState<ResultTable | null>(null);
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let url = "";
    async function load() {
      try {
        if (file.format === "xlsx") {
          const result = await getExportData(file.id);
          if (active) setTable(result);
        } else {
          const blob = await getExportBlob(file.id);
          if (active) {
            url = URL.createObjectURL(blob);
            setImage(url);
          }
        }
      } catch {
        if (active) setError("The generated file is unavailable or could not be read.");
      }
    }
    void load();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.format, file.id]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogTitle>{file.title}</DialogTitle>
        {error && <p role="alert">{error}</p>}
        {!table && !image && !error && <output>Loading preview…</output>}
        {table && (
          <div className="h-[55vh] min-h-0">
            <ExcelPreviewGrid result={table} />
          </div>
        )}
        {image && (
          <img src={image} alt={file.title} className="max-h-[65vh] max-w-full object-contain" />
        )}
      </DialogContent>
    </Dialog>
  );
}
