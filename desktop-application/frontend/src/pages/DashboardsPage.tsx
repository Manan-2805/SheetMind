import { ChevronLeft, ChevronRight, Layout, Plus, Search, Star, Trash2 } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useAppDialog } from "@/hooks/useAppDialog";
import { formatAbsoluteDateTime } from "@/utils/formatDate";
import { dashboardsApi } from "../api/dashboardsApi";
import { DashboardView } from "../components/dashboard/DashboardView";
import { DashboardWizard } from "../components/dashboard/DashboardWizard";
import type { Dashboard } from "../types/dashboard";

type ViewMode = "view" | "create" | "redesign";

export const DashboardsPage: React.FC = () => {
  const { confirmAction } = useAppDialog();
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("name");

  const [viewMode, setViewMode] = useState<ViewMode>("view");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dashboardToRedesign, setDashboardToRedesign] = useState<Dashboard | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const loadDashboards = useCallback(
    async (q = search) => {
      setLoading(true);
      try {
        const data = await dashboardsApi.listDashboards(q, filter, sort);
        setDashboards(data);
        if (data.length > 0 && !selectedId && viewMode === "view") {
          setSelectedId(data[0].id);
        }
      } catch (e) {
        console.error("Failed to load dashboards", e);
      } finally {
        setLoading(false);
      }
    },
    [filter, sort, selectedId, viewMode, search]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: Reload when filter or sort changes. Search and dashboard actions reload explicitly.
  useEffect(() => {
    const timer = setTimeout(() => {
      loadDashboards();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, sort]);

  const handleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    loadDashboards(e.target.value);
  };

  const toggleFavorite = async (id: string, current: boolean, e: React.MouseEvent) => {
    e.stopPropagation();
    setDashboards((prev) =>
      prev.map((db) => (db.id === id ? { ...db, is_favorite: !current } : db))
    );
    try {
      await dashboardsApi.updateDashboard(id, { is_favorite: !current });
    } catch (err) {
      console.error(err);
      setDashboards((prev) =>
        prev.map((db) => (db.id === id ? { ...db, is_favorite: current } : db))
      );
    }
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (
      await confirmAction({
        title: "Delete dashboard",
        description: "The dashboard and its widgets will be permanently removed.",
        confirmLabel: "Delete dashboard",
      })
    ) {
      try {
        await dashboardsApi.deleteDashboard(id);
        if (selectedId === id) {
          setSelectedId(null);
        }
        loadDashboards();
      } catch (err) {
        console.error(err);
      }
    }
  };

  const handleCreate = () => {
    setDashboardToRedesign(null);
    setViewMode("create");
  };

  const handleRedesign = async (id: string) => {
    try {
      const db = await dashboardsApi.getDashboard(id);
      setDashboardToRedesign(db);
      setViewMode("redesign");
    } catch (e) {
      console.error("Failed to fetch dashboard for redesign", e);
    }
  };

  const handleCancelWizard = () => {
    setViewMode("view");
    setDashboardToRedesign(null);
    loadDashboards();
  };

  const handleSaveSuccess = () => {
    setViewMode("view");
    setDashboardToRedesign(null);
    loadDashboards();
  };

  if (viewMode === "create" || viewMode === "redesign") {
    return (
      <div className="w-full h-full overflow-hidden">
        <DashboardWizard
          onCancel={handleCancelWizard}
          onSaveSuccess={handleSaveSuccess}
          initialDashboard={dashboardToRedesign}
        />
      </div>
    );
  }

  return (
    <div className="w-full h-full flex text-foreground overflow-hidden">
      {/* Left Collapsible Sidebar */}
      <div
        className={`border-r border-border flex flex-col transition-all duration-300 relative shrink-0 ${
          sidebarOpen ? "w-[min(16rem,calc(100%-2rem))] lg:w-80" : "w-0 border-r-0"
        }`}
      >
        {sidebarOpen && (
          <div className="flex flex-col h-full overflow-hidden">
            {/* Sidebar Header */}
            <div className="p-4 border-b border-border flex items-center justify-between">
              <h1 className="text-lg font-bold tracking-tight">Dashboards</h1>
              <button
                type="button"
                onClick={handleCreate}
                className="bg-accent text-white hover:scale-[1.02] active:scale-[0.98] p-1.5 rounded-md text-xs font-semibold flex items-center space-x-1.5 transition-all shadow-md shadow-accent/15"
              >
                <Plus size={14} />
                <span>New</span>
              </button>
            </div>

            {/* Filters and Search */}
            <div className="p-4 space-y-3 border-b border-border bg-muted/20">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-2.5 text-muted-foreground" />
                <input
                  type="text"
                  aria-label="Search dashboards"
                  placeholder="Search..."
                  value={search}
                  onChange={handleSearch}
                  className="w-full bg-background border border-input rounded-md pl-9 pr-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-all"
                />
              </div>

              <div className="flex space-x-2">
                <select
                  aria-label="Filter dashboards"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  className="flex-1 bg-background border border-input rounded-md px-2 py-1 text-xs outline-none cursor-pointer font-medium"
                >
                  <option value="all">All</option>
                  <option value="favorites">Favorites</option>
                  <option value="recent">Recent</option>
                </select>
                <select
                  aria-label="Sort dashboards"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  className="flex-1 bg-background border border-input rounded-md px-2 py-1 text-xs outline-none cursor-pointer font-medium"
                >
                  <option value="name">A-Z Name</option>
                  <option value="created">Created</option>
                  <option value="viewed">Updated</option>
                </select>
              </div>
            </div>

            {/* Sidebar Lists */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {loading && dashboards.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted-foreground">Loading...</div>
              ) : dashboards.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted-foreground">
                  No dashboards found.
                </div>
              ) : (
                dashboards.map((db) => (
                  <div
                    key={db.id}
                    className="desktop-list-row"
                    data-selected={selectedId === db.id}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => setSelectedId(db.id)}
                    >
                      <span className="desktop-list-title block" title={db.title}>
                        {db.title}
                      </span>
                      <span className="desktop-list-meta block">
                        {db.widgets.length} metrics · {formatAbsoluteDateTime(db.updated_at)}
                      </span>
                    </button>
                    <div className="desktop-list-actions">
                      <button
                        type="button"
                        className="desktop-list-action"
                        aria-label="Toggle favorite"
                        aria-pressed={db.is_favorite}
                        onClick={(event) => toggleFavorite(db.id, db.is_favorite, event)}
                      >
                        <Star size={13} fill={db.is_favorite ? "currentColor" : "none"} />
                      </button>
                      <button
                        type="button"
                        className="desktop-list-action"
                        aria-label="Delete dashboard"
                        onClick={(event) => handleDelete(db.id, event)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Sidebar Toggle Handle */}
        <button
          type="button"
          aria-label={sidebarOpen ? "Hide dashboard list" : "Show dashboard list"}
          aria-expanded={sidebarOpen}
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="absolute -right-6 top-1/2 z-20 grid size-6 -translate-y-1/2 place-items-center rounded-r-md border border-border material-popover shadow-md hover:bg-muted transition-colors"
        >
          {sidebarOpen ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
        </button>
      </div>

      {/* Right Details Panel */}
      <div className="flex-1 min-w-0 h-full overflow-hidden flex flex-col">
        {selectedId ? (
          <DashboardView
            dashboardId={selectedId}
            onBack={() => setSelectedId(null)}
            onRedesign={handleRedesign}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-muted/10">
            <Layout size={48} className="text-muted-foreground/30 mb-4 animate-bounce-slow" />
            <h2 className="text-xl font-semibold tracking-tight">No Dashboard Selected</h2>
            <p className="text-sm text-muted-foreground max-w-sm mt-1">
              Select an existing dashboard from the sidebar, or create a brand new interactive
              dashboard layout.
            </p>
            <button
              type="button"
              onClick={handleCreate}
              className="mt-4 bg-accent text-white hover:scale-[1.02] active:scale-[0.98] px-4 py-2 rounded-md text-sm font-semibold flex items-center space-x-2 transition-all shadow-lg shadow-accent/20"
            >
              <Plus size={16} />
              <span>Create Dashboard</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
