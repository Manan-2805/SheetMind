import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { dashboardError, dashboardsApi } from "@/api/dashboardsApi";
import { ChartRenderer } from "@/components/charts/ChartRenderer";
import { ExcelPreviewGrid } from "@/components/ExcelPreviewGrid";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useAppDialog } from "@/hooks/useAppDialog";
import { useToast } from "@/hooks/useToast";
import type { Dashboard, DashboardWidget } from "@/types/dashboard";
import { formatAbsoluteDateTime } from "@/utils/formatDate";

export function DashboardsPage() {
  const [params, setParams] = useSearchParams();
  const [boards, setBoards] = useState<Dashboard[] | null>(null);
  const [board, setBoard] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{
    mode: "create" | "board" | "widget";
    title: string;
    widget?: string;
  } | null>(null);
  const active = params.get("dashboard") ?? boards?.[0]?.id;
  const { confirmAction } = useAppDialog();
  const { addToast } = useToast();

  useEffect(() => {
    let live = true;
    void dashboardsApi
      .list()
      .then((items) => {
        if (live) setBoards(items);
      })
      .catch((reason) => {
        if (live) setError(dashboardError(reason));
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    if (active) {
      void dashboardsApi
        .get(active)
        .then((data) => {
          if (live) setBoard(data);
        })
        .catch((reason) => {
          if (live) setError(dashboardError(reason));
        });
    }
    return () => {
      live = false;
    };
  }, [active]);

  const current = board?.id === active ? board : null;
  const perform = async (request: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request();
    } catch (reason) {
      setError(dashboardError(reason));
    } finally {
      setBusy(false);
    }
  };

  const change = (request: () => Promise<Dashboard>) =>
    perform(async () => setBoard(await request()));
  const move = (id: string, delta: number) => {
    if (!current) return;
    const ids = current.widgets.map((widget) => widget.id);
    const at = ids.indexOf(id);
    [ids[at], ids[at + delta]] = [ids[at + delta], ids[at]];
    void change(() => dashboardsApi.order(current.id, ids));
  };

  const saveName = (event: React.FormEvent) => {
    event.preventDefault();
    if (!edit) return;
    void perform(async () => {
      const title = edit.title.trim();
      if (edit.mode === "create") {
        const added = await dashboardsApi.create(title);
        setBoards((list) => [...(list ?? []), added]);
        setParams({ dashboard: added.id });
        setBoard(added);
      } else if (current && edit.widget) {
        setBoard(await dashboardsApi.renameWidget(current.id, edit.widget, title));
      } else if (current) {
        const updated = await dashboardsApi.rename(current.id, title);
        setBoard(updated);
        setBoards((list) => list?.map((item) => (item.id === updated.id ? updated : item)) ?? null);
      }
      setEdit(null);
    });
  };

  return (
    <div className="flex h-full flex-col overflow-auto">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle p-5">
        <h1 className="text-page-heading">Dashboards</h1>
        <button
          className="desktop-list-action"
          type="button"
          onClick={() => setEdit({ mode: "create", title: "" })}
        >
          New dashboard
        </button>
      </header>
      <div className="grid gap-4 p-4 sm:p-6">
        {error && (
          <p role="alert" className="text-body text-destructive">
            {error}
          </p>
        )}
        {boards === null && !error && <output>Loading dashboards…</output>}
        {boards?.length === 0 && (
          <p className="text-body">Pin a result from Chat or Saved Queries to start a dashboard.</p>
        )}
        {!!boards?.length && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-ui-label">
              Dashboard
              <select
                className="desktop-field p-2"
                value={active}
                disabled={busy}
                onChange={(event) => {
                  setError("");
                  setParams({ dashboard: event.target.value });
                }}
              >
                {boards.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            {current && (
              <>
                <button
                  type="button"
                  className="desktop-list-action"
                  disabled={busy || !current.widgets.length}
                  onClick={() => void change(() => dashboardsApi.refresh(current.id))}
                >
                  Refresh dashboard
                </button>
                <button
                  type="button"
                  className="desktop-list-action"
                  disabled={busy}
                  onClick={() => setEdit({ mode: "board", title: current.title })}
                >
                  Rename dashboard
                </button>
                <button
                  type="button"
                  className="desktop-list-action text-destructive"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await confirmAction({
                        title: "Delete dashboard",
                        description: `Delete ${current.title} and its widgets?`,
                        confirmLabel: "Delete dashboard",
                      })
                    ) {
                      void perform(async () => {
                        await dashboardsApi.delete(current.id);
                        setBoards((list) => list?.filter(({ id }) => id !== current.id) ?? null);
                        setBoard(null);
                        setParams({});
                      });
                    }
                  }}
                >
                  Delete dashboard
                </button>
              </>
            )}
          </div>
        )}
        {busy && <output className="text-ui-label">Updating dashboard…</output>}
        {active && !current && !error && <output>Loading widgets…</output>}
        {current && current.widgets.length === 0 && (
          <p className="text-body">
            Pin a result from Chat or Saved Queries to add the first widget.
          </p>
        )}
        {current && (
          <div className="grid gap-4 xl:grid-cols-2">
            {current.widgets.map((widget, index) => (
              <section className="material-surface min-w-0 rounded-2xl p-4" key={widget.id}>
                <h2 className="text-panel-heading">{widget.title}</h2>
                <p className="my-2 text-ui-label text-text-secondary">
                  {widget.refreshed_at
                    ? `Last successful refresh ${formatAbsoluteDateTime(widget.refreshed_at)}`
                    : "Awaiting first successful refresh"}
                </p>
                {widget.error && (
                  <p role="status" className="mb-2 text-body text-destructive">
                    {widget.error} {widget.result && "Showing the last successful result."}
                  </p>
                )}
                <WidgetContent widget={widget} />
                <div className="mt-3 flex flex-wrap gap-1">
                  <button
                    className="desktop-list-action"
                    type="button"
                    disabled={busy}
                    onClick={() => void change(() => dashboardsApi.refresh(current.id, widget.id))}
                  >
                    Refresh
                  </button>
                  <button
                    className="desktop-list-action"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setEdit({ mode: "widget", title: widget.title, widget: widget.id })
                    }
                  >
                    Rename
                  </button>
                  <button
                    className="desktop-list-action"
                    type="button"
                    disabled={busy || index === 0}
                    onClick={() => move(widget.id, -1)}
                  >
                    Move earlier
                  </button>
                  <button
                    className="desktop-list-action"
                    type="button"
                    disabled={busy || index === current.widgets.length - 1}
                    onClick={() => move(widget.id, 1)}
                  >
                    Move later
                  </button>
                  <button
                    className="desktop-list-action"
                    type="button"
                    disabled={busy || !widget.result || !!widget.error}
                    onClick={() =>
                      void perform(async () => {
                        await dashboardsApi.exportWidget(current.id, widget.id);
                        addToast({ type: "success", title: "Saved to Exports" });
                      })
                    }
                  >
                    Export result
                  </button>
                  <button
                    className="desktop-list-action text-destructive"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void change(() => dashboardsApi.removeWidget(current.id, widget.id))
                    }
                  >
                    Remove
                  </button>
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
      <Dialog open={edit !== null} onOpenChange={(open) => !open && !busy && setEdit(null)}>
        <DialogContent>
          <DialogTitle>{edit?.mode === "create" ? "New dashboard" : "Rename"}</DialogTitle>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {edit && (
            <form className="grid gap-3" onSubmit={saveName}>
              <label className="grid gap-1">
                Name
                <input
                  className="desktop-field p-2"
                  required
                  maxLength={100}
                  value={edit.title}
                  onChange={(event) => setEdit({ ...edit, title: event.target.value })}
                />
              </label>
              <button
                className="desktop-list-action justify-self-start"
                type="submit"
                disabled={busy}
              >
                Save name
              </button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function WidgetContent({ widget }: { widget: DashboardWidget }) {
  const { result, kind, x, y } = widget;
  if (!result?.rows.length) return <p className="text-body">No result rows.</p>;
  if (kind === "kpi") {
    return <p className="text-page-heading">{String(Object.values(result.rows[0])[0])}</p>;
  }
  if (kind === "chart" && x && y) {
    const rows = result.rows.slice(0, 50);
    return (
      <ChartRenderer
        chartId={widget.id}
        type={widget.chart_type}
        categories={rows.map((row) => String(row[x] ?? ""))}
        series={[
          {
            name: y,
            data: rows.map((row) => (typeof row[y] === "number" ? Number(row[y]) : null)),
          },
        ]}
      />
    );
  }
  return (
    <div className="h-64 min-w-0">
      <ExcelPreviewGrid result={result} />
    </div>
  );
}
