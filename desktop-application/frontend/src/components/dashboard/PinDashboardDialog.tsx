import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { dashboardError, dashboardsApi } from "@/api/dashboardsApi";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ResultTable } from "@/types/ChatMessage";
import type { Dashboard, PinOrigin, WidgetKind } from "@/types/dashboard";

export function PinDashboardDialog({
  title,
  origin,
  result,
  onClose,
}: {
  title: string;
  origin: PinOrigin;
  result?: ResultTable;
  onClose: () => void;
}) {
  const formId = useId();
  const [boards, setBoards] = useState<Dashboard[] | null>(null);
  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [widget, setWidget] = useState(title.slice(0, 100));
  const [kind, setKind] = useState<WidgetKind>("table");
  const [x, setX] = useState("");
  const [y, setY] = useState("");
  const [chart, setChart] = useState<"bar" | "line">("bar");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Dashboard | null>(null);
  const columns = result?.columns ?? [];
  const numeric = columns.filter(({ key }) =>
    result?.rows.some((row) => typeof row[key] === "number")
  );
  const kpi = columns.length === 1 && numeric.length === 1 && result?.total_rows === 1;

  useEffect(() => {
    let active = true;
    void dashboardsApi
      .list()
      .then((items) => {
        if (active) {
          setBoards(items);
          setTarget(items[0]?.id ?? "");
        }
      })
      .catch((reason) => {
        if (active) setError(dashboardError(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !boards) return;
    setError("");
    setBusy(true);
    try {
      setSaved(
        await dashboardsApi.pin(target, {
          ...origin,
          title: widget.trim(),
          kind,
          x: x || undefined,
          y: y || undefined,
          chart_type: chart,
          new_dashboard_title: target ? undefined : name.trim(),
        })
      );
    } catch (reason) {
      setError(dashboardError(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogTitle>Pin to dashboard</DialogTitle>
        {error && (
          <p role="alert" className="text-body text-destructive">
            {error}
          </p>
        )}
        {saved ? (
          <Link
            className="desktop-list-action w-fit"
            to={`/dashboards?dashboard=${saved.id}`}
            onClick={onClose}
          >
            Open {saved.title}
          </Link>
        ) : (
          <form className="grid gap-3" onSubmit={submit} aria-labelledby={formId}>
            {boards && (
              <>
                <label id={formId} className="grid gap-1">
                  Dashboard
                  <select
                    className="desktop-field p-2"
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                  >
                    <option value="">Create a dashboard</option>
                    {boards.map(({ id, title: label }) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {!target && (
                  <label className="grid gap-1">
                    Dashboard name
                    <input
                      required
                      maxLength={100}
                      className="desktop-field p-2"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                )}
                <label className="grid gap-1">
                  Widget name
                  <input
                    required
                    maxLength={100}
                    className="desktop-field p-2"
                    value={widget}
                    onChange={(event) => setWidget(event.target.value)}
                  />
                </label>
                <label className="grid gap-1">
                  Display
                  <select
                    className="desktop-field p-2"
                    value={kind}
                    onChange={(event) => setKind(event.target.value as WidgetKind)}
                  >
                    <option value="table">Table</option>
                    {kpi && <option value="kpi">KPI</option>}
                    {columns.length > 1 && numeric.length > 0 && (
                      <option value="chart">Chart</option>
                    )}
                  </select>
                </label>
                {kind === "chart" && (
                  <div className="grid grid-cols-3 gap-2">
                    <label className="grid min-w-0 gap-1">
                      Chart
                      <select
                        className="desktop-field p-2"
                        value={chart}
                        onChange={(event) => setChart(event.target.value as "bar" | "line")}
                      >
                        <option value="bar">Bar</option>
                        <option value="line">Line</option>
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1">
                      Category
                      <select
                        required
                        className="desktop-field p-2"
                        value={x}
                        onChange={(event) => setX(event.target.value)}
                      >
                        <option value="">Select</option>
                        {columns.map((column) => (
                          <option key={column.key} value={column.key}>
                            {column.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1">
                      Value
                      <select
                        required
                        className="desktop-field p-2"
                        value={y}
                        onChange={(event) => setY(event.target.value)}
                      >
                        <option value="">Select</option>
                        {numeric
                          .filter(({ key }) => key !== x)
                          .map((column) => (
                            <option key={column.key} value={column.key}>
                              {column.label}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                )}
                <button
                  className="desktop-list-action justify-self-start"
                  type="submit"
                  disabled={busy}
                >
                  {busy ? "Pinning…" : "Pin result"}
                </button>
              </>
            )}
            {!boards && !error && <output>Loading dashboards…</output>}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
