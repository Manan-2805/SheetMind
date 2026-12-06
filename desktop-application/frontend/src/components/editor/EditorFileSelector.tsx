import { ChevronRight, FileSpreadsheet, TableProperties } from "lucide-react";
import { useState } from "react";
import type { ExcelEditorFile } from "@/types/ExcelEditor";

interface EditorFileSelectorProps {
  files: ExcelEditorFile[];
  onSelect: (fileId: string) => void;
  isLoading: boolean;
  onGoToDataSources: () => void;
}

export function EditorFileSelector({
  files,
  onSelect,
  isLoading,
  onGoToDataSources,
}: EditorFileSelectorProps) {
  const [search, setSearch] = useState("");
  const results = files.filter((file) =>
    file.filename.toLowerCase().includes(search.trim().toLowerCase())
  );

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="material-surface w-full max-w-[520px] rounded-2xl p-8">
          <div className="flex flex-col items-center text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent-subtle">
              <TableProperties className="h-6 w-6 text-accent" />
            </div>
            <h2 className="text-lg font-semibold text-primary">Excel Editor</h2>
            <p className="mt-1 text-sm ">Loading your files...</p>
          </div>

          <div className="mt-8 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-11 w-full animate-pulse rounded-lg bg-bg-hover"
                style={{ backgroundColor: "var(--color-bg-hover)" }}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="material-surface w-full max-w-[520px] rounded-2xl p-8">
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent-subtle">
            <TableProperties className="h-6 w-6 text-accent" />
          </div>
          <h2 className="text-lg font-semibold text-primary">Excel Editor</h2>
          <p className="mt-1 text-sm ">Select an uploaded .xlsx workbook to edit.</p>
        </div>

        <div className="mt-8">
          {files.length === 0 ? (
            <div className="flex flex-col items-center py-8 text-center">
              <p className="text-sm text-tertiary">No files uploaded yet.</p>
              <button
                type="button"
                onClick={onGoToDataSources}
                className="mt-2 text-sm font-medium text-accent hover:underline"
              >
                Go to Data Sources
              </button>
            </div>
          ) : (
            <>
              <input
                type="search"
                aria-label="Search Excel files"
                placeholder="Search files"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="desktop-field mb-3 w-full"
              />
              <div className="grid max-h-[min(40vh,22rem)] gap-1.5 overflow-y-auto pr-1">
                {results.map((file) => (
                  <button
                    key={file.fileId}
                    type="button"
                    onClick={() => onSelect(file.fileId)}
                    disabled={!file.editable}
                    className="desktop-list-row w-full text-left disabled:opacity-50"
                  >
                    <FileSpreadsheet
                      size={18}
                      className="shrink-0 text-accent"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="desktop-list-title block" title={file.filename}>
                        {file.filename}
                      </span>
                      <span className="desktop-list-meta block">
                        {file.editable
                          ? `${file.sheetCount} ${file.sheetCount === 1 ? "sheet" : "sheets"}`
                          : "Read only"}
                      </span>
                    </span>
                    {file.editable && (
                      <ChevronRight
                        size={14}
                        className="shrink-0 text-text-secondary"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                ))}
                {!results.length && (
                  <p className="desktop-list-meta py-2">No files match your search.</p>
                )}
              </div>
            </>
          )}
        </div>

        <div className="mt-4 border-t border-border-default pt-4">
          <p className="text-center text-[11px] text-tertiary">
            Files uploaded in Data Sources appear here automatically.
          </p>
        </div>
      </div>
    </div>
  );
}
