"""Persist and refresh pinned queries with their original source selection."""

from threading import Lock
from uuid import uuid4

from models.chat_models import get_message_query
from models.chat_source_models import selected_tables
from schemas.chat_schemas import ResultTable
from schemas.dashboard import DashboardRead, DashboardWidget, PinRequest
from services.duckdb_service import get_connection
from services.excel_import_service import now_utc
from services.query_service import get_result_row_limit
from services.sql_guard import run_user_query

_writes = Lock()


def list_dashboards() -> list[DashboardRead]:
    """List dashboards without their result payloads."""
    with get_connection() as conn:
        return [
            DashboardRead(id=key, title=title)
            for key, title in conn.execute(
                "SELECT id, title FROM dashboards ORDER BY created_at, id"
            ).fetchall()
        ]


def get_dashboard(dashboard_id: str) -> DashboardRead:
    """Load ordered widgets and detect missing input sources."""
    with get_connection() as conn:
        row = conn.execute("SELECT title FROM dashboards WHERE id = ?", [dashboard_id]).fetchone()
        if not row:
            raise LookupError("Dashboard not found.")
        widgets = []
        for key, title, kind, x, y, chart_type, refreshed, error, result, ids in conn.execute(
            """SELECT id, title, kind, x, y, chart_type, refreshed_at, error, result_json, source_sheet_ids
               FROM dashboard_widgets WHERE dashboard_id = ? ORDER BY position""",
            [dashboard_id],
        ).fetchall():
            try:
                selected_tables(conn, ids)
            except ValueError as exc:
                error = str(exc)
            widgets.append(
                DashboardWidget(
                    id=key,
                    title=title,
                    kind=kind,
                    x=x,
                    y=y,
                    chart_type=chart_type,
                    refreshed_at=refreshed,
                    error=error,
                    result=ResultTable.model_validate_json(result) if result else None,
                )
            )
        return DashboardRead(id=dashboard_id, title=row[0], widgets=widgets)


def _create(conn, title):
    key = uuid4().hex
    conn.execute("INSERT INTO dashboards VALUES (?, ?, ?)", [key, title.strip(), now_utc()])
    return key


def create_dashboard(title: str) -> DashboardRead:
    """Create a dashboard without a layout setup step."""
    with _writes, get_connection() as conn:
        return DashboardRead(id=_create(conn, title), title=title.strip())


def rename_dashboard(dashboard_id: str, title: str) -> DashboardRead:
    """Update the dashboard name."""
    with _writes, get_connection() as conn:
        conn.execute("UPDATE dashboards SET title = ? WHERE id = ?", [title.strip(), dashboard_id])
    return get_dashboard(dashboard_id)


def delete_dashboard(dashboard_id: str) -> None:
    """Remove the dashboard and widgets in one transaction."""
    with _writes, get_connection() as conn:
        conn.begin()
        if not conn.execute(
            "DELETE FROM dashboards WHERE id = ? RETURNING id", [dashboard_id]
        ).fetchone():
            raise LookupError("Dashboard not found.")
        conn.execute("DELETE FROM dashboard_widgets WHERE dashboard_id = ?", [dashboard_id])
        conn.commit()


def _result(conn, sql, ids, *, kind, x, y):
    allowed = {sheet["table_name"] for sheet in selected_tables(conn, ids)}
    result = run_user_query(conn, sql, get_result_row_limit(), allowed_tables=allowed)
    columns = {column.key for column in result.columns}
    if kind == "kpi" and (
        len(columns) != 1
        or len(result.rows) != 1
        or not isinstance(next(iter(result.rows[0].values())), (int, float))
    ):
        raise ValueError("A KPI requires a single numeric result.")
    if kind == "chart" and (
        not {x, y} <= columns or not any(isinstance(row[y], (int, float)) for row in result.rows)
    ):
        raise ValueError("The chart requires an available category and numeric result column.")
    return result


