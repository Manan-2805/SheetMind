import {
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Menu,
  Play,
  Search,
  Star,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import {
  deleteSavedQuery,
  exportSavedQuery,
  renameSavedQuery,
  runSavedQuery,
  searchSavedQueries,
  toggleFavorite,
} from "@/api/savedQueriesApi";
import { PinDashboardDialog } from "@/components/dashboard/PinDashboardDialog";
import { ExcelPreviewGrid } from "@/components/ExcelPreviewGrid";
import { QueryResultPanel } from "@/components/QueryResultPanel";
import { SkeletonQueryCard } from "@/components/skeletons/SkeletonQueryCard";
import { useAppDialog } from "@/hooks/useAppDialog";
import { useToast } from "@/hooks/useToast";
import type { ResultTable } from "@/types/ChatMessage";
import type { SavedQuery } from "@/types/SavedQuery";
import { formatAbsoluteDateTime } from "@/utils/formatDate";

interface RunResult {
  id: string;
  label: string;
  nl_query: string;
  sql_query: string;
  result: ResultTable;
}

export function SavedQueriesPage() {
  const [params] = useSearchParams();
  const { confirmAction } = useAppDialog();
  const { addToast } = useToast();
  const [queries, setQueries] = useState<SavedQuery[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchText, setSearchText] = useState(params.get("query") ?? "");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [pinQuery, setPinQuery] = useState<SavedQuery | null>(null);
  const [activeResult, setActiveResult] = useState<RunResult | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [chartModalOpen, setChartModalOpen] = useState(false);

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const filters = useMemo(() => {
    const from = dateFrom ? new Date(dateFrom) : null;
    const to = dateTo ? new Date(dateTo) : null;
    if (to) to.setHours(23, 59, 59, 999);
    return {
      query: searchText.trim() || undefined,
      from: from ? from.toISOString() : undefined,
      to: to ? to.toISOString() : undefined,
    };
  }, [searchText, dateFrom, dateTo]);

  const loadQueries = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await searchSavedQueries(filters.query, filters.from, filters.to);
      setQueries(favoriteOnly ? data.filter((q) => q.is_favorite) : data);
    } catch (err: unknown) {
      const e = err as { message?: string };
      addToast({ type: "error", title: "Error", description: e?.message });
    } finally {
      setIsLoading(false);
    }
  }, [addToast, filters, favoriteOnly]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void loadQueries();
    }, 250);
    return () => clearTimeout(handle);
  }, [loadQueries]);

  const startRename = (query: SavedQuery) => {
    setEditingId(query.id);
    setEditingLabel(query.label);
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingLabel("");
  };

  const confirmRename = async (query: SavedQuery) => {
    if (!editingLabel.trim()) return;
    try {
      const updated = await renameSavedQuery(query.id, editingLabel.trim());
      setQueries((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
      cancelRename();
      addToast({ type: "success", title: "Renamed", description: "Label updated" });
    } catch (err: unknown) {
      const e = err as { message?: string };
      addToast({ type: "error", title: "Error", description: e?.message });
    }
  };

  const handleToggleFavorite = async (query: SavedQuery) => {
    try {
      const updated = await toggleFavorite(query.id);
      setQueries((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
    } catch (err: unknown) {
      const e = err as { message?: string };
      addToast({ type: "error", title: "Error", description: e?.message });
    }
  };

  const handleDelete = async (query: SavedQuery) => {
    const confirmed = await confirmAction({
      title: "Delete saved query",
      description: "The saved query will be permanently removed.",
      confirmLabel: "Delete saved query",
    });
    if (!confirmed) return;
    try {
      await deleteSavedQuery(query.id);
      setQueries((prev) => prev.filter((q) => q.id !== query.id));
      addToast({ type: "success", title: "Deleted", description: "Saved query removed" });
    } catch (err: unknown) {
      const e = err as { message?: string };
      addToast({ type: "error", title: "Error", description: e?.message });
    }
  };

  const handleRun = async (query: SavedQuery, page: number = 1, size: number = pageSize) => {
    setRunningId(query.id);
    setCurrentPage(page);
    setPageSize(size);
    try {
      const res = await runSavedQuery(query.id, page, size);
      setActiveResult(res);
      setChartModalOpen(false);
      // Update run count and last_used_at in local state
      setQueries((prev) =>
        prev.map((q) =>
          q.id === query.id
            ? { ...q, use_count: q.use_count + 1, last_used_at: new Date().toISOString() }
            : q
        )
      );
    } catch (err: unknown) {
      const e = err as { message?: string };
      addToast({ type: "error", title: "Error", description: e?.message });
    } finally {
      setRunningId(null);
    }
  };

  const handleExport = async () => {
    if (!activeResult || isExporting) return;
    setIsExporting(true);
    try {
      await exportSavedQuery(activeResult.id);
      addToast({
        type: "success",
        title: "Exported",
        description: "Excel file saved to Exports",
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      addToast({ type: "error", title: "Error", description: e?.message });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex h-full flex-col lg:flex-row overflow-hidden">
      {/* Left Panel: Filters and List */}
      <div
        className={`h-[350px] lg:h-full shrink-0 min-w-0 flex flex-col overflow-x-hidden overflow-y-auto scrollbar-thin transition-all duration-300 ${
          isSidebarCollapsed
            ? "w-0 lg:w-0 overflow-hidden border-none"
            : "w-full lg:w-[min(42%,400px)] xl:w-[min(42%,450px)]"
        }`}
        style={{
          borderRight: isSidebarCollapsed ? "none" : "1px solid var(--color-border-default)",
          display: isSidebarCollapsed ? "none" : "flex",
        }}
      >
        <div className="p-6">
          <div className="material-surface mb-4 rounded-2xl p-4">
            <div className="flex flex-col gap-4">
              <div className="flex items-start justify-between">
                <div>
                  <h1 className="text-page-heading" style={{ color: "var(--color-text-primary)" }}>
                    Saved Queries
                  </h1>
                  <p
                    className="text-body mt-1 text-sm"
                    style={{ color: "var(--color-text-tertiary)" }}
                  >
                    Manage reusable SQL queries.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFavoriteOnly((prev) => !prev)}
                  className="rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-[120ms]"
                  style={{
                    backgroundColor: favoriteOnly
                      ? "var(--color-accent-subtle)"
                      : "var(--color-bg-hover)",
                    color: favoriteOnly ? "var(--color-accent)" : "var(--color-text-secondary)",
                    border: "1px solid var(--color-border-default)",
                  }}
                >
                  {favoriteOnly ? "Favorites" : "All"}
                </button>
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div
                  className="flex items-center gap-2 rounded-xl px-3 py-2"
                  style={{
                    backgroundColor: "var(--color-bg-hover)",
                    border: "1px solid var(--color-border-subtle)",
                  }}
                >
                  <Search size={14} style={{ color: "var(--color-text-tertiary)" }} />
                  <input
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search..."
                    className="w-full bg-transparent text-sm outline-none"
                    style={{ color: "var(--color-text-primary)" }}
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                    style={{
                      backgroundColor: "var(--color-bg-hover)",
                      border: "1px solid var(--color-border-subtle)",
                      color: "var(--color-text-primary)",
                    }}
                  />
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                    style={{
                      backgroundColor: "var(--color-bg-hover)",
                      border: "1px solid var(--color-border-subtle)",
                      color: "var(--color-text-primary)",
                    }}
                  />
                </div>
                {(searchText || dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchText("");
                      setDateFrom("");
                      setDateTo("");
                    }}
                    className="rounded-xl px-3 py-1.5 text-xs font-medium"
                    style={{
                      border: "1px solid var(--color-border-default)",
                      color: "var(--color-text-secondary)",
                      backgroundColor: "transparent",
                    }}
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="flex flex-col gap-4">
              {Array.from({ length: 3 }).map((_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: Loading placeholders are fixed and never reorder.
                <SkeletonQueryCard key={i} />
              ))}
            </div>
          ) : queries.length === 0 ? (
            <div
              className="rounded-xl p-6 text-center text-sm"
              style={{
                border: "1px dashed var(--color-border-default)",
                color: "var(--color-text-tertiary)",
              }}
            >
              No saved queries found.
            </div>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
              {queries.map((query) => {
                const isEditing = editingId === query.id;
                const isActive = activeResult?.id === query.id;
                return (
                  <div
                    key={query.id}
                    className="desktop-list-row w-full items-stretch"
                    data-selected={isActive}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <input
                            value={editingLabel}
                            onChange={(e) => setEditingLabel(e.target.value)}
                            className="min-w-0 flex-1 rounded-lg px-2 py-1 text-sm outline-none"
                            style={{
                              backgroundColor: "var(--color-bg-hover)",
                              border: "1px solid var(--color-border-subtle)",
                              color: "var(--color-text-primary)",
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => confirmRename(query)}
                            className="shrink-0 rounded p-1.5"
                            style={{ backgroundColor: "var(--color-accent)", color: "#fff" }}
                          >
                            <Check size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={cancelRename}
                            className="shrink-0 rounded p-1.5"
                            style={{
                              border: "1px solid var(--color-border-default)",
                              color: "var(--color-text-secondary)",
                            }}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleToggleFavorite(query)}
                                className="-ml-1 shrink-0 rounded-full p-1"
                                style={{
                                  color: query.is_favorite
                                    ? "var(--color-accent)"
                                    : "var(--color-text-tertiary)",
                                }}
                              >
                                <Star
                                  size={14}
                                  fill={query.is_favorite ? "currentColor" : "none"}
                                />
                              </button>
                              <p
                                className="desktop-list-title min-w-0"
                                style={{ color: "var(--color-text-primary)" }}
                              >
                                {query.label}
                              </p>
                            </div>
                            <p
                              className="desktop-list-meta mt-1 [overflow-wrap:anywhere]"
                              style={{
                                color: "var(--color-text-secondary)",
                                display: "-webkit-box",
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: "vertical",
                                overflow: "hidden",
                              }}
                            >
                              {query.nl_query}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-1.5">
                        <div
                          className="desktop-list-meta flex min-w-0 flex-wrap items-center gap-1.5"
                          style={{ color: "var(--color-text-tertiary)" }}
                        >
                          <span>{query.use_count} runs</span>
                          <span>•</span>
                          <span>{formatAbsoluteDateTime(query.last_used_at)}</span>
                        </div>
                        <div className="desktop-list-actions">
                          <button
                            type="button"
                            className="desktop-list-action"
                            onClick={() => setPinQuery(query)}
                          >
                            Pin to dashboard
                          </button>
                          {!isEditing && (
                            <button
                              type="button"
                              onClick={() => startRename(query)}
                              className="desktop-list-action"
                              style={{ color: "var(--color-text-secondary)" }}
                            >
                              Rename
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDelete(query)}
                            className="desktop-list-action"
                            style={{ color: "var(--color-text-tertiary)" }}
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRun(query, 1, pageSize)}
                            disabled={runningId === query.id}
                            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all"
                            style={{
                              backgroundColor: "var(--color-accent)",
                              color: "#fff",
                              opacity: runningId === query.id ? 0.7 : 1,
                            }}
                          >
                            <Play size={12} fill="currentColor" />
                            Run
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Panel: Result Table */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Header bar that is always present */}
        <div className="h-14 border-b border-border flex items-center px-6 shrink-0 gap-3 justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed((prev) => !prev)}
              className="p-1.5 rounded-lg hover:bg-bg-hover transition-colors"
              style={{
                border: "1px solid var(--color-border-default)",
                backgroundColor: "var(--color-bg-elevated)",
                color: "var(--color-text-secondary)",
              }}
              title={isSidebarCollapsed ? "Expand List" : "Collapse List"}
            >
              <Menu size={16} />
            </button>
            {activeResult && (
              <div className="min-w-0">
                <h2
                  className="text-sm font-semibold truncate"
                  style={{ color: "var(--color-text-primary)" }}
                >
                  {activeResult.label}
                </h2>
              </div>
            )}
          </div>
          {activeResult && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setChartModalOpen(true)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium transition-all"
                style={{
                  border: "1px solid var(--color-border-default)",
                  backgroundColor: "var(--color-bg-base)",
                  color: "var(--color-text-secondary)",
                }}
              >
                Build Chart
              </button>
              <button
                type="button"
                onClick={handleExport}
                disabled={isExporting}
                className="rounded-lg px-3 py-1.5 text-xs font-medium transition-all"
                style={{
                  backgroundColor: "var(--color-accent)",
                  color: "#fff",
                  opacity: isExporting ? 0.7 : 1,
                }}
              >
                {isExporting ? "Exporting..." : "Export Excel"}
              </button>
            </div>
          )}
        </div>

        {activeResult ? (
          <div className="flex-1 flex flex-col p-6 overflow-hidden">
            <div className="mb-2 text-xs" style={{ color: "var(--color-text-tertiary)" }}>
              Query:{" "}
              <code className="font-mono text-accent bg-bg-hover px-1.5 py-0.5 rounded">
                {activeResult.sql_query}
              </code>
            </div>
            <div
              className="flex-1 overflow-hidden rounded-xl"
              style={{ border: "1px solid var(--color-border-default)" }}
            >
              <ExcelPreviewGrid result={activeResult.result} />
            </div>

            {/* Pagination Footer */}
            <div
              className="mt-4 flex items-center justify-between py-2 text-sm select-none"
              style={{ color: "var(--color-text-secondary)" }}
            >
              <div className="flex items-center gap-2">
                <span>Show:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    const newSize = Number(e.target.value);
                    const activeQuery = queries.find((q) => q.id === activeResult.id);
                    if (activeQuery) handleRun(activeQuery, 1, newSize);
                  }}
                  className="bg-bg-elevated border border-border rounded px-2 py-1 outline-none text-xs"
                  style={{ color: "var(--color-text-primary)" }}
                >
                  <option value={10}>10 rows</option>
                  <option value={20}>20 rows</option>
                  <option value={50}>50 rows</option>
                  <option value={100}>100 rows</option>
                </select>
                <span className="text-xs text-tertiary">
                  Total: {activeResult.result.total_rows} rows
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const activeQuery = queries.find((q) => q.id === activeResult.id);
                    if (activeQuery) handleRun(activeQuery, 1, pageSize);
                  }}
                  disabled={currentPage === 1 || runningId !== null}
                  className="p-1 rounded hover:bg-bg-hover disabled:opacity-30 disabled:hover:bg-transparent"
                  title="First Page"
                >
                  <ChevronsLeft size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const activeQuery = queries.find((q) => q.id === activeResult.id);
                    if (activeQuery) handleRun(activeQuery, currentPage - 1, pageSize);
                  }}
                  disabled={currentPage === 1 || runningId !== null}
                  className="p-1 rounded hover:bg-bg-hover disabled:opacity-30 disabled:hover:bg-transparent"
                  title="Previous Page"
                >
                  <ChevronLeft size={16} />
                </button>

                <span className="mx-2 text-xs font-medium">
                  Page {currentPage} of {activeResult.result.total_pages}
                </span>

                <button
                  type="button"
                  onClick={() => {
                    const activeQuery = queries.find((q) => q.id === activeResult.id);
                    if (activeQuery) handleRun(activeQuery, currentPage + 1, pageSize);
                  }}
                  disabled={currentPage === activeResult.result.total_pages || runningId !== null}
                  className="p-1 rounded hover:bg-bg-hover disabled:opacity-30 disabled:hover:bg-transparent"
                  title="Next Page"
                >
                  <ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const activeQuery = queries.find((q) => q.id === activeResult.id);
                    if (activeQuery)
                      handleRun(activeQuery, activeResult.result.total_pages, pageSize);
                  }}
                  disabled={currentPage === activeResult.result.total_pages || runningId !== null}
                  className="p-1 rounded hover:bg-bg-hover disabled:opacity-30 disabled:hover:bg-transparent"
                  title="Last Page"
                >
                  <ChevronsRight size={16} />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <div
                className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full"
                style={{
                  backgroundColor: "var(--color-bg-elevated)",
                  border: "1px solid var(--color-border-default)",
                }}
              >
                <Play size={24} style={{ color: "var(--color-text-tertiary)" }} />
              </div>
              <p className="text-lg font-medium" style={{ color: "var(--color-text-secondary)" }}>
                No Query Selected
              </p>
              <p className="text-sm mt-1" style={{ color: "var(--color-text-tertiary)" }}>
                Run a saved query from the left panel to see results
              </p>
            </div>
          </div>
        )}
      </div>

      {pinQuery && (
        <PinDashboardDialog
          title={pinQuery.label}
          origin={{ saved_query_id: pinQuery.id }}
          result={activeResult?.id === pinQuery.id ? activeResult.result : undefined}
          onClose={() => setPinQuery(null)}
        />
      )}
      <QueryResultPanel
        open={chartModalOpen}
        onClose={() => setChartModalOpen(false)}
        title={activeResult?.label ?? ""}
        subtitle={activeResult?.nl_query}
        result={activeResult?.result ?? null}
        origin={{ query_id: activeResult?.id }}
        onExport={handleExport}
        exporting={isExporting}
        exportLabel="Export to Excel"
      />
    </div>
  );
}
