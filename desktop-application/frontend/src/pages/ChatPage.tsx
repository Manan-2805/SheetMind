import { Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { exportMessage, getMessageData, setMessageFeedback } from "@/api/chatApi";
import { getDataSources } from "@/api/dataSourcesApi";
import { createSavedQuery, generateLabel } from "@/api/savedQueriesApi";
import { ChatContextIndicator } from "@/components/chat/ChatContextIndicator";
import { ChatEmptyState } from "@/components/chat/ChatEmptyState";
import { ChatInput } from "@/components/chat/ChatInput";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { ChatSourcesPicker } from "@/components/chat/ChatSourcesPicker";
import { FeedbackModal } from "@/components/chat/FeedbackModal";
import { RegenerateModal } from "@/components/chat/RegenerateModal";
import { QueryResultPanel } from "@/components/QueryResultPanel";
import { SkeletonChatMessage } from "@/components/skeletons/SkeletonChatMessage";
import { useAppDialog } from "@/hooks/useAppDialog";
import { useToast } from "@/hooks/useToast";
import { websocketService } from "@/services/websocketService";
import type { ChatMessage as ChatMessageType, ResultTable } from "@/types/ChatMessage";
import type { DataSource } from "@/types/DataSource";

interface ChatPageProps {
  messages: ChatMessageType[];
  isLoadingMessages: boolean;
  isSending: boolean;
  stopGeneration: () => void;
  sendError: string | null;
  onRetrySend?: () => Promise<void>;
  sendChatMessage: (content: string, files?: string[], sources?: string[]) => Promise<void>;
  sourceSheetIds: string[] | null;
  onUpdateSources: (ids: string[]) => Promise<void>;
  loadSessions: () => Promise<void>;
  startNewChat: () => void;
  activeSessionId: string | null;
  sessionTitle?: string;
  hasOlderMessages?: boolean;
  hasNewerMessages?: boolean;
  isLoadingOlder?: boolean;
  focusMessageId?: string | null;
  onLoadOlder?: () => Promise<boolean>;
  onJumpToLatest?: () => void;
  onUpdateMessage?: (msg: ChatMessageType) => void;
  onDeleteMessage?: (id: string) => void;
  onEditMessage?: (id: string, content: string, files: string[]) => void;
  onRegenerateSubmit?: (msg: ChatMessageType, reason: string, instruction: string) => void;
  onNewChat?: () => void;
  followups?: string[];
  onFollowupClick?: (text: string) => void;
  sqlRetryStatus?: { attempt: number; max: number; error?: string } | null;
}

interface SaveQueryState {
  msg: ChatMessageType;
  nlQuery: string;
}

export function ChatPage({
  messages,
  isLoadingMessages,
  isSending,
  stopGeneration,
  sendError,
  onRetrySend,
  sendChatMessage,
  sourceSheetIds,
  onUpdateSources,
  loadSessions,
  activeSessionId,
  sessionTitle,
  hasOlderMessages,
  hasNewerMessages,
  isLoadingOlder,
  focusMessageId,
  onLoadOlder,
  onJumpToLatest,
  onUpdateMessage,
  onDeleteMessage,
  onEditMessage,
  onRegenerateSubmit,
  followups,
  onFollowupClick,
  sqlRetryStatus,
}: ChatPageProps) {
  const focusOnMount = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
  const fieldId = useId();
  const [inputValue, setInputValue] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollAnchor = useRef<{ first: string | undefined; top: number; height: number } | null>(
    null
  );
  const atLatest = useRef(true);
  const landedFocus = useRef<string | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const [activeDot, setActiveDot] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const isFirstLoad = useRef(true);
  const [sourceFiles, setSourceFiles] = useState<DataSource[] | null>(null);
  const [sqlModal, setSqlModal] = useState<{ sql: string } | null>(null);
  const [saveModal, setSaveModal] = useState<SaveQueryState | null>(null);
  const [saveLabel, setSaveLabel] = useState("");
  const [isGeneratingLabel, setIsGeneratingLabel] = useState(false);
  const [isSavingQuery, setIsSavingQuery] = useState(false);
  const [activeResult, setActiveResult] = useState<{
    message: ChatMessageType;
    result: ResultTable;
  } | null>(null);
  const [isLoadingResult, setIsLoadingResult] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [feedbackModal, setFeedbackModal] = useState<{
    msg: ChatMessageType;
    type: "like" | "dislike";
  } | null>(null);
  const [regenerateModal, setRegenerateModal] = useState<ChatMessageType | null>(null);
  const { addToast } = useToast();
  const { confirmAction } = useAppDialog();

  useEffect(() => {
    let request = 0;
    const refresh = async () => {
      const current = ++request;
      try {
        const sources = await getDataSources();
        if (current === request)
          setSourceFiles(sources.filter((source) => source.status === "completed"));
      } catch {
        if (current === request) setSourceFiles((previous) => previous ?? []);
      }
    };
    void refresh();
    const unsubscribe = websocketService.addListener((payload) => {
      if (payload.type === "status_update") void refresh();
    });
    return () => {
      request += 1;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (isFirstLoad.current) {
      loadSessions();
      isFirstLoad.current = false;
    }
  }, [loadSessions]);

  const jumpTo = useCallback((id: string) => {
    const scroll = scrollRef.current;
    const target = scroll?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    if (!scroll || !target) return false;
    atLatest.current = false;
    scroll.scrollTop +=
      target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 30;
    setHighlight(id);
    setActiveDot(id);
    setShowLatest(true);
    return true;
  }, []);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || isLoadingMessages) return;
    const anchor = scrollAnchor.current;
    if (anchor && anchor.first !== messages[0]?.id) {
      scroll.scrollTop = anchor.top + scroll.scrollHeight - anchor.height;
      scrollAnchor.current = null;
      return;
    }
    if (focusMessageId) {
      if (landedFocus.current !== focusMessageId && jumpTo(focusMessageId))
        landedFocus.current = focusMessageId;
      return;
    }
    if (landedFocus.current || atLatest.current) {
      landedFocus.current = null;
      atLatest.current = true;
      scroll.scrollTop = scroll.scrollHeight;
    }
  }, [messages, isLoadingMessages, focusMessageId, jumpTo]);

  useEffect(() => {
    if (!highlight) return;
    const timer = window.setTimeout(() => setHighlight(null), 2000);
    return () => window.clearTimeout(timer);
  }, [highlight]);

  const updateScroll = (scroll: HTMLDivElement) => {
    atLatest.current = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 140;
    setShowLatest(!atLatest.current);
    const viewport = scroll.getBoundingClientRect();
    const users = Array.from(scroll.querySelectorAll<HTMLElement>("[data-message-user]"));
    const current =
      users.findLast((item) => item.getBoundingClientRect().top <= viewport.top + 100) ?? users[0];
    setActiveDot(current?.dataset.messageId ?? null);
    if (
      scroll.scrollTop > 90 ||
      !hasOlderMessages ||
      isLoadingOlder ||
      scrollAnchor.current ||
      !onLoadOlder
    )
      return;
    scrollAnchor.current = {
      first: messages[0]?.id,
      top: scroll.scrollTop,
      height: scroll.scrollHeight,
    };
    void onLoadOlder().then((loaded) => {
      if (!loaded) scrollAnchor.current = null;
    });
  };

  const jumpToLatest = () => {
    atLatest.current = true;
    if (focusMessageId || hasNewerMessages) onJumpToLatest?.();
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  };

  const availableSheetIds = (sourceFiles ?? []).flatMap((source) =>
    source.sheets.map((sheet) => sheet.id)
  );
  const selectedSheets = sourceSheetIds
    ? availableSheetIds.filter((id) => sourceSheetIds.includes(id))
    : availableSheetIds;

  const handleSend = async (text: string, files: string[]) => {
    if (!text || isSending || hasNewerMessages) return;
    atLatest.current = true;
    setInputValue("");
    await sendChatMessage(text, files, selectedSheets);
  };

  const handleSuggestion = (text: string) => {
    setInputValue(text);
  };

  const handleThumbUp = useCallback((msg: ChatMessageType) => {
    if (msg.feedback) return; // Prevent if already set
    setFeedbackModal({ msg, type: "like" });
  }, []);

  const handleThumbDown = useCallback((msg: ChatMessageType) => {
    if (msg.feedback) return; // Prevent if already set
    setFeedbackModal({ msg, type: "dislike" });
  }, []);

  const handleFeedbackSubmit = useCallback(
    async (type: "like" | "dislike", reason: string) => {
      if (!feedbackModal || !onUpdateMessage) return;
      try {
        await setMessageFeedback(feedbackModal.msg.id, type, reason);
        onUpdateMessage({ ...feedbackModal.msg, feedback: type, feedback_reason: reason });
        addToast({
          type: "success",
          title: "Feedback saved",
          description: "Thank you for your feedback!",
        });
      } catch {
        addToast({ type: "error", title: "Error", description: "Could not save feedback" });
      }
    },
    [feedbackModal, addToast, onUpdateMessage]
  );

  const handleRegenerate = useCallback(
    (msg: ChatMessageType) => {
      if (!activeSessionId) return;
      setRegenerateModal(msg);
    },
    [activeSessionId]
  );

  const handleRegenerateModalSubmit = useCallback(
    async (reason: string, instruction: string) => {
      if (!activeSessionId || !regenerateModal || !onRegenerateSubmit) return;
      onRegenerateSubmit(regenerateModal, reason, instruction);
      setRegenerateModal(null);
    },
    [activeSessionId, regenerateModal, onRegenerateSubmit]
  );

  const handleCopyMessage = useCallback(
    (msg: ChatMessageType) => {
      navigator.clipboard.writeText(msg.content);
      addToast({ type: "success", title: "Copied", description: "Message copied to clipboard" });
    },
    [addToast]
  );

  const handleDeleteMessage = useCallback(
    async (msg: ChatMessageType) => {
      if (
        onDeleteMessage &&
        (await confirmAction({
          title: "Delete message",
          description:
            "This message and all messages after it will be removed from this conversation.",
          confirmLabel: "Delete messages",
        }))
      ) {
        onDeleteMessage(msg.id);
      }
    },
    [onDeleteMessage, confirmAction]
  );

  const handleEditMessage = useCallback(
    async (msg: ChatMessageType, newContent: string, newFiles: string[]) => {
      if (!onEditMessage) return false;
      const index = messages.findIndex((message) => message.id === msg.id);
      if (index === -1) return false;
      if (
        index < messages.length - 1 &&
        !(await confirmAction({
          title: "Edit earlier message",
          description: "Saving this edit will remove later messages and generate a new answer.",
          confirmLabel: "Save and regenerate",
        }))
      )
        return false;
      onEditMessage(msg.id, newContent, newFiles);
      return true;
    },
    [onEditMessage, messages, confirmAction]
  );

  const handleViewChart = useCallback(
    async (msg: ChatMessageType) => {
      if (!msg.sql_generated || msg.sql_generated.startsWith("ERROR")) {
        addToast({
          type: "error",
          title: "No data",
          description: "This message has no results to chart.",
        });
        return;
      }
      if (msg.result_data) {
        setActiveResult({ message: msg, result: msg.result_data });
        return;
      }
      if (isLoadingResult) return;

      setIsLoadingResult(true);
      try {
        const result = await getMessageData(msg.id);
        setActiveResult({ message: msg, result });
      } catch {
        addToast({
          type: "error",
          title: "Error",
          description: "Could not load results for charting",
        });
      } finally {
        setIsLoadingResult(false);
      }
    },
    [addToast, isLoadingResult]
  );

  const handleExport = useCallback(
    async (msg: ChatMessageType) => {
      if (!msg.sql_generated || msg.sql_generated.startsWith("ERROR")) {
        addToast({
          type: "error",
          title: "No data",
          description: "This message has no results to export.",
        });
        return;
      }
      if (isExporting) return;
      setIsExporting(true);
      try {
        await exportMessage(msg.id);
        addToast({
          type: "success",
          title: "Exported",
          description: "Excel file saved to artifacts",
        });
      } catch {
        addToast({ type: "error", title: "Error", description: "Could not export to Excel" });
      } finally {
        setIsExporting(false);
      }
    },
    [addToast, isExporting]
  );

  const handleViewSQL = useCallback((msg: ChatMessageType) => {
    if (msg.sql_generated) {
      setSqlModal({ sql: msg.sql_generated });
    }
  }, []);

  const handleOpenSaveModal = useCallback(
    (msg: ChatMessageType) => {
      if (!msg.sql_generated) {
        addToast({
          type: "error",
          title: "No SQL",
          description: "This message has no SQL to save",
        });
        return;
      }
      const userMessages = messages.filter((m) => m.role === "user");
      const userMsg = userMessages[userMessages.length - 1];
      setSaveModal({ msg, nlQuery: userMsg?.content ?? "" });
      setSaveLabel(userMsg?.content?.slice(0, 60) ?? "");
    },
    [messages, addToast]
  );

  const handleAIGenerateLabel = async () => {
    if (!saveModal) return;
    setIsGeneratingLabel(true);
    try {
      const label = await generateLabel(saveModal.nlQuery, saveModal.msg.sql_generated ?? "");
      setSaveLabel(label);
    } catch {
      addToast({ type: "error", title: "Error", description: "Could not generate label" });
    } finally {
      setIsGeneratingLabel(false);
    }
  };

  const handleConfirmSave = async () => {
    if (!saveModal || !saveLabel.trim()) return;
    setIsSavingQuery(true);
    try {
      await createSavedQuery({
        label: saveLabel.trim(),
        nl_query: saveModal.nlQuery,
        sql_query: saveModal.msg.sql_generated ?? "",
      });
      addToast({
        type: "success",
        title: "Query saved",
        description: `"${saveLabel.trim()}" added to Saved Queries`,
      });
      setSaveModal(null);
      setSaveLabel("");
    } catch {
      addToast({ type: "error", title: "Error", description: "Could not save query" });
    } finally {
      setIsSavingQuery(false);
    }
  };

  const [activeVersions, setActiveVersions] = useState<Record<string, number>>({});

  // Whenever messages change (e.g. after regeneration), update activeVersions
  // to point to the latest version index for each parent message
  useEffect(() => {
    const assistantGroups: Record<string, ChatMessageType[]> = {};
    messages.forEach((msg) => {
      if (msg.role === "assistant" && msg.parent_user_message_id) {
        if (!assistantGroups[msg.parent_user_message_id]) {
          assistantGroups[msg.parent_user_message_id] = [];
        }
        assistantGroups[msg.parent_user_message_id].push(msg);
      }
    });

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActiveVersions((prev) => {
      const next = { ...prev };
      let changed = false;
      Object.entries(assistantGroups).forEach(([parentId, versions]) => {
        const latestIdx = versions.length - 1;
        if (prev[parentId] !== latestIdx) {
          next[parentId] = latestIdx;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [messages]);

  const groupedMessages = useMemo(() => {
    const groups: (ChatMessageType & { versions?: ChatMessageType[] })[] = [];
    const assistantGroups: Record<string, ChatMessageType[]> = {};

    // First, collect all assistant messages by their parent
    messages.forEach((msg) => {
      if (msg.role === "assistant" && msg.parent_user_message_id) {
        if (!assistantGroups[msg.parent_user_message_id]) {
          assistantGroups[msg.parent_user_message_id] = [];
        }
        assistantGroups[msg.parent_user_message_id].push(msg);
      }
    });

    // Now build the final list
    messages.forEach((msg) => {
      if (msg.role === "user") {
        groups.push(msg);
        const versions = assistantGroups[msg.id];
        if (versions && versions.length > 0) {
          // Sort versions by created_at or version number
          const sortedVersions = [...versions].sort((a, b) => (a.version || 0) - (b.version || 0));
          const typingVersion = sortedVersions.find((v) => v.is_typing);
          const activeIdx = activeVersions[msg.id] ?? sortedVersions.length - 1;
          const clampedIdx = Math.max(0, Math.min(activeIdx, sortedVersions.length - 1));

          const baseMsg = typingVersion || sortedVersions[clampedIdx];
          const activeMsg = { ...baseMsg, versions: sortedVersions };
          groups.push(activeMsg);
        }
      } else if (msg.role === "assistant" && !msg.parent_user_message_id) {
        // Fallback for assistant messages without parent
        groups.push(msg);
      }
    });

    return groups;
  }, [messages, activeVersions]);

  const retryQuestion = (message: ChatMessageType) => {
    const question =
      message.role === "user"
        ? message
        : messages.find((item) => item.id === message.parent_user_message_id);
    if (!question || isSending || !onRegenerateSubmit) return;
    setActiveVersions((versions) => {
      const next = { ...versions };
      delete next[question.id];
      return next;
    });
    onRegenerateSubmit(question, "", "");
  };

  const handleVersionChange = (parentMsgId: string, delta: number) => {
    const versions = groupedMessages.find(
      (m: ChatMessageType & { versions?: ChatMessageType[] }) =>
        m.parent_user_message_id === parentMsgId
    )?.versions;
    if (!versions) return;

    setActiveVersions((prev: Record<string, number>) => {
      const currentIdx = prev[parentMsgId] ?? versions.length - 1;
      const nextIdx = Math.max(0, Math.min(currentIdx + delta, versions.length - 1));
      return { ...prev, [parentMsgId]: nextIdx };
    });
  };

  const loadedQuestions = messages.filter((message) => message.role === "user");
  const isEmpty = messages.length === 0 && !isLoadingMessages;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {sessionTitle && (
        <header className="shrink-0 border-b border-border-subtle px-6 py-2">
          <h1 className="truncate text-body-em text-primary">{sessionTitle}</h1>
        </header>
      )}
      <div className="flex flex-1 flex-col overflow-hidden">
        {isLoadingMessages ? (
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 py-4 scrollbar-thin">
            <SkeletonChatMessage />
            <SkeletonChatMessage />
            <SkeletonChatMessage />
          </div>
        ) : isEmpty ? (
          <ChatEmptyState
            onSuggestion={handleSuggestion}
            sheetIds={selectedSheets}
            schemaVersion={(sourceFiles ?? [])
              .flatMap((source) => source.sheets)
              .filter((sheet) => selectedSheets.includes(sheet.id))
              .map((sheet) => `${sheet.id}:${sheet.imported_at}:${sheet.col_count}`)
              .sort()
              .join("|")}
            isComposing={Boolean(inputValue)}
          />
        ) : (
          <div className="relative flex min-h-0 flex-1">
            <div
              ref={scrollRef}
              onScroll={(event) => updateScroll(event.currentTarget)}
              className="flex-1 overflow-y-auto px-6 py-4 scrollbar-thin [overflow-anchor:none]"
              data-chat-transcript
            >
              <div className="mx-auto max-w-3xl">
                {isLoadingOlder && (
                  <output className="desktop-overlay absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-lg px-3 py-1 text-ui-label">
                    Loading older messages…
                  </output>
                )}
                {groupedMessages.map((msg: ChatMessageType & { versions?: ChatMessageType[] }) => (
                  <div
                    key={msg.id}
                    data-message-id={msg.id}
                    data-message-user={msg.role === "user" ? "true" : undefined}
                    data-highlighted={highlight === msg.id}
                    className="rounded-xl transition-colors data-[highlighted=true]:bg-accent/15"
                  >
                    <ChatMessage
                      message={msg}
                      onRetry={
                        !isSending &&
                        (msg.is_error ||
                          (!hasNewerMessages &&
                            !sendError &&
                            msg.role === "user" &&
                            messages.at(-1)?.id === msg.id))
                          ? () => retryQuestion(msg)
                          : undefined
                      }
                      onRegenerate={() => {
                        const userMsg =
                          msg.role === "user"
                            ? msg
                            : groupedMessages.find(
                                (m: ChatMessageType) => m.id === msg.parent_user_message_id
                              );
                        if (userMsg) handleRegenerate(userMsg);
                      }}
                      onThumbUp={() => handleThumbUp(msg)}
                      onThumbDown={() => handleThumbDown(msg)}
                      onViewChart={() => handleViewChart(msg)}
                      onDownload={() => handleExport(msg)}
                      onViewSQL={() => handleViewSQL(msg)}
                      onStar={() => handleOpenSaveModal(msg)}
                      onCopy={() => handleCopyMessage(msg)}
                      onEdit={(_id, content, files) => handleEditMessage(msg, content, files)}
                      onDelete={() => handleDeleteMessage(msg)}
                      onVersionChange={(delta: number) =>
                        msg.parent_user_message_id &&
                        handleVersionChange(msg.parent_user_message_id, delta)
                      }
                    />
                  </div>
                ))}
                {sqlRetryStatus && (
                  <div
                    className="mb-4 flex items-center justify-between gap-3 p-4 rounded-xl backdrop-blur-md animate-pulse"
                    style={{
                      backgroundColor: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.2)",
                      boxShadow: "0 8px 32px 0 rgba(0, 0, 0, 0.2)",
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                      <span className="text-body-em text-red-400">
                        Retrying SQL... (Attempt {sqlRetryStatus.attempt} of {sqlRetryStatus.max})
                      </span>
                    </div>
                    {sqlRetryStatus.error && (
                      <span className="text-body text-red-500 text-sm truncate max-w-md">
                        Error: {sqlRetryStatus.error}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            {loadedQuestions.length >= 8 && (
              <nav
                aria-label="Loaded chat questions"
                className="desktop-glass absolute right-2 top-12 hidden max-h-[65%] overflow-auto rounded-full px-1 py-2 md:block"
              >
                {loadedQuestions.map((question) => (
                  <button
                    type="button"
                    key={question.id}
                    onClick={() => jumpTo(question.id)}
                    aria-current={activeDot === question.id}
                    title={question.content}
                    aria-label={question.content.slice(0, 140)}
                    className="grid size-5 place-items-center rounded-full hover:bg-bg-hover"
                  >
                    <span
                      className={
                        activeDot === question.id
                          ? "size-2.5 rounded-full bg-accent"
                          : "size-1.5 rounded-full bg-text-secondary"
                      }
                    />
                  </button>
                ))}
              </nav>
            )}
            {(showLatest || hasNewerMessages) && (
              <button
                type="button"
                className="desktop-glass absolute right-5 bottom-3 rounded-full px-4 py-2 text-ui-label"
                onClick={jumpToLatest}
              >
                Jump to latest
              </button>
            )}
          </div>
        )}

        <div className="mx-auto w-full max-w-3xl px-6 pb-4">
          <ChatSourcesPicker
            files={sourceFiles ?? []}
            selected={selectedSheets}
            disabled={isSending || isLoadingMessages || sourceFiles === null}
            onApply={onUpdateSources}
          />
          {sendError && (
            <div
              role="alert"
              className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-body"
            >
              <span>{sendError}</span>
              {onRetrySend && (
                <button
                  type="button"
                  className="desktop-list-action shrink-0"
                  disabled={isSending}
                  onClick={() => void onRetrySend()}
                >
                  Retry
                </button>
              )}
            </div>
          )}
          <ChatContextIndicator
            sessionId={activeSessionId}
            question={inputValue}
            sheetIds={selectedSheets}
            lastUsage={messages.findLast((message) => message.context_usage)?.context_usage}
            enabled={!isSending && sourceFiles !== null}
          />
          <ChatInput
            value={inputValue}
            onChange={setInputValue}
            onSend={handleSend}
            isLoading={isSending || isLoadingMessages || hasNewerMessages || sourceFiles === null}
            onStop={isSending ? stopGeneration : undefined}
            followups={followups}
            onFollowupClick={onFollowupClick}
          />
        </div>
      </div>

      {/* SQL Modal */}
      {sqlModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
          style={{ backgroundColor: "rgba(0,0,0,0.6)" }}
        >
          <button
            type="button"
            aria-label="Dismiss SQL preview"
            className="absolute inset-0"
            onClick={() => setSqlModal(null)}
          />
          <div
            className="desktop-overlay relative w-full max-w-2xl rounded-xl overflow-hidden"
            style={{
              border: "1px solid var(--color-border-default)",
              boxShadow: "0 25px 60px rgba(0,0,0,0.5)",
            }}
          >
            <div
              className="flex items-center justify-between px-5 py-4"
              style={{ borderBottom: "1px solid var(--color-border-default)" }}
            >
              <h3 className="text-panel-heading" style={{ color: "var(--color-text-primary)" }}>
                Generated SQL
              </h3>
              <button
                type="button"
                onClick={() => setSqlModal(null)}
                className="rounded-md p-1 transition-colors"
                style={{ color: "var(--color-text-tertiary)" }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.backgroundColor =
                    "var(--color-bg-hover)";
                  (e.currentTarget as HTMLButtonElement).style.color = "var(--color-text-primary)";
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent";
                  (e.currentTarget as HTMLButtonElement).style.color = "var(--color-text-tertiary)";
                }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 overflow-x-auto">
              <pre
                className="whitespace-pre-wrap break-all rounded-lg p-4"
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "13px",
                  backgroundColor: "var(--color-bg-base)",
                  color: "var(--color-accent)",
                  border: "1px solid var(--color-border-subtle)",
                  maxHeight: "400px",
                  overflowY: "auto",
                }}
              >
                {sqlModal.sql}
              </pre>
            </div>
            <div
              className="flex justify-end px-5 py-4 gap-2"
              style={{ borderTop: "1px solid var(--color-border-default)" }}
            >
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(sqlModal.sql);
                  addToast({
                    type: "success",
                    title: "Copied",
                    description: "SQL copied to clipboard",
                  });
                }}
                className="rounded-lg px-4 py-2 text-body-em transition-all duration-[120ms]"
                style={{ backgroundColor: "var(--color-accent)", color: "#fff" }}
              >
                Copy SQL
              </button>
              <button
                type="button"
                onClick={() => setSqlModal(null)}
                className="rounded-lg px-4 py-2 text-body-em transition-all duration-[120ms]"
                style={{
                  backgroundColor: "var(--color-bg-hover)",
                  border: "1px solid var(--color-border-default)",
                  color: "var(--color-text-secondary)",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save Query Modal */}
      {saveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
          style={{ backgroundColor: "rgba(0,0,0,0.6)" }}
        >
          <button
            type="button"
            aria-label="Dismiss save query"
            className="absolute inset-0"
            onClick={() => setSaveModal(null)}
          />
          <div
            className="desktop-overlay relative w-full max-w-md rounded-xl overflow-hidden"
            style={{
              border: "1px solid var(--color-border-default)",
              boxShadow: "0 25px 60px rgba(0,0,0,0.5)",
            }}
          >
            <div
              className="flex items-center justify-between px-5 py-4"
              style={{ borderBottom: "1px solid var(--color-border-default)" }}
            >
              <h3 className="text-panel-heading" style={{ color: "var(--color-text-primary)" }}>
                Save Query
              </h3>
              <button
                type="button"
                onClick={() => setSaveModal(null)}
                className="rounded-md p-1 transition-colors"
                style={{ color: "var(--color-text-tertiary)" }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.backgroundColor =
                    "var(--color-bg-hover)";
                  (e.currentTarget as HTMLButtonElement).style.color = "var(--color-text-primary)";
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent";
                  (e.currentTarget as HTMLButtonElement).style.color = "var(--color-text-tertiary)";
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 flex flex-col gap-4">
              <div>
                <label
                  htmlFor={`${fieldId}-query-name`}
                  className="text-ui-label mb-2 block"
                  style={{ color: "var(--color-text-secondary)" }}
                >
                  QUERY NAME
                </label>
                <div className="flex gap-2">
                  <input
                    id={`${fieldId}-query-name`}
                    type="text"
                    value={saveLabel}
                    onChange={(e) => setSaveLabel(e.target.value)}
                    placeholder="e.g. Top customers by revenue"
                    ref={focusOnMount}
                    className="flex-1 rounded-lg px-3 py-2 text-body outline-none"
                    style={{
                      backgroundColor: "var(--color-bg-hover)",
                      border: "1px solid var(--color-border-default)",
                      color: "var(--color-text-primary)",
                    }}
                    onFocus={(e) => {
                      (e.target as HTMLInputElement).style.borderColor = "var(--color-accent)";
                    }}
                    onBlur={(e) => {
                      (e.target as HTMLInputElement).style.borderColor =
                        "var(--color-border-default)";
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleConfirmSave();
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleAIGenerateLabel}
                    disabled={isGeneratingLabel}
                    title="Auto-generate label using AI"
                    className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-body-em transition-all duration-[120ms] active:scale-[0.97]"
                    style={{
                      backgroundColor: "var(--color-accent-subtle)",
                      border: "1px solid var(--color-accent)",
                      color: "var(--color-accent)",
                      opacity: isGeneratingLabel ? 0.7 : 1,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <Sparkles size={14} className={isGeneratingLabel ? "animate-spin" : ""} />
                    {isGeneratingLabel ? "..." : "AI Name"}
                  </button>
                </div>
              </div>

              {saveModal.msg.sql_generated && (
                <section aria-labelledby={`${fieldId}-sql-preview`}>
                  <span
                    id={`${fieldId}-sql-preview`}
                    className="text-ui-label mb-1.5 block"
                    style={{ color: "var(--color-text-tertiary)" }}
                  >
                    SQL PREVIEW
                  </span>
                  <pre
                    className="rounded-lg p-3 overflow-x-auto"
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "12px",
                      backgroundColor: "var(--color-bg-base)",
                      color: "var(--color-accent)",
                      border: "1px solid var(--color-border-subtle)",
                      maxHeight: "120px",
                      overflowY: "auto",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {saveModal.msg.sql_generated}
                  </pre>
                </section>
              )}
            </div>

            <div
              className="flex justify-end px-5 py-4 gap-2"
              style={{ borderTop: "1px solid var(--color-border-default)" }}
            >
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={!saveLabel.trim() || isSavingQuery}
                className="rounded-lg px-4 py-2 text-body-em transition-all duration-[120ms] active:scale-[0.97]"
                style={{
                  backgroundColor:
                    saveLabel.trim() && !isSavingQuery
                      ? "var(--color-accent)"
                      : "var(--color-bg-hover)",
                  color: saveLabel.trim() && !isSavingQuery ? "#fff" : "var(--color-text-tertiary)",
                  cursor: saveLabel.trim() && !isSavingQuery ? "pointer" : "not-allowed",
                }}
              >
                {isSavingQuery ? "Saving..." : "Save Query"}
              </button>
              <button
                type="button"
                onClick={() => setSaveModal(null)}
                className="rounded-lg px-4 py-2 text-body-em transition-all duration-[120ms]"
                style={{
                  backgroundColor: "var(--color-bg-hover)",
                  border: "1px solid var(--color-border-default)",
                  color: "var(--color-text-secondary)",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {activeResult && (
        <QueryResultPanel
          open={!!activeResult}
          onClose={() => setActiveResult(null)}
          title="Chat result"
          result={activeResult.result}
          onExport={() => handleExport(activeResult.message)}
          exporting={isExporting}
          exportLabel="Export to Excel"
        />
      )}

      <FeedbackModal
        isOpen={!!feedbackModal}
        onClose={() => setFeedbackModal(null)}
        onSubmit={(type, reason) => handleFeedbackSubmit(type, reason)}
        type={feedbackModal?.type || "like"}
      />

      <RegenerateModal
        isOpen={!!regenerateModal}
        onClose={() => setRegenerateModal(null)}
        onSubmit={handleRegenerateModalSubmit}
      />
    </div>
  );
}
