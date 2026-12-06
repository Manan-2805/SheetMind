import { AlertTriangle, ChevronLeft, Download, Save, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useNavigate, useSearchParams } from "react-router-dom";
import { downloadVersion, previewVersion } from "@/api/excelEditorApi";
import { EditorAIPanel } from "@/components/editor/EditorAIPanel";
import { EditorFileSelector } from "@/components/editor/EditorFileSelector";
import { EditorGrid } from "@/components/editor/EditorGrid";
import { EditorToolbar } from "@/components/editor/EditorToolbar";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useAppDialog } from "@/hooks/useAppDialog";
import { useExcelEditor } from "@/hooks/useExcelEditor";
import { useToast } from "@/hooks/useToast";
import type { SheetData } from "@/types/ExcelEditor";
import { formatAbsoluteDateTime } from "@/utils/formatDate";

interface ExcelEditorPageProps {
  onViewChange: (
    view: "chat" | "data-sources" | "settings" | "saved-queries" | "exports" | "excel-editor"
  ) => void;
}

export function ExcelEditorPage(props: ExcelEditorPageProps) {
  const [searchParams] = useSearchParams();
  const fileId = searchParams.get("fileId");
  return <EditorWorkspace key={fileId ?? "files"} fileId={fileId} {...props} />;
}

