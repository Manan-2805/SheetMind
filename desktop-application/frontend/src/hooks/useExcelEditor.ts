import type { FUniver } from "@univerjs/presets";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { v4 as uuidv4 } from "uuid";

import * as api from "@/api/excelEditorApi";
import { useToast } from "@/hooks/useToast";
import type {
  CellFormatting,
  CellFormattingMap,
  CellValue,
  EditorSession,
  ExcelEditorFile,
  PendingChange,
  SheetData,
} from "@/types/ExcelEditor";

type Workbook = NonNullable<ReturnType<FUniver["getActiveWorkbook"]>>;

function getSheetSnapshot(
  workbook: Workbook,
  snapshot: ReturnType<Workbook["save"]>,
  sheetName: string
) {
  const sheet = workbook.getSheetByName(sheetName);
  const sheetSnapshot = sheet && snapshot.sheets[sheet.getSheetId()];
  if (!sheetSnapshot) throw new Error(`The spreadsheet grid could not read "${sheetName}".`);
  return sheetSnapshot;
}

export function useExcelEditor() {
  const [availableFiles, setAvailableFiles] = useState<ExcelEditorFile[]>([]);
  const [session, setSession] = useState<EditorSession | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedChangeId, setSelectedChangeId] = useState<string | null>(null);
  const [previewFeedback, setPreviewFeedback] = useState<string | null>(null);
  const [workbookVersion, setWorkbookVersion] = useState(0);
  const [history, setHistory] = useState<api.HistoryRecord[]>([]);
  const isLoadingSheet = useRef(false);
  const formattingChanges = useRef<CellFormattingMap>({});
  const pendingSheets = useRef(new Map<string, SheetData>());
  const draftRevision = useRef("");
  const inFlightSync = useRef<Promise<void> | null>(null);
  const lastSyncError = useRef(false);

  const univerRef = useRef<FUniver | null>(null);
  const failedFileIdRef = useRef<string | null>(null);
  const { addToast } = useToast();

  const sessionRef = useRef<EditorSession | null>(null);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const loadAvailableFiles = useCallback(async () => {
    setIsLoading(true);
    try {
      const files = await api.getAvailableFiles();
      setAvailableFiles(files);
    } catch (error) {
      console.error("Failed to load available files:", error);
      addToast({
        type: "error",
        title: "Error loading files",
        description: "Could not load available Excel files.",
      });
    } finally {
      setIsLoading(false);
    }
  }, [addToast]);

  const openFile = useCallback(
    async (fileId: string) => {
      if (failedFileIdRef.current === fileId) {
        console.warn("[ExcelEditor] Skipping openFile as it previously failed:", fileId);
        return;
      }
      setIsLoading(true);
      try {
        const data = await api.openDraft(fileId);
        failedFileIdRef.current = null; // reset failure flag on success
        if (import.meta.env.DEV) {
          const sheetStats = data.sheets.map((sheet) => ({
            sheetName: sheet.sheetName,
            rowCount: sheet.rowCount,
            colCount: sheet.colCount,
          }));
          console.debug("[ExcelEditor] openFile", {
            fileId: data.fileId,
            filename: data.filename,
            sheetCount: data.sheets.length,
            sheetStats,
          });
        }
        formattingChanges.current = {};
        draftRevision.current = data.revision;
        pendingSheets.current.clear();
        setHistory([]);
        setSession({
          fileId: data.fileId,
          filename: data.filename,
          activeSheetIndex: 0,
          sheets: data.sheets,
          formattingMap: data.formattingMap || {},
          changeStack: [],
          isDirty: data.hasDraft,
          hasDraft: data.hasDraft,
          frozenRows: 0,
          frozenCols: 0,
        });
      } catch (error) {
        failedFileIdRef.current = fileId; // set failure flag
        addToast({
          type: "error",
          title: "Failed to open file",
          description: api.describeEditorError(error, "Could not open the workbook."),
        });
      } finally {
        setIsLoading(false);
      }
    },
    [addToast]
  );

  const setActiveSheet = useCallback(
    async (index: number) => {
      const session = sessionRef.current;
      if (!session?.sheets[index]) return;

      if (univerRef.current) {
        const workbook = univerRef.current.getActiveWorkbook();
        if (workbook) {
          const allSheets = workbook.getSheets();
          if (allSheets[index]) {
            allSheets[index].activate();
          }
        }
      }

      const targetSheet = session.sheets[index];
      setSession((prev) => (prev ? { ...prev, activeSheetIndex: index } : null));

      if (!targetSheet.columns || !targetSheet.rows) {
        setIsLoading(true);
        try {
          const data = await api.getDraftSheet(
            session.fileId,
            targetSheet.sheetName,
            draftRevision.current
          );

          if (univerRef.current) {
            const workbook = univerRef.current.getActiveWorkbook();
            const sheet = workbook?.getSheetByName(targetSheet.sheetName);
            if (sheet) {
              isLoadingSheet.current = true;
              try {
                if (data.columns) {
                  data.columns.forEach((colName, cIdx) => {
                    const cellRange = sheet.getRange(0, cIdx, 1, 1);
                    cellRange.setValue(colName);
                    cellRange.setFontWeight("bold");
                    cellRange.setHorizontalAlignment("center");
                  });
                }
                if (data.rows) {
                  const formulas = new Set(data.formulaCells);
                  data.rows.forEach((row, rIdx) => {
                    row.forEach((cellValue, colIndex) => {
                      if (cellValue !== null && cellValue !== undefined) {
                        const cellRange = sheet.getRange(rIdx + 1, colIndex, 1, 1);
                        if (typeof cellValue === "string" && formulas.has(`${rIdx}:${colIndex}`)) {
                          cellRange.setFormula(cellValue);
                        } else {
                          cellRange.setValue(cellValue as never);
                        }
                      }
                    });
                  });
                }
              } finally {
                isLoadingSheet.current = false;
              }
            }
          }

          setSession((prev) => {
            if (!prev) return null;
            const updatedSheets = [...prev.sheets];
            updatedSheets[index] = {
              ...updatedSheets[index],
              columns: data.columns,
              rows: data.rows,
              formulaCells: data.formulaCells,
              rowCount: data.rowCount,
              colCount: data.colCount,
            };
            return { ...prev, sheets: updatedSheets };
          });
        } catch (error) {
          console.error("Failed to load sheet data:", error);
          addToast({
            type: "error",
            title: "Failed to load sheet",
            description: "Could not load sheet data. Please try again.",
          });
        } finally {
          setIsLoading(false);
        }
      }
    },
    [addToast]
  );

  const onWorkbookReady = useCallback(
    (univerAPI: FUniver) => {
      univerRef.current = univerAPI;

      univerAPI.addEvent(univerAPI.Event.ActiveSheetChanged, (params: unknown) => {
        const p = params as { activeSheet?: { getSheetId: () => string } } | undefined;
        const workbook = univerAPI.getActiveWorkbook();
        if (!workbook) return;
        const allSheets = workbook.getSheets();
        const newIndex = allSheets.findIndex(
          (s) => s.getSheetId() === p?.activeSheet?.getSheetId()
        );

        if (newIndex !== -1) {
          const curSession = sessionRef.current;
          if (curSession) {
            setSession((prev) => (prev ? { ...prev, activeSheetIndex: newIndex } : null));

            const targetSheet = curSession.sheets[newIndex];
            if (targetSheet && (!targetSheet.columns || !targetSheet.rows)) {
              setActiveSheet(newIndex);
            }
          }
        }
      });
    },
    [setActiveSheet]
  );

  const extractRowsFromSnapshot = useCallback((sheetSnapshot: Record<string, unknown>) => {
    const cellData = (sheetSnapshot.cellData || {}) as Record<
      number,
      Record<number, { v?: CellValue; f?: string } | undefined> | undefined
    >;
    let lastRow = 0;
    let lastCol = -1;
    for (const [row, cells] of Object.entries(cellData)) {
      for (const [col, cell] of Object.entries(cells || {})) {
        if (cell?.f || (cell?.v !== null && cell?.v !== undefined && cell.v !== "")) {
          lastRow = Math.max(lastRow, Number(row));
          lastCol = Math.max(lastCol, Number(col));
        }
      }
    }

    const columns = Array.from({ length: lastCol + 1 }, (_, col) => {
      const header = cellData[0]?.[col]?.v;
      return header === null || header === undefined || header === ""
        ? `Column ${col + 1}`
        : String(header);
    });
    const formulaCells: string[] = [];
    const rows = Array.from({ length: lastRow }, (_, row) =>
      columns.map((_, col) => {
        const cell = cellData[row + 1]?.[col];
        if (cell?.f) formulaCells.push(`${row}:${col}`);
        return cell?.f ?? cell?.v ?? null;
      })
    );
    return { columns, rows, formulaCells };
  }, []);

  const updateDraftState = useCallback((version: api.DraftVersion) => {
    draftRevision.current = version.revision;
    setSession((current) =>
      current
        ? {
            ...current,
            hasDraft: version.hasDraft,
            isDirty:
              version.hasDraft ||
              pendingSheets.current.size > 0 ||
              Object.keys(formattingChanges.current).length > 0,
            changeStack: current.changeStack.map((change) =>
              change.status === "pending" && change.revision !== version.revision
                ? { ...change, status: "stale" }
                : change
            ),
          }
        : null
    );
  }, []);

  const syncManual = useCallback(async (): Promise<void> => {
    while (
      inFlightSync.current ||
      pendingSheets.current.size ||
      Object.keys(formattingChanges.current).length
    ) {
      if (inFlightSync.current) {
        await inFlightSync.current;
        continue;
      }
      const current = sessionRef.current;
      if (!current) return;
      const sheets = [...pendingSheets.current.values()];
      const formatting = { ...formattingChanges.current };
      const promise = api
        .syncDraft({
          fileId: current.fileId,
          revision: draftRevision.current,
          sheets,
          formattingMap: formatting,
        })
        .then((version) => {
          for (const sheet of sheets)
            if (pendingSheets.current.get(sheet.sheetName) === sheet)
              pendingSheets.current.delete(sheet.sheetName);
          for (const [key, value] of Object.entries(formatting))
            if (formattingChanges.current[key] === value) delete formattingChanges.current[key];
          lastSyncError.current = false;
          updateDraftState(version);
        });
      inFlightSync.current = promise;
      try {
        await promise;
      } finally {
        if (inFlightSync.current === promise) inFlightSync.current = null;
      }
    }
  }, [updateDraftState]);

  const finishManual = useCallback(async () => {
    const workbook = univerRef.current?.getActiveWorkbook();
    if (workbook?.isCellEditing() && !(await workbook.endEditingAsync(true))) {
      throw new Error("Finish editing the selected cell first.");
    }
    await syncManual();
  }, [syncManual]);

  const hasUnstoredEdits = useCallback(
    () =>
      Boolean(
        inFlightSync.current ||
          pendingSheets.current.size ||
          Object.keys(formattingChanges.current).length ||
          univerRef.current?.getActiveWorkbook()?.isCellEditing()
      ),
    []
  );
  const navigation = useBlocker(hasUnstoredEdits);
  useEffect(() => {
    if (navigation.state !== "blocked") return;
    let current = true;
    void finishManual()
      .then(() => {
        if (current) navigation.proceed();
      })
      .catch((error) => {
        if (!current) return;
        navigation.reset();
        addToast({
          type: "error",
          title: "Draft could not be stored",
          description: api.describeEditorError(error, "Retry before leaving this workbook."),
        });
      });
    return () => {
      current = false;
    };
  }, [navigation, finishManual, addToast]);

  const onCellChanged = useCallback(() => {
    if (isLoadingSheet.current || !sessionRef.current) return;
    const workbook = univerRef.current?.getActiveWorkbook();
    const sheetName = workbook?.getActiveSheet()?.getSheetName();
    if (!workbook || !sheetName) return;
    const { columns, rows, formulaCells } = extractRowsFromSnapshot(
      getSheetSnapshot(workbook, workbook.save(), sheetName)
    );
    pendingSheets.current.set(sheetName, {
      sheetName,
      columns,
      rows,
      formulaCells,
      rowCount: rows.length,
      colCount: columns.length,
    });
    setSession((previous) => (previous ? { ...previous, isDirty: true } : null));
    queueMicrotask(
      () =>
        void syncManual().catch((error) => {
          if (lastSyncError.current) return;
          lastSyncError.current = true;
          addToast({
            type: "error",
            title: "Draft could not be stored",
            description: api.describeEditorError(
              error,
              "Try saving again before closing the editor."
            ),
          });
        })
    );
  }, [extractRowsFromSnapshot, syncManual, addToast]);

  useEffect(() => {
    const beforeClosing = (event: BeforeUnloadEvent) => {
      if (!hasUnstoredEdits()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeClosing);
    return () => window.removeEventListener("beforeunload", beforeClosing);
  }, [hasUnstoredEdits]);

  const applyFormatting = useCallback(
    (formatting: CellFormatting) => {
      if (!univerRef.current || !session) return;
      const workbook = univerRef.current.getActiveWorkbook();
      const sheet = workbook?.getActiveSheet();
      if (!sheet) return;

      const selection = workbook?.getActiveRange();
      if (!selection) return;

      if (formatting.bold !== undefined)
        selection.setFontWeight(formatting.bold ? "bold" : "normal");
      if (formatting.italic !== undefined)
        selection.setFontStyle(formatting.italic ? "italic" : "normal");
      if (formatting.fontSize) selection.setFontSize(formatting.fontSize);
      if (formatting.textColor) selection.setFontColor(formatting.textColor);
      if (formatting.bgColor) selection.setBackground(formatting.bgColor);
      if (formatting.align) selection.setHorizontalAlignment(formatting.align as never);

      // Persist to formattingMap for backend save (borders included even though
      // Univer canvas visual is a v2 item)
      const startRow = selection.getRow();
      const startCol = selection.getColumn();
      const endRow = selection.getLastRow();
      const endCol = selection.getLastColumn();
      const sheetName = sheet.getSheetName();

      for (let row = Math.max(1, startRow); row <= endRow; row++) {
        for (let col = startCol; col <= endCol; col++) {
          const key = `${sheetName}:${row - 1}:${col}`;
          const changes = formattingChanges.current;
          changes[key] = { ...changes[key], ...formatting };
        }
      }
      onCellChanged();
    },
    [session, onCellChanged]
  );

  const setFrozen = useCallback((rows: number, cols: number) => {
    setSession((prev) => (prev ? { ...prev, frozenRows: rows, frozenCols: cols } : null));
  }, []);

  const addRowBelow = useCallback(() => {
    if (!univerRef.current) return;
    univerRef.current.executeCommand("sheet.command.insert-row-after", { count: 1 });
    onCellChanged();
  }, [onCellChanged]);

  const deleteSelectedRows = useCallback(() => {
    if (!univerRef.current) return;
    univerRef.current.executeCommand("sheet.command.delete-rows");
    onCellChanged();
  }, [onCellChanged]);

  const addColumnRight = useCallback(() => {
    if (!univerRef.current) return;
    univerRef.current.executeCommand("sheet.command.insert-col-after", { count: 1 });
    onCellChanged();
  }, [onCellChanged]);

  const deleteSelectedColumns = useCallback(() => {
    if (!univerRef.current) return;
    univerRef.current.executeCommand("sheet.command.delete-cols");
    onCellChanged();
  }, [onCellChanged]);

  const reloadWorkbook = useCallback(
    async (fileId: string, activeIndex: number) => {
      const data = await api.openDraft(fileId);
      const index = Math.min(activeIndex, data.sheets.length - 1);
      if (index > 0)
        data.sheets[index] = await api.getDraftSheet(
          fileId,
          data.sheets[index].sheetName,
          data.revision
        );
      updateDraftState(data);
      setSession((prev) =>
        prev?.fileId === fileId
          ? {
              ...prev,
              activeSheetIndex: index,
              sheets: data.sheets,
              formattingMap: data.formattingMap || {},
            }
          : prev
      );
      setWorkbookVersion((version) => version + 1);
    },
    [updateDraftState]
  );

  const submitMutationPrompt = useCallback(
    async (instruction: string) => {
      if (!session || !univerRef.current || isLoading || isSaving || isGenerating) return false;

      setIsGenerating(true);
      setPreviewFeedback(null);
      try {
        await finishManual();
        const activeSheet = session.sheets[session.activeSheetIndex];
        const revision = draftRevision.current;
        if (!activeSheet.rows || !activeSheet.columns) {
          throw new Error("Wait for the worksheet to finish loading.");
        }

        const result = await api.mutateFile({
          fileId: session.fileId,
          sheetName: activeSheet.sheetName,
          userInstruction: instruction,
          draftRevision: revision,
        });

        if (result.operations.length === 0) {
          setSelectedChangeId(null);
          setPreviewFeedback(result.operationSummary || "Describe the change you want to make.");
          return false;
        }

        const newChange: PendingChange = {
          changeId: uuidv4(),
          promptText: instruction,
          operationType: result.operationType,
          targetSheet: activeSheet.sheetName,
          affectedRowCount: result.affectedRowCount,
          diffRows: result.diffRows,
          status: revision === draftRevision.current ? "pending" : "stale",
          revision,
          operations: result.operations,
          operationSummary: result.operationSummary,
        };

        setSession((prev) =>
          prev
            ? {
                ...prev,
                changeStack: [newChange, ...prev.changeStack],
              }
            : null
        );
        setSelectedChangeId(newChange.changeId);
        return true;
      } catch (error) {
        setPreviewFeedback(
          api.describeEditorError(error, "Could not preview the spreadsheet edit.")
        );
        return false;
      } finally {
        setIsGenerating(false);
      }
    },
    [session, isLoading, isSaving, isGenerating, finishManual]
  );

  const acceptChange = useCallback(
    async (changeId: string) => {
      const change = session?.changeStack.find((c) => c.changeId === changeId);
      if (!session || change?.status !== "pending" || isLoading || isSaving || isGenerating) return;
      setIsLoading(true);
      try {
        await finishManual();
        const updated = await api.applyDraft({
          fileId: session.fileId,
          sheetName: change.targetSheet,
          operations: change.operations,
          revision: change.revision,
        });
        setSession((prev) => {
          if (!prev || prev.fileId !== session.fileId) return prev;
          return {
            ...prev,
            changeStack: prev.changeStack.map((item) =>
              item.changeId === changeId
                ? { ...item, status: "accepted" as const, appliedAt: new Date().toISOString() }
                : item
            ),
          };
        });
        updateDraftState(updated);
        await reloadWorkbook(session.fileId, session.activeSheetIndex).catch(() => {
          addToast({
            type: "error",
            title: "Grid could not refresh",
            description: "Your change is in the draft. Reopen the workbook to see it.",
          });
        });
        addToast({
          type: "success",
          title: "Change added to draft",
          description: `${change.affectedRowCount} rows updated.`,
        });
      } catch (err: unknown) {
        addToast({
          type: "error",
          title: "Apply failed",
          description: api.describeEditorError(err, "Could not apply the change."),
        });
      } finally {
        setIsLoading(false);
      }
    },
    [
      session,
      addToast,
      reloadWorkbook,
      isLoading,
      isSaving,
      isGenerating,
      finishManual,
      updateDraftState,
    ]
  );

  const loadHistory = useCallback(async () => {
    if (!session) return;
    try {
      setHistory(await api.getHistory(session.fileId));
    } catch (error) {
      addToast({
        type: "error",
        title: "Could not load history",
        description: api.describeEditorError(error, "Try reopening the workbook."),
      });
    }
  }, [session, addToast]);

  const restoreBackup = useCallback(
    async (historyId: string) => {
      if (!session || !historyId || isLoading || isSaving || isGenerating) return;
      setIsLoading(true);
      try {
        await finishManual();
        await api.updateDraft("restore", {
          fileId: session.fileId,
          historyId,
          revision: draftRevision.current,
        });
        await reloadWorkbook(session.fileId, session.activeSheetIndex);
        setHistory(await api.getHistory(session.fileId));
        setSelectedChangeId(null);
        setSession((prev) =>
          prev?.fileId === session.fileId ? { ...prev, changeStack: [] } : prev
        );
        addToast({ type: "success", title: "Revision loaded into draft" });
      } catch (error) {
        addToast({
          type: "error",
          title: "Restore failed",
          description: api.describeEditorError(error, "Could not restore the workbook."),
        });
      } finally {
        setIsLoading(false);
      }
    },
    [session, addToast, reloadWorkbook, isLoading, isSaving, isGenerating, finishManual]
  );

  const rejectChange = useCallback((changeId: string) => {
    setSession((prev) =>
      prev
        ? {
            ...prev,
            changeStack: prev.changeStack.map((c) =>
              c.changeId === changeId && c.status === "pending"
                ? { ...c, status: "rejected" as const }
                : c
            ),
          }
        : null
    );
  }, []);

  const saveFile = useCallback(async () => {
    if (!session || isSaving || isLoading || isGenerating) return;
    setIsSaving(true);
    try {
      await finishManual();
      const result = await api.updateDraft("save", {
        fileId: session.fileId,
        revision: draftRevision.current,
      });
      updateDraftState(result);
      setHistory(await api.getHistory(session.fileId));
      addToast({
        type: "success",
        title: result.saved ? "Workbook version saved" : "No workbook changes to save",
      });
    } catch (error) {
      addToast({
        type: "error",
        title: "Save failed",
        description: api.describeEditorError(error, "Your workbook draft is still available."),
      });
    } finally {
      setIsSaving(false);
    }
  }, [session, isSaving, isLoading, isGenerating, finishManual, updateDraftState, addToast]);

  const discardDraft = useCallback(async () => {
    if (!session || isSaving || isLoading || isGenerating) return;
    setIsLoading(true);
    try {
      await inFlightSync.current?.catch(() => undefined);
      const state = await api.updateDraft("discard", {
        fileId: session.fileId,
        revision: draftRevision.current,
      });
      pendingSheets.current.clear();
      formattingChanges.current = {};
      updateDraftState(state);
      setSelectedChangeId(null);
      await reloadWorkbook(session.fileId, session.activeSheetIndex);
      addToast({ type: "success", title: "Workbook draft discarded" });
    } catch (error) {
      addToast({
        type: "error",
        title: "Discard failed",
        description: api.describeEditorError(error, "Could not discard the workbook draft."),
      });
    } finally {
      setIsLoading(false);
    }
  }, [session, isSaving, isLoading, isGenerating, updateDraftState, reloadWorkbook, addToast]);

  const downloadFile = useCallback(
    async (draft = false) => {
      if (!session) return;
      try {
        if (draft) await finishManual();
        await api.downloadWorkbook(session.fileId, session.filename, draft);
      } catch (error) {
        addToast({
          type: "error",
          title: "Download failed",
          description: api.describeEditorError(error, "Could not download the workbook."),
        });
      }
    },
    [session, addToast, finishManual]
  );

  return {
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
    activeSheetIndex: session?.activeSheetIndex ?? 0,
    setActiveSheet,
    univerRef,
    onWorkbookReady,
    onCellChanged,
    applyFormatting,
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
  };
}