def pin(dashboard_id: str | None, data: PinRequest) -> DashboardRead:
    """Validate and store a query result against the originating turn's scope."""
    with _writes, get_connection() as conn:
        if data.message_id:
            sql, _, sources = get_message_query(conn, data.message_id)
        else:
            query = conn.execute(
                "SELECT sql_query, source_sheet_ids FROM saved_queries WHERE id = ?",
                [data.saved_query_id],
            ).fetchone()
            if not query:
                raise LookupError("Saved query not found.")
            sql, sources = query
        result = _result(conn, sql, sources, kind=data.kind, x=data.x, y=data.y)
        conn.begin()
        if dashboard_id is None:
            if not data.new_dashboard_title:
                raise ValueError("Enter a dashboard name.")
            dashboard_id = _create(conn, data.new_dashboard_title)
        if not conn.execute("SELECT 1 FROM dashboards WHERE id = ?", [dashboard_id]).fetchone():
            raise LookupError("Dashboard not found.")
        size, position = conn.execute(
            "SELECT count(*), coalesce(max(position), -1) + 1 FROM dashboard_widgets WHERE dashboard_id = ?",
            [dashboard_id],
        ).fetchone()
        if size >= 100:
            raise ValueError("This dashboard already contains 100 widgets.")
        conn.execute(
            "INSERT INTO dashboard_widgets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
            [
                uuid4().hex,
                dashboard_id,
                data.title.strip(),
                data.kind,
                data.x,
                data.y,
                data.chart_type,
                sql,
                sources,
                position,
                result.model_dump_json(),
                now_utc(),
            ],
        )
        conn.commit()
    return get_dashboard(dashboard_id)


def rename_widget(dashboard_id, widget_id, title):
    """Rename an existing widget."""
    with _writes, get_connection() as conn:
        if not conn.execute(
            "UPDATE dashboard_widgets SET title = ? WHERE dashboard_id = ? AND id = ? RETURNING id",
            [title.strip(), dashboard_id, widget_id],
        ).fetchone():
            raise LookupError("Widget not found.")
    return get_dashboard(dashboard_id)


def delete_widget(dashboard_id, widget_id):
    """Remove one saved widget."""
    with _writes, get_connection() as conn:
        conn.execute(
            "DELETE FROM dashboard_widgets WHERE dashboard_id = ? AND id = ?",
            [dashboard_id, widget_id],
        )
    return get_dashboard(dashboard_id)


def reorder(dashboard_id, ids):
    """Apply a complete permutation and reject obsolete widget lists."""
    with _writes, get_connection() as conn:
        expected = conn.execute(
            "SELECT id FROM dashboard_widgets WHERE dashboard_id = ?", [dashboard_id]
        ).fetchall()
        if len(ids) != len(expected) or set(ids) != {key for (key,) in expected}:
            raise ValueError("The dashboard changed. Reload it before reordering.")
        if ids:
            conn.begin()
            conn.executemany(
                "UPDATE dashboard_widgets SET position = ? WHERE dashboard_id = ? AND id = ?",
                [(position, dashboard_id, key) for position, key in enumerate(ids)],
            )
            conn.commit()
    return get_dashboard(dashboard_id)


def refresh(dashboard_id, widget_id=None):
    """Rerun stored validated SQL against current published data without an AI request."""
    with _writes, get_connection() as conn:
        rows = conn.execute(
            """SELECT id, sql_query, source_sheet_ids, kind, x, y FROM dashboard_widgets
               WHERE dashboard_id = ? AND (? IS NULL OR id = ?) ORDER BY position""",
            [dashboard_id, widget_id, widget_id],
        ).fetchall()
        if widget_id and not rows:
            raise LookupError("Widget not found.")
        for key, sql, sources, kind, x, y in rows:
            try:
                result = _result(conn, sql, sources, kind=kind, x=x, y=y)
                conn.execute(
                    "UPDATE dashboard_widgets SET result_json = ?, refreshed_at = ?, error = NULL WHERE id = ?",
                    [result.model_dump_json(), now_utc(), key],
                )
            except (ValueError, TimeoutError) as exc:
                conn.execute("UPDATE dashboard_widgets SET error = ? WHERE id = ?", [str(exc), key])
    return get_dashboard(dashboard_id)
