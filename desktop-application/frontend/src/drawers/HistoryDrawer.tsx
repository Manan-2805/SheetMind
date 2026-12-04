import { ChevronDown, ChevronRight, Edit2, Search, Star, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  type ChatSearchResults,
  deleteSession,
  getSessions,
  searchChatHistory,
  updateSession,
} from "@/api/chatApi";
import { SkeletonText } from "@/components/skeletons/SkeletonText";
import { Drawer } from "@/components/ui/Drawer";
import { useAppDialog } from "@/hooks/useAppDialog";
import { useToast } from "@/hooks/useToast";
import type { ChatSession } from "@/types/ChatMessage";
import { formatAbsoluteDateTime, isToday, isWithinLastWeek, isYesterday } from "@/utils/formatDate";

interface HistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  activeSessionId: string | null;
  onSelectSession: (id: string, focus?: string) => void;
  onSessionChanged: () => void;
}

function historyGroup(session: ChatSession): string {
  if (session.is_favorite) return "Favorites";
  if (isToday(session.updated_at)) return "Today";
  if (isYesterday(session.updated_at)) return "Yesterday";
  return isWithinLastWeek(session.updated_at) ? "Last 7 days" : "Older";
}

const groups = ["Favorites", "Today", "Yesterday", "Last 7 days", "Older"];

