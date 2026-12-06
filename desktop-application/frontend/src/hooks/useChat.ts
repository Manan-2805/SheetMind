import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  type ChatQuestionPreview,
  createSession,
  deleteMessageBranch,
  editMessage,
  getChatMessagePage,
  getChatSources,
  getSessions,
  regenerateMessage,
  saveChatSources,
  sendMessage,
} from "@/api/chatApi";
import { useToast } from "@/hooks/useToast";
import { websocketService } from "@/services/websocketService";
import type { ChatContextUsage, ChatMessage, ChatSession } from "@/types/ChatMessage";

const TYPING_ID = "__typing__";

export function useChat() {
  const { addToast } = useToast();
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sourceSheetIds, setSourceSheetIds] = useState<string[] | null>(null);
  const [questions, setQuestions] = useState<ChatQuestionPreview[]>([]);
  const [lastContext, setLastContext] = useState<ChatContextUsage | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);
  const [previousCursor, setPreviousCursor] = useState<string | null>(null);
  const [hasNewerMessages, setHasNewerMessages] = useState(false);
  const [focusedMessageId, setFocusedMessageId] = useState<string | null>(null);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const historyRequest = useRef<AbortController | null>(null);
  const olderRequest = useRef<AbortController | null>(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sendFailure, setSendFailure] = useState<{
    sessionId: string | null;
    message: string;
    retry: () => Promise<void>;
  } | null>(null);
  const [followups, setFollowups] = useState<string[]>([]);
  const [sqlRetryStatus, setSqlRetryStatus] = useState<{
    attempt: number;
    max: number;
    error?: string;
  } | null>(null);

  const pendingRequest = useRef<AbortController | null>(null);
  const stopGeneration = useCallback(() => pendingRequest.current?.abort(), []);
  useEffect(
    () => () => {
      pendingRequest.current?.abort();
      historyRequest.current?.abort();
      olderRequest.current?.abort();
    },
    []
  );

  const activeSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    const removeListener = websocketService.addListener((payload) => {
      if (payload.session_id && payload.session_id !== activeSessionIdRef.current) {
        return;
      }
      if (payload.type === "sql_retry") {
        setSqlRetryStatus({
          attempt: payload.attempt,
          max: payload.max,
          error: payload.error,
        });
        setMessages((prev) =>
          prev.map((msg) => (msg.id === TYPING_ID ? { ...msg, typing_status: "fixing_sql" } : msg))
        );
      } else if (payload.type === "chat_status") {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === TYPING_ID ? { ...msg, typing_status: payload.status } : msg
          )
        );
      }
    });

    return () => {
      removeListener();
    };
  }, []);

  const loadSessions = useCallback(async () => {
    setIsLoadingSessions(true);
    try {
      const data = await getSessions();
      setSessions(data);
    } catch (err: unknown) {
      const e = err as { message?: string };
      addToast({
        type: "error",
        title: "Error",
        description: e?.message ?? "Failed to load sessions",
      });
    } finally {
      setIsLoadingSessions(false);
    }
  }, [addToast]);

  const selectSession = useCallback(
    async (sessionId: string, focus?: string) => {
      historyRequest.current?.abort();
      olderRequest.current?.abort();
      olderRequest.current = null;
      setIsLoadingOlder(false);
      const request = new AbortController();
      historyRequest.current = request;
      setPreviousCursor(null);
      setHasNewerMessages(false);
      setFocusedMessageId(focus ?? null);
      if (activeSessionIdRef.current !== sessionId) {
        setQuestions([]);
        setLastContext(null);
      }
      activeSessionIdRef.current = sessionId;
      setActiveSessionId(sessionId);
      setSourceSheetIds(null);
      setMessages([]);
      setIsLoadingMessages(true);
      try {
        const [data, sources] = await Promise.all([
          getChatMessagePage(sessionId, { focus, signal: request.signal }),
          getChatSources(sessionId),
        ]);
        if (request.signal.aborted || activeSessionIdRef.current !== sessionId) return;
        setMessages(data.messages);
        setQuestions(data.questions);
        setLastContext(data.last_context);
        setPreviousCursor(data.previous_cursor);
        setHasNewerMessages(data.has_newer);
        setSourceSheetIds(sources);
        const lastMsg = data.messages.at(-1);
        if (lastMsg?.role === "assistant" && lastMsg.followups) {
          setFollowups(lastMsg.followups);
        } else {
          setFollowups([]);
        }
      } catch (err: unknown) {
        if (request.signal.aborted) return;
        const e = err as { message?: string };
        addToast({
          type: "error",
          title: "Error",
          description: e?.message ?? "Failed to load messages",
        });
      } finally {
        if (!request.signal.aborted && activeSessionIdRef.current === sessionId)
          setIsLoadingMessages(false);
      }
    },
    [addToast]
  );

  const loadOlderMessages = useCallback(async () => {
    if (!activeSessionId || !previousCursor || olderRequest.current || isLoadingMessages)
      return false;
    const request = new AbortController();
    olderRequest.current = request;
    setIsLoadingOlder(true);
    try {
      const page = await getChatMessagePage(activeSessionId, {
        before: previousCursor,
        signal: request.signal,
      });
      if (request.signal.aborted || activeSessionIdRef.current !== activeSessionId) return false;
      setMessages((current) => {
        const existing = new Set(current.map((message) => message.id));
        return [...page.messages.filter((message) => !existing.has(message.id)), ...current];
      });
      setPreviousCursor(page.previous_cursor);
      return true;
    } catch {
      if (!request.signal.aborted)
        addToast({ type: "error", title: "Could not load older messages" });
      return false;
    } finally {
      if (olderRequest.current === request) {
        olderRequest.current = null;
        setIsLoadingOlder(false);
      }
    }
  }, [activeSessionId, previousCursor, isLoadingMessages, addToast]);

  const startNewChat = useCallback(() => {
    historyRequest.current?.abort();
    olderRequest.current?.abort();
    olderRequest.current = null;
    setIsLoadingOlder(false);
    setPreviousCursor(null);
    setHasNewerMessages(false);
    setFocusedMessageId(null);
    activeSessionIdRef.current = null;
    setActiveSessionId(null);
    setSourceSheetIds(null);
    setIsLoadingMessages(false);
    setSendFailure(null);
    setMessages([]);
    setQuestions([]);
    setLastContext(null);
    setFollowups([]);
  }, []);

  const updateChatSources = useCallback(
    async (ids: string[]) => {
      try {
        const saved = activeSessionId ? await saveChatSources(activeSessionId, ids) : ids;
        if (activeSessionIdRef.current === activeSessionId) setSourceSheetIds(saved);
      } catch (error) {
        const message = (error as { message?: string })?.message;
        addToast({ type: "error", title: "Could not save chat sources", description: message });
        throw error;
      }
    },
    [activeSessionId, addToast]
  );

  const sendChatMessage = useCallback(
    async (
      content: string,
      sheetIds: string[],
      attempt?: { sessionId: string | null; messageId: string }
    ): Promise<void> => {
      if (pendingRequest.current) return;
      const controller = new AbortController();
      pendingRequest.current = controller;
      setIsSending(true);
      setSendFailure(null);
      const messageId = attempt?.messageId ?? `msg-${crypto.randomUUID().replaceAll("-", "")}-u`;
      let sessionId = attempt?.sessionId ?? activeSessionId;
      let isNewSession = false;
      const retry = () => sendChatMessage(content, sheetIds, { sessionId, messageId });

      if (!sessionId) {
        try {
          const session = await createSession(controller.signal, sheetIds);
          setSessions((prev) => [
            {
              ...session,
              title: content.trim().replace(/\s+/g, " ").slice(0, 100) || session.title,
            },
            ...prev,
          ]);
          sessionId = session.id;
          activeSessionIdRef.current = sessionId;
          setActiveSessionId(sessionId);
          setSourceSheetIds(sheetIds);
          isNewSession = true;
        } catch (err: unknown) {
          const e = err as { message?: string };
          if (!controller.signal.aborted) {
            setSendFailure({
              sessionId: null,
              message: e?.message ?? "Could not start a conversation.",
              retry,
            });
          }
          pendingRequest.current = null;
          setIsSending(false);
          return;
        }
      }

      const userMessage: ChatMessage = {
        id: messageId,
        session_id: sessionId,
        role: "user",
        content,
        created_at: new Date().toISOString(),
        source_sheet_ids: sheetIds,
      };

      const typingMessage: ChatMessage = {
        id: TYPING_ID,
        session_id: sessionId,
        role: "assistant",
        content: "",
        created_at: new Date().toISOString(),
        is_typing: true,
        parent_user_message_id: userMessage.id,
      };

      setMessages((prev) =>
        prev.some((message) => message.id === messageId)
          ? [...prev, typingMessage]
          : [...prev, userMessage, typingMessage]
      );
      setQuestions((previous) =>
        previous.some(({ id }) => id === messageId)
          ? previous
          : [
              ...previous,
              { id: messageId, content: content.slice(0, 160), created_at: userMessage.created_at },
            ]
      );
      setSqlRetryStatus(null);
      if (isNewSession) {
        navigate(`/${sessionId}`, { replace: true });
      }

      try {
        const response = await sendMessage(
          sessionId,
          content,
          sheetIds,
          controller.signal,
          messageId
        );
        setSqlRetryStatus(null);
        setMessages((prev) => {
          const updated = prev
            .filter((m) => m.id !== TYPING_ID && m.id !== response.id)
            .map((m) => {
              if (m.id === userMessage.id && response.parent_user_message_id) {
                return { ...m, id: response.parent_user_message_id };
              }
              return m;
            });
          return updated.concat(response);
        });
        if (!response.is_error && response.context_usage) setLastContext(response.context_usage);
        if (response.followups) {
          setFollowups(response.followups);
        }
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  updated_at: new Date().toISOString(),
                  title: response.session_title ?? s.title,
                }
              : s
          )
        );
      } catch (err: unknown) {
        setSqlRetryStatus(null);
        setMessages((prev) => prev.filter((m) => m.id !== TYPING_ID));
        const e = err as { message?: string };
        if (!controller.signal.aborted) {
          setSendFailure({
            sessionId,
            message: e?.message ?? "Could not send the message.",
            retry,
          });
        }
        // The server saves the user's question before generating its answer.
        const data = await getChatMessagePage(sessionId).catch(() => null);
        if (data && activeSessionIdRef.current === sessionId) {
          setMessages(data.messages);
          setQuestions(data.questions);
          setLastContext(data.last_context);
          setPreviousCursor(data.previous_cursor);
          setHasNewerMessages(false);
        }
      } finally {
        pendingRequest.current = null;
        setIsSending(false);
      }
    },
    [activeSessionId, navigate]
  );

  const applyResponseTitle = useCallback(({ session_id, session_title }: ChatMessage) => {
    if (!session_title) return;
    setSessions((previous) =>
      previous.map((item) => (item.id === session_id ? { ...item, title: session_title } : item))
    );
  }, []);

  const deleteMessageBranchHandler = useCallback(
    async (messageId: string) => {
      if (!activeSessionId) return;
      try {
        await deleteMessageBranch(activeSessionId, messageId);
        const msgToDelete = messages.find((m) => m.id === messageId);
        if (msgToDelete) {
          const data = await getChatMessagePage(activeSessionId);
          if (activeSessionIdRef.current !== activeSessionId) return;
          setMessages(data.messages);
          setQuestions(data.questions);
          setLastContext(data.last_context);
          setPreviousCursor(data.previous_cursor);
          setHasNewerMessages(false);
        }
        addToast({ type: "success", title: "Deleted", description: "Message branch removed" });
      } catch (err: unknown) {
        const e = err as { message?: string };
        addToast({ type: "error", title: "Error", description: e.message ?? "Failed to delete" });
      }
    },
    [activeSessionId, messages, addToast]
  );

  const editMessageHandler = useCallback(
    async (messageId: string, content: string, sheetIds: string[]): Promise<void> => {
      if (!activeSessionId || pendingRequest.current) return;
      const targetMsg = messages.find((m) => m.id === messageId);
      if (!targetMsg) return;
      const controller = new AbortController();
      pendingRequest.current = controller;
      setSendFailure(null);

      const typingMessage: ChatMessage = {
        id: TYPING_ID,
        session_id: activeSessionId,
        role: "assistant",
        content: "",
        created_at: new Date().toISOString(),
        is_typing: true,
        parent_user_message_id: messageId,
      };

      setQuestions((previous) => {
        const index = previous.findIndex(({ id }) => id === messageId);
        return index < 0
          ? previous
          : [
              ...previous.slice(0, index),
              { id: messageId, content: content.slice(0, 160), created_at: targetMsg.created_at },
            ];
      });
      // Optimistically update: delete everything after targetMsg time and add typing
      setMessages((prev) => [
        ...prev.filter((m) => m.created_at < targetMsg.created_at),
        {
          ...targetMsg,
          content,
          source_sheet_ids: sheetIds,
        },
        typingMessage,
      ]);
      setFollowups([]);
      setSqlRetryStatus(null);
      setIsSending(true);

      try {
        const response = await editMessage(
          activeSessionId,
          messageId,
          content,
          sheetIds,
          controller.signal
        );
        setSqlRetryStatus(null);
        setMessages((prev) => {
          const updated = prev
            .filter((m) => m.id !== TYPING_ID)
            .map((m) => {
              if (m.id === messageId && response.parent_user_message_id) {
                return { ...m, id: response.parent_user_message_id };
              }
              return m;
            });
          return updated.concat(response);
        });
        if (!response.is_error && response.context_usage) setLastContext(response.context_usage);
        if (response.followups) {
          setFollowups(response.followups);
        }
        applyResponseTitle(response);
      } catch (err: unknown) {
        const e = err as { message?: string };
        setMessages((prev) => prev.filter((m) => m.id !== TYPING_ID));
        if (!controller.signal.aborted) {
          setSendFailure({
            sessionId: activeSessionId,
            message: e.message ?? "Failed to edit",
            retry: () => editMessageHandler(messageId, content, sheetIds),
          });
        }
        // Re-load to sync state
        const data = await getChatMessagePage(activeSessionId).catch(() => null);
        if (data && activeSessionIdRef.current === activeSessionId) {
          setMessages(data.messages);
          setQuestions(data.questions);
          setLastContext(data.last_context);
          setPreviousCursor(data.previous_cursor);
          setHasNewerMessages(false);
        }
      } finally {
        pendingRequest.current = null;
        setSqlRetryStatus(null);
        setIsSending(false);
      }
    },
    [activeSessionId, messages, applyResponseTitle]
  );

  const regenerateResponseHandler = useCallback(
    async (msg: ChatMessage, reason: string, instruction: string): Promise<void> => {
      if (!activeSessionId || pendingRequest.current) return;

      // Find the actual user message that this assistant message belongs to
      const parentId = msg.role === "user" ? msg.id : msg.parent_user_message_id;
      if (!parentId) return;
      const controller = new AbortController();
      pendingRequest.current = controller;
      setSendFailure(null);

      const typingMessage: ChatMessage = {
        id: TYPING_ID,
        session_id: activeSessionId,
        role: "assistant",
        content: "",
        created_at: new Date(Date.now() + 1000).toISOString(), // Ensure it's after the user message
        is_typing: true,
        parent_user_message_id: parentId,
      };

      setMessages((prev) => [...prev.filter((m) => m.id !== TYPING_ID), typingMessage]);
      setFollowups([]);
      setSqlRetryStatus(null);
      setIsSending(true);

      try {
        const response = await regenerateMessage(
          activeSessionId,
          parentId,
          reason,
          instruction,
          controller.signal
        );
        setSqlRetryStatus(null);
        setMessages((prev) => prev.filter((m) => m.id !== TYPING_ID).concat(response));
        if (!response.is_error && response.context_usage) setLastContext(response.context_usage);
        if (response.followups) {
          setFollowups(response.followups);
        }
        applyResponseTitle(response);
      } catch (err: unknown) {
        const e = err as { message?: string };
        setMessages((prev) => prev.filter((m) => m.id !== TYPING_ID));
        if (!controller.signal.aborted) {
          setSendFailure({
            sessionId: activeSessionId,
            message: e.message ?? "Failed to regenerate",
            retry: () => regenerateResponseHandler(msg, reason, instruction),
          });
        }
      } finally {
        pendingRequest.current = null;
        setSqlRetryStatus(null);
        setIsSending(false);
      }
    },
    [activeSessionId, applyResponseTitle]
  );

  return {
    sessions,
    activeSessionId,
    messages,
    questions,
    lastContext,
    isLoadingSessions,
    isLoadingMessages,
    hasOlderMessages: Boolean(previousCursor),
    hasNewerMessages,
    isLoadingOlder,
    focusedMessageId,
    loadOlderMessages,
    isSending,
    stopGeneration,
    sourceSheetIds,
    updateChatSources,
    loadSessions,
    selectSession,
    startNewChat,
    sendChatMessage,
    deleteMessageBranch: deleteMessageBranchHandler,
    editMessage: editMessageHandler,
    regenerateResponse: regenerateResponseHandler,
    setActiveSessionId,
    setMessages,
    followups,
    setFollowups,
    sqlRetryStatus,
    sendError: sendFailure?.sessionId === activeSessionId ? sendFailure.message : null,
    retrySend: sendFailure?.sessionId === activeSessionId ? sendFailure.retry : undefined,
  };
}