function EditorWorkspace({
  fileId,
  onViewChange,
}: ExcelEditorPageProps & { fileId: string | null }) {
  const { addToast } = useToast();
  const { confirmAction } = useAppDialog();
  const {
    availableFiles,
    loadAvailableFiles,
    openFile,
    session,
    isLoading,
    workbookVersion,
    history,
    loadHistory,
    restoreBackup,
    discardDraft,
    activeSheetIndex,
    univerRef,
    onWorkbookReady,
    onCellChanged,
    setFrozen,
    addRowBelow,
    deleteSelectedRows,
    addColumnRight,
    deleteSelectedColumns,
    isGenerating,
    previewFeedback,
    submitMutationPrompt,
    acceptChange,
    rejectChange,
    selectedChangeId,
    setSelectedChangeId,
    isSaving,
    saveFile,
    downloadFile,
  } = useExcelEditor();
  const [snapshotPreview, setSnapshotPreview] = useState<SheetData | null>(null);
  const [historyId, setHistoryId] = useState("");
  const navigate = useNavigate();

  const handleSelectFile = useCallback(
    (id: string) => navigate(`/excel-editor?fileId=${encodeURIComponent(id)}`),
    [navigate]
  );

  useEffect(() => {
    if (fileId) void openFile(fileId);
    else void loadAvailableFiles();
  }, [fileId, openFile, loadAvailableFiles]);

  if (!session) {
    return (
      <div className="flex h-full flex-col">
        <EditorFileSelector
          files={availableFiles}
          onSelect={handleSelectFile}
          isLoading={isLoading}
          onGoToDataSources={() => onViewChange("data-sources")}
        />
      </div>
    );
  }

  const activeSheet = session.sheets[activeSheetIndex];
  const selectedVersion = history.find((version) => version.id === historyId);

  const confirmStructureChange = async (axis: "rows" | "columns", apply: () => void) => {
    if (
      await confirmAction({
        title: `Delete selected ${axis}`,
        description: `Remove the selected ${axis} from “${activeSheet.sheetName}”. The workbook changes when you save it.`,
        confirmLabel: `Delete ${axis}`,
      })
    )
      apply();
  };

  return (
    <div className="flex h-full flex-col animate-in fade-in duration-300">
      {/* Editor Header */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-default px-4 py-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            onClick={() => navigate("/excel-editor", { replace: true })}
            className="flex items-center gap-1.5  hover:text-primary transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="text-[13px] font-medium">Back</span>
          </button>

          <div className="h-4 w-[1px] bg-border-default" />

          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold text-primary">{session.filename}</h1>
            <span className="rounded-full bg-bg-base border border-border-default px-2 py-0.5 text-[10px] text-tertiary">
              {session.sheets.length} sheets
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {session.isDirty && (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-warning/10 text-warning animate-pulse">
              <div className="h-1.5 w-1.5 rounded-full bg-warning" />
              <span className="text-[10px] font-bold uppercase tracking-wider">Unsaved draft</span>
            </div>
          )}
          {!session.isDirty && <span className="text-ui-label text-text-secondary">Saved</span>}

          <details
            className="relative text-xs"
            onToggle={(event) => {
              if (event.currentTarget.open) {
                setHistoryId("");
                void loadHistory();
              }
            }}
          >
            <summary className="cursor-pointer">Version history</summary>
            <div className="absolute right-0 top-6 z-30 flex gap-2 rounded-lg border border-border-default material-popover p-2">
              <select
                aria-label="Workbook revision"
                className="desktop-field min-w-0"
                value={historyId}
                onChange={(event) => setHistoryId(event.target.value)}
              >
                <option value="">Select a revision</option>
                {history.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    Version {entry.version}
                    {entry.current ? " (current)" : ""} · {formatAbsoluteDateTime(entry.createdAt)}{" "}
                    ·{" "}
                    {entry.restoredFrom
                      ? `Restored from ${entry.restoredFrom}`
                      : entry.operation === "import"
                        ? "Uploaded"
                        : "Saved"}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="desktop-list-action"
                disabled={!selectedVersion || !fileId}
                onClick={() => {
                  if (selectedVersion && fileId)
                    void previewVersion(fileId, selectedVersion.id, activeSheet.sheetName)
                      .then(setSnapshotPreview)
                      .catch(() =>
                        addToast({ type: "error", title: "Version preview unavailable" })
                      );
                }}
              >
                Preview
              </button>
              <button
                type="button"
                className="desktop-list-action"
                disabled={!selectedVersion || !fileId}
                onClick={() => {
                  if (selectedVersion && fileId)
                    void downloadVersion(fileId, selectedVersion, session.filename).catch(() =>
                      addToast({ type: "error", title: "Version download unavailable" })
                    );
                }}
              >
                Download
              </button>
              <button
                type="button"
                onClick={async () => {
                  const confirmed = await confirmAction({
                    title: "Load revision into draft",
                    description:
                      "This replaces any work in the current draft. The saved workbook changes when you click Save to file.",
                    confirmLabel: "Load revision",
                  });
                  if (confirmed) await restoreBackup(historyId);
                }}
                className="desktop-list-action"
                disabled={!historyId || isLoading || isSaving || isGenerating}
              >
                Restore
              </button>
            </div>
          </details>

          <button
            type="button"
            onClick={() => void downloadFile()}
            disabled={isSaving}
            className="flex h-9 items-center gap-2 rounded-lg border border-border-default px-3 text-xs font-semibold hover:bg-bg-hover disabled:opacity-50"
          >
            <Download className="size-3.5" />
            Download saved copy
          </button>

          {session.isDirty && (
            <div className="flex gap-1">
              <button
                type="button"
                className="desktop-list-action"
                disabled={isLoading || isSaving}
                onClick={() => void downloadFile(true)}
              >
                Download draft
              </button>
              <button
                type="button"
                className="desktop-list-action text-destructive"
                disabled={isLoading || isSaving || isGenerating}
                onClick={async () => {
                  if (
                    await confirmAction({
                      title: "Discard workbook draft",
                      description:
                        "Remove all unpublished changes across this workbook. The saved version stays available.",
                      confirmLabel: "Discard draft",
                    })
                  )
                    await discardDraft();
                }}
              >
                Discard draft
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={saveFile}
            disabled={isSaving || isLoading || isGenerating}
            className="flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-semibold text-white shadow-lg shadow-accent/20 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 disabled:grayscale disabled:scale-100"
          >
            {isSaving ? (
              <div className="h-3 w-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save to file
          </button>

          <button
            type="button"
            aria-label="Close workbook"
            onClick={() => navigate("/excel-editor", { replace: true })}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-tertiary hover:bg-bg-hover hover:text-secondary transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Editor Toolbar */}
      <EditorToolbar
        onAddRow={addRowBelow}
        onDeleteRow={() => void confirmStructureChange("rows", deleteSelectedRows)}
        onAddCol={addColumnRight}
        onDeleteCol={() => void confirmStructureChange("columns", deleteSelectedColumns)}
        onFreeze={setFrozen}
      />

      {/* Editor Content Area */}
      <Group orientation="vertical" className="flex-1 min-h-0">
        <Panel defaultSize={60} minSize={30} className="min-h-0">
          <div className="flex flex-col h-full min-h-0">
            <div className="flex-1 relative min-h-0 h-full w-full" inert={isLoading || isSaving}>
              <EditorGrid
                key={workbookVersion}
                sheets={session.sheets}
                activeSheetIndex={activeSheetIndex}
                formattingMap={session.formattingMap}
                frozenRows={session.frozenRows}
                frozenCols={session.frozenCols}
                univerRef={univerRef}
                onWorkbookReady={onWorkbookReady}
                onCellChanged={onCellChanged}
              />
              {activeSheet.rowCount > 5000 && (
                <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2 rounded-lg bg-warning px-3 py-2 text-white shadow-xl animate-in slide-in-from-right-4">
                  <AlertTriangle className="h-4 w-4" />
                  <span className="text-xs font-medium">
                    Large sheet ({activeSheet.rowCount} rows). Virtualization active.
                  </span>
                </div>
              )}
            </div>
          </div>
        </Panel>

        <Separator className="h-2 bg-transparent hover:bg-accent/10 transition-colors group relative z-50">
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100">
            <div className="h-1 w-8 rounded-full bg-accent/40" />
          </div>
        </Separator>

        <Panel minSize={25} defaultSize={40} className="min-h-0">
          <EditorAIPanel
            changeStack={session.changeStack}
            selectedChangeId={selectedChangeId}
            onSelectChange={setSelectedChangeId}
            onAcceptChange={acceptChange}
            onRejectChange={rejectChange}
            onSubmitPrompt={submitMutationPrompt}
            isGenerating={isGenerating}
            previewFeedback={previewFeedback}
            disabled={isSaving || isLoading}
            activeSheetName={activeSheet.sheetName}
          />
        </Panel>
      </Group>
      <Dialog
        open={snapshotPreview !== null}
        onOpenChange={(open) => !open && setSnapshotPreview(null)}
      >
        <DialogContent className="max-w-3xl">
          <DialogTitle>
            Version {selectedVersion?.version} · {snapshotPreview?.sheetName}
          </DialogTitle>
          <div className="max-h-[55vh] overflow-auto">
            <table className="w-full text-left text-body">
              <thead>
                <tr>
                  {snapshotPreview?.columns?.map((column) => (
                    <th key={column} className="p-2">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {snapshotPreview?.rows?.map((row, index) => (
                  <tr key={JSON.stringify([index, row])}>
                    {row.map((cell, position) => (
                      <td
                        key={snapshotPreview.columns?.[position]}
                        className="border-t border-border-subtle p-2"
                      >
                        {String(cell ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
