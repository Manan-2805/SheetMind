import { ChevronLeft, ChevronRight, Hash } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { chartImageUrl } from "@/api/apiUrl";
import { getMessageData } from "@/api/chatApi";
import logo from "@/assets/logo.png";
import { useFileAutocomplete } from "@/hooks/useFileAutocomplete";
import { useToast } from "@/hooks/useToast";
import type { ChatMessage as ChatMessageType, ResultTable } from "@/types/ChatMessage";
import { extractReferencedFiles } from "@/utils/chatReferences";
import { formatAbsoluteDateTime } from "@/utils/formatDate";
import { ExcelPreviewGrid } from "../ExcelPreviewGrid";
import { ChatMessageActions } from "./ChatMessageActions";
import { FileAutocomplete } from "./FileAutocomplete";
import { TypingIndicator } from "./TypingIndicator";

interface ChatMessageProps {
  message: ChatMessageType & { versions?: ChatMessageType[] };
  onRegenerate?: () => void;
  onRetry?: () => void;
  onThumbUp?: () => void;
  onThumbDown?: () => void;
  onViewChart?: () => void;
  onDownload?: () => void;
  onStar?: () => void;
  onViewSQL?: () => void;
  onVersionChange?: (delta: number) => void;
  onCopy?: () => void;
  onEdit?: (id: string, content: string, files: string[]) => Promise<boolean>;
  onDelete?: () => void;
}