export function HistoryDrawer({
  open,
  onClose,
  activeSessionId,
  onSelectSession,
  onSessionChanged,
}: HistoryDrawerProps) {
  const navigate = useNavigate();
  const { confirmAction, promptText } = useAppDialog();
  const { addToast } = useToast();
  const [sessions, setSessions] = useState<ChatSession[] | null>(null);
  const [search, setSearch] = useState("");
  const [favoritesOpen, setFavoritesOpen] = useState(true);

  useEffect(() => {
    if (!open) return;
    let current = true;
    void getSessions()
      .then((data) => {
        if (current) setSessions(data);
      })
      .catch((error: { message?: string }) => {
        if (current) {
          setSessions([]);
          addToast({
            type: "error",
            title: "Could not load chat history",
            description: error.message,
          });
        }
      });
    return () => {
      current = false;
    };
  }, [open, addToast]);

  const changeSession = async (
    session: ChatSession,
    changes: { is_favorite?: boolean; title?: string }
  ) => {
    try {
      const updated = await updateSession(session.id, changes);
      setSessions(
        (current) => current?.map((item) => (item.id === updated.id ? updated : item)) ?? null
      );
      onSessionChanged();
    } catch (error) {
      addToast({
        type: "error",
        title: "Could not update conversation",
        description: (error as { message?: string }).message,
      });
    }
  };

  const removeSession = async (session: ChatSession) => {
    const confirmed = await confirmAction({
      title: "Delete conversation",
      description: `“${session.title}” and all its messages and charts will be deleted.`,
      confirmLabel: "Delete conversation",
    });
    if (!confirmed) return;
    try {
      await deleteSession(session.id);
      setSessions((current) => current?.filter((item) => item.id !== session.id) ?? null);
      onSessionChanged();
      if (session.id === activeSessionId) navigate("/", { replace: true });
    } catch (error) {
      addToast({
        type: "error",
        title: "Could not delete conversation",
        description: (error as { message?: string }).message,
      });
    }
  };

  const renameSession = async (session: ChatSession) => {
    const title = await promptText({
      title: "Rename conversation",
      description: "Choose how this conversation appears in chat history.",
      label: "Conversation name",
      initialValue: session.title,
      confirmLabel: "Save name",
    });
    if (title && title !== session.title) await changeSession(session, { title });
  };

  const visible = sessions;
  const query = search.trim();
  const [matches, setMatches] = useState<{
    query: string;
    data?: ChatSearchResults;
    error?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchChatHistory(query, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setMatches({ query, data });
        })
        .catch(() => {
          if (!controller.signal.aborted) setMatches({ query, error: true });
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const current = matches?.query === query ? matches : null;
  const openMatch = (sessionId: string, messageId?: string) => {
    onSelectSession(sessionId, messageId);
    onClose();
  };

  return (
    <Drawer open={open} onClose={onClose} title="Chat history">
      <div className="border-b border-border-subtle px-4 py-3">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-panel-heading text-primary">Chat history</h2>
          <button
            type="button"
            aria-label="Close history"
            className="desktop-list-action"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <div className="relative">
          <Search
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-secondary"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search titles and questions"
            maxLength={120}
            aria-label="Search chat history"
            className="desktop-field w-full pl-8"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 scrollbar-thin">
        {query ? (
          !current ? (
            <output className="desktop-list-meta">Searching…</output>
          ) : current.error ? (
            <p role="alert" className="desktop-list-meta">
              Chat history search is unavailable.
            </p>
          ) : (
            <div className="grid gap-4">
              <section aria-label="Conversations">
                <h3 className="desktop-list-meta mb-1">Conversations</h3>
                {current.data?.conversations.length ? (
                  current.data.conversations.map((session) => (
                    <button
                      type="button"
                      className="desktop-list-row mb-1 w-full text-left"
                      key={session.id}
                      onClick={() => openMatch(session.id)}
                    >
                      {session.title}
                    </button>
                  ))
                ) : (
                  <p className="desktop-list-meta">No matching titles.</p>
                )}
              </section>
              <section aria-label="Questions">
                <h3 className="desktop-list-meta mb-1">Questions</h3>
                {current.data?.questions.length ? (
                  current.data.questions.map((question) => (
                    <button
                      type="button"
                      className="desktop-list-row mb-1 w-full text-left"
                      key={question.message_id}
                      onClick={() => openMatch(question.session_id, question.message_id)}
                    >
                      <span className="min-w-0 break-words">
                        {question.excerpt}{" "}
                        <span className="text-text-secondary">({question.title})</span>
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="desktop-list-meta">No matching questions.</p>
                )}
              </section>
            </div>
          )
        ) : !visible ? (
          <SkeletonText height="40px" className="rounded-lg" />
        ) : visible.length === 0 ? (
          <p className="desktop-list-meta">
            {search.trim() ? "No conversations match your search." : "No conversations yet."}
          </p>
        ) : (
          groups.map((group) => {
            const entries = visible.filter((session) => historyGroup(session) === group);
            if (!entries.length) return null;
            const favorites = group === "Favorites";
            return (
              <section key={group} aria-label={group} className="mb-3">
                {favorites ? (
                  <button
                    type="button"
                    className="desktop-list-action mb-1 flex items-center gap-1.5"
                    aria-expanded={favoritesOpen}
                    onClick={() => setFavoritesOpen((open) => !open)}
                  >
                    {favoritesOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    Favorites ({entries.length})
                  </button>
                ) : (
                  <h3 className="desktop-list-meta mb-1 px-2">{group}</h3>
                )}
                {(!favorites || favoritesOpen) && (
                  <ul className="grid gap-1.5">
                    {entries.map((session) => (
                      <li
                        key={session.id}
                        className="desktop-list-row"
                        data-selected={activeSessionId === session.id}
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          aria-current={activeSessionId === session.id}
                          onClick={() => {
                            onSelectSession(session.id);
                            onClose();
                          }}
                        >
                          <span className="desktop-list-title block" title={session.title}>
                            {session.title}
                          </span>
                          <time
                            className="desktop-list-meta block whitespace-nowrap"
                            dateTime={session.updated_at}
                          >
                            {formatAbsoluteDateTime(session.updated_at)}
                          </time>
                        </button>
                        <div className="desktop-list-actions gap-0">
                          <button
                            type="button"
                            className="desktop-list-action px-1"
                            aria-label={session.is_favorite ? "Unstar session" : "Star session"}
                            onClick={() =>
                              void changeSession(session, { is_favorite: !session.is_favorite })
                            }
                          >
                            <Star size={13} fill={session.is_favorite ? "currentColor" : "none"} />
                          </button>
                          <button
                            type="button"
                            className="desktop-list-action px-1"
                            aria-label="Rename session"
                            onClick={() => void renameSession(session)}
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            type="button"
                            className="desktop-list-action px-1"
                            aria-label="Delete session"
                            onClick={() => void removeSession(session)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })
        )}
      </div>
    </Drawer>
  );
}