function renderInline(content: string) {
  return content.split(/(`[^`\n]+`|\*\*[^\n]+?\*\*)/g).map((part, index) => {
    const key = `${index}:${part}`;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={key} className="rounded bg-[var(--color-bg-hover)] px-1 py-px font-mono text-xs">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={key}>{renderInline(part.slice(2, -2))}</strong>;
    }
    return part;
  });
}

function renderContent(content: string) {
  const lines = content.split("\n");
  const blocks = [];
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|");
  const isTableLine = (line: string) => line.trim().startsWith("|");
  const isSeparator = (line: string) =>
    isTableLine(line) && cells(line).every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell));

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (isTableLine(line) && index + 1 < lines.length && isSeparator(lines[index + 1])) {
      const start = index;
      const headers = cells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && isTableLine(lines[index])) {
        rows.push(cells(lines[index++]));
      }
      index--;
      blocks.push(
        <table key={`table-${start}`}>
          <thead>
            <tr>
              {headers.map((header, column) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: The markdown header columns can repeat and have no persistent identifiers.
                <th key={`${header}:${column}`}>{renderInline(header.trim())}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Generated markdown rows have no stable identifiers.
              <tr key={rowIndex}>
                {headers.map((header, column) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: The markdown columns can repeat and have no persistent identifiers.
                  <td key={`${header}:${column}`}>{renderInline(row[column]?.trim() ?? "")}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    } else {
      blocks.push(
        <Fragment key={`line-${index}`}>
          {renderInline(line)}
          {index < lines.length - 1 && "\n"}
        </Fragment>
      );
    }
  }
  return blocks;
}

export function ChatMessage({
  message,
  onRegenerate,
  onRetry,
  onThumbUp,
  onThumbDown,
  onViewChart,
  onDownload,
  onStar,
  onViewSQL,
  onVersionChange,
  onCopy,
  onEdit,
  onDelete,
}: ChatMessageProps) {
  const [localData, setLocalData] = useState<ResultTable | null>(message.result_data || null);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [fetchAttempted, setFetchAttempted] = useState(false);
  const result = localData ?? message.result_data;
  const { addToast } = useToast();

  const chartUrl =
    message.chart_url ||
    ((message.result_data as unknown as Record<string, unknown> | null)?.chart_url as
      | string
      | undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Reset a paged result when a different message reuses this component.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalData(message.result_data || null);
  }, [message.id, message.result_data]);

  const handlePageChange = async (newPage: number) => {
    if (isLoadingData) return;
    setIsLoadingData(true);
    try {
      const data = await getMessageData(message.id, newPage);
      setLocalData(data);
    } catch (e) {
      console.error(e);
      addToast({ type: "error", title: "Error", description: "Failed to load page data" });
    } finally {
      setIsLoadingData(false);
    }
  };

  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const {
    showAutocomplete,
    autocompleteQuery,
    triggerIndex,
    files,
    detectTrigger,
    dismiss: dismissAutocomplete,
  } = useFileAutocomplete();

  useEffect(() => {
    if (
      message.role === "assistant" &&
      message.sql_generated &&
      !message.sql_generated.startsWith("ERROR") &&
      !message.result_data &&
      !localData &&
      !isLoadingData &&
      !message.is_typing &&
      !fetchAttempted
    ) {
      /* eslint-disable react-hooks/set-state-in-effect */
      setFetchAttempted(true);
      setIsLoadingData(true);
      /* eslint-enable react-hooks/set-state-in-effect */
      getMessageData(message.id)
        .then(setLocalData)
        .catch(console.error)
        .finally(() => setIsLoadingData(false));
    }
  }, [message, localData, isLoadingData, fetchAttempted]);

  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState(message.content);
  useEffect(() => {
    if (isEditing) editTextareaRef.current?.focus();
  }, [isEditing]);

  const referencedFiles = useMemo(
    () => extractReferencedFiles(editContent, files),
    [editContent, files]
  );

  const handleSaveEdit = async () => {
    if (editContent.trim() && (await onEdit?.(message.id, editContent, referencedFiles))) {
      setIsEditing(false);
    }
  };

  const handleCancelEdit = () => {
    setEditContent(message.content);
    setIsEditing(false);
    dismissAutocomplete();
  };

  const handleAutocompleteSelect = (insertValue: string) => {
    const pos = editTextareaRef.current?.selectionStart ?? editContent.length;
    const before = editContent.slice(0, triggerIndex);
    const after = editContent.slice(pos);
    const newVal = `${before}#${insertValue} ${after}`;
    setEditContent(newVal);
    dismissAutocomplete();
    setTimeout(() => {
      editTextareaRef.current?.focus();
      const newPos = before.length + insertValue.length + 2;
      editTextareaRef.current?.setSelectionRange(newPos, newPos);
    }, 0);
  };

  const handleCopyTable = () => {
    const data = message.result_data || localData;
    if (!data) return;

    const headers = data.columns.map((c) => c.label).join(",");
    const rows = data.rows
      .map((row) =>
        data.columns
          .map((col) => {
            const val = row[col.key];
            return typeof val === "string" && val.includes(",") ? `"${val}"` : String(val ?? "");
          })
          .join(",")
      )
      .join("\n");

    const csv = `${headers}\n${rows}`;
    navigator.clipboard.writeText(csv);
    addToast({ type: "success", title: "Copied", description: "Table data copied as CSV" });
  };

  if (message.is_typing) {
    return <TypingIndicator status={message.typing_status} />;
  }

  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end py-2">
        {isEditing ? (
          <div className="w-full max-w-[80%] flex flex-col gap-2 relative">
            {showAutocomplete && (
              <FileAutocomplete
                files={files}
                triggerIndex={triggerIndex}
                query={autocompleteQuery}
                onSelect={handleAutocompleteSelect}
                onDismiss={dismissAutocomplete}
                anchorRef={editTextareaRef}
              />
            )}
            <div className="relative">
              <textarea
                ref={editTextareaRef}
                value={editContent}
                onChange={(e) => {
                  setEditContent(e.target.value);
                  detectTrigger(e.target.value, e.target.selectionStart ?? 0);
                }}
                className="w-full rounded-xl px-4 py-3 text-body outline-none border focus:ring-2 focus:ring-[var(--color-accent)] focus:ring-offset-1 focus:ring-offset-[var(--color-bg-base)] transition-all resize-none scrollbar-thin"
                style={{
                  backgroundColor: "var(--color-bg-elevated)",
                  color: "var(--color-text-primary)",
                  borderColor: "var(--color-border-default)",
                  minHeight: "120px",
                }}
                onKeyDown={(e) => {
                  if (
                    showAutocomplete &&
                    ["ArrowUp", "ArrowDown", "Enter", "Escape"].includes(e.key)
                  ) {
                    return;
                  }
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleSaveEdit();
                  if (e.key === "Escape") handleCancelEdit();
                }}
              />
              <button
                type="button"
                onClick={() => {
                  const ta = editTextareaRef.current;
                  if (!ta) return;
                  const pos = ta.selectionStart ?? editContent.length;
                  const next = `${editContent.slice(0, pos)}#${editContent.slice(pos)}`;
                  setEditContent(next);
                  detectTrigger(next, pos + 1);
                  setTimeout(() => {
                    ta.setSelectionRange(pos + 1, pos + 1);
                    ta.focus();
                  }, 0);
                }}
                className="absolute right-3 bottom-3 p-1.5 rounded-md hover:bg-[var(--color-bg-hover)] transition-colors"
                style={{ color: "var(--color-text-tertiary)" }}
                title="Reference a file"
              >
                <Hash size={14} />
              </button>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-3 py-1.5 rounded-lg text-ui-label font-medium transition-colors"
                style={{
                  backgroundColor: "var(--color-bg-hover)",
                  color: "var(--color-text-secondary)",
                  border: "1px solid var(--color-border-default)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                className="px-3 py-1.5 rounded-lg text-ui-label font-medium transition-all active:scale-[0.98]"
                style={{
                  backgroundColor: "var(--color-accent)",
                  color: "#fff",
                }}
              >
                Save & Resend
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-end gap-1 max-w-[60%]">
              <div
                className="w-full rounded-xl px-4 py-2.5 text-body"
                style={{
                  backgroundColor: "var(--color-bg-hover)",
                  color: "var(--color-text-primary)",
                  borderBottomRightRadius: "2px",
                  border: "1px solid var(--color-border-default)",
                }}
              >
                <p className="whitespace-pre-wrap">{message.content}</p>
              </div>
              <span className="text-[10px] pr-1" style={{ color: "var(--color-text-tertiary)" }}>
                {formatAbsoluteDateTime(message.created_at)}
              </span>
            </div>
            <ChatMessageActions
              message={message}
              onCopy={onCopy}
              onEdit={() => setIsEditing(true)}
              onDelete={onDelete}
            />
            {onRetry && (
              <button type="button" className="desktop-list-action self-end" onClick={onRetry}>
                Retry
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="group flex gap-3 py-4">
      <img
        src={logo}
        alt="SheetMind"
        className="mt-0.5 h-5 w-5 shrink-0 rounded-sm object-contain shadow-sm"
        aria-hidden="true"
      />

      <div className="flex flex-1 flex-col gap-2 min-w-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              className="text-ui-label font-semibold"
              style={{ color: "var(--color-text-primary)" }}
            >
              SheetMind
            </span>
            <span className="text-ui-label" style={{ color: "var(--color-text-tertiary)" }}>
              {formatAbsoluteDateTime(message.created_at)}
            </span>
          </div>

          {message.versions && message.versions.length > 1 && (
            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => onVersionChange?.(-1)}
                disabled={message.versions.findIndex((v) => v.id === message.id) === 0}
                className="p-1 rounded-md hover:bg-[var(--color-bg-hover)] disabled:opacity-30"
                style={{ color: "var(--color-text-tertiary)" }}
              >
                <ChevronLeft size={14} />
              </button>
              <span
                className="text-[10px] font-medium"
                style={{ color: "var(--color-text-tertiary)" }}
              >
                {message.versions.findIndex((v) => v.id === message.id) + 1} /{" "}
                {message.versions.length}
              </span>
              <button
                type="button"
                onClick={() => onVersionChange?.(1)}
                disabled={
                  message.versions.findIndex((v) => v.id === message.id) ===
                  message.versions.length - 1
                }
                className="p-1 rounded-md hover:bg-[var(--color-bg-hover)] disabled:opacity-30"
                style={{ color: "var(--color-text-tertiary)" }}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>

        <div
          className="text-body whitespace-pre-wrap bot-message-content"
          style={{ color: "var(--color-text-primary)" }}
        >
          {renderContent(message.content)}
        </div>

        {/* Render Auto Chart */}
        {chartUrl && (
          <div
            className="mt-4 border rounded-xl overflow-hidden p-4 flex flex-col items-center justify-center bg-[#1E1E1E]/50 backdrop-blur-md animate-in fade-in"
            style={{ borderColor: "var(--color-border-default)" }}
          >
            <span
              className="text-ui-label font-semibold mb-2 self-start"
              style={{ color: "var(--color-text-secondary)" }}
            >
              Auto Generated Chart
            </span>
            <img
              src={chartImageUrl(chartUrl)}
              referrerPolicy="no-referrer"
              alt="Auto Generated Chart"
              className="max-h-[300px] w-auto object-contain rounded-lg shadow-lg border"
              style={{ borderColor: "rgba(255, 255, 255, 0.1)" }}
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          </div>
        )}

        {isLoadingData && !localData ? (
          <p
            className="text-body italic mt-4 animate-pulse"
            style={{ color: "var(--color-text-tertiary)" }}
          >
            Loading table data...
          </p>
        ) : result ? (
          <div className="mt-4 flex flex-col gap-2">
            <div
              className="border rounded-xl overflow-hidden relative"
              style={{ borderColor: "var(--color-border-default)", height: "300px" }}
            >
              {isLoadingData && (
                <div className="absolute inset-0 bg-black/30 backdrop-blur-sm z-10 flex items-center justify-center">
                  <span className="text-body font-medium text-white">Loading page...</span>
                </div>
              )}
              <ExcelPreviewGrid result={result} />
            </div>

            {/* Pagination Controls */}
            {((localData || message.result_data)?.total_pages ?? 1) > 1 && (
              <div className="flex items-center justify-between px-2 py-1 bg-transparent text-ui-label mt-1">
                <span
                  className="text-body text-[12px]"
                  style={{ color: "var(--color-text-tertiary)" }}
                >
                  Showing page {(localData || message.result_data)?.page ?? 1} of{" "}
                  {(localData || message.result_data)?.total_pages ?? 1} (
                  {(localData || message.result_data)?.total_rows ?? 0} rows total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handlePageChange(((localData || message.result_data)?.page ?? 1) - 1)
                    }
                    disabled={((localData || message.result_data)?.page ?? 1) <= 1 || isLoadingData}
                    className="p-1 rounded-md hover:bg-[var(--color-bg-hover)] disabled:opacity-30 border transition-all text-xs flex items-center gap-1 px-2.5 py-1"
                    style={{
                      borderColor: "var(--color-border-default)",
                      color: "var(--color-text-secondary)",
                    }}
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handlePageChange(((localData || message.result_data)?.page ?? 1) + 1)
                    }
                    disabled={
                      ((localData || message.result_data)?.page ?? 1) >=
                        ((localData || message.result_data)?.total_pages ?? 1) || isLoadingData
                    }
                    className="p-1 rounded-md hover:bg-[var(--color-bg-hover)] disabled:opacity-30 border transition-all text-xs flex items-center gap-1 px-2.5 py-1"
                    style={{
                      borderColor: "var(--color-border-default)",
                      color: "var(--color-text-secondary)",
                    }}
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {message.nl_summary && (
          <p className="text-body italic" style={{ color: "var(--color-text-secondary)" }}>
            {message.nl_summary}
          </p>
        )}

        {onRetry && (
          <button type="button" className="desktop-list-action self-start" onClick={onRetry}>
            Retry
          </button>
        )}
        <ChatMessageActions
          message={message}
          onRegenerate={onRegenerate}
          onThumbUp={onThumbUp}
          onThumbDown={onThumbDown}
          onViewChart={onViewChart}
          onDownload={onDownload}
          onStar={onStar}
          onViewSQL={onViewSQL}
          onCopy={onCopy}
          onCopyTable={handleCopyTable}
        />
      </div>
    </div>
  );
}
