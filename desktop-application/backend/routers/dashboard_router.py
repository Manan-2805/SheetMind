"""Pin, organize and refresh dashboard analyses."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path

from models.export_models import export_result
from schemas.dashboard import DashboardRead, DashboardTitle, PinRequest, WidgetOrder
from schemas.export_schemas import ExportResponse
from services import dashboard_service as dashboards

router = APIRouter(prefix="/dashboards", tags=["dashboards"])
DashboardId = Annotated[str, Path(min_length=1, max_length=80)]


def _run(action, *args):
    try:
        return action(*args)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except (ValueError, TimeoutError) as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("", response_model=list[DashboardRead])
def list_dashboards():
    """List dashboard names."""
    return dashboards.list_dashboards()


@router.post("", response_model=DashboardRead)
def create_dashboard(body: DashboardTitle):
    """Create a named dashboard."""
    return dashboards.create_dashboard(body.title)


@router.post("/pin", response_model=DashboardRead)
def first_pin(body: PinRequest):
    """Create a dashboard and pin its first result together."""
    return _run(dashboards.pin, None, body)


@router.get("/{dashboard_id}", response_model=DashboardRead)
def get_dashboard(dashboard_id: DashboardId):
    """Read dashboard widgets."""
    return _run(dashboards.get_dashboard, dashboard_id)


@router.put("/{dashboard_id}", response_model=DashboardRead)
def rename_dashboard(dashboard_id: DashboardId, body: DashboardTitle):
    """Rename a dashboard."""
    return _run(dashboards.rename_dashboard, dashboard_id, body.title)


@router.delete("/{dashboard_id}", status_code=204)
def delete_dashboard(dashboard_id: DashboardId):
    """Delete a dashboard and its widgets."""
    _run(dashboards.delete_dashboard, dashboard_id)


@router.post("/{dashboard_id}/pin", response_model=DashboardRead)
def pin_widget(dashboard_id: DashboardId, body: PinRequest):
    """Pin a result to an existing dashboard."""
    return _run(dashboards.pin, dashboard_id, body)


@router.post("/{dashboard_id}/refresh", response_model=DashboardRead)
def refresh_dashboard(dashboard_id: DashboardId):
    """Refresh every widget from published data."""
    return _run(dashboards.refresh, dashboard_id)


@router.put("/{dashboard_id}/order", response_model=DashboardRead)
def reorder_widgets(dashboard_id: DashboardId, body: WidgetOrder):
    """Rearrange dashboard widgets."""
    return _run(dashboards.reorder, dashboard_id, body.ids)


@router.put("/{dashboard_id}/widgets/{widget_id}", response_model=DashboardRead)
def rename_widget(dashboard_id: DashboardId, widget_id: str, body: DashboardTitle):
    """Rename one widget."""
    return _run(dashboards.rename_widget, dashboard_id, widget_id, body.title)


@router.delete("/{dashboard_id}/widgets/{widget_id}", response_model=DashboardRead)
def delete_widget(dashboard_id: DashboardId, widget_id: str):
    """Remove one widget."""
    return _run(dashboards.delete_widget, dashboard_id, widget_id)


@router.post("/{dashboard_id}/widgets/{widget_id}/refresh", response_model=DashboardRead)
def refresh_widget(dashboard_id: DashboardId, widget_id: str):
    """Refresh one widget from published data."""
    return _run(dashboards.refresh, dashboard_id, widget_id)


@router.post("/{dashboard_id}/widgets/{widget_id}/export", response_model=ExportResponse)
def export_widget(dashboard_id: DashboardId, widget_id: str):
    """Save a point-in-time workbook in Exports."""
    dashboard = _run(dashboards.get_dashboard, dashboard_id)
    widget = next((item for item in dashboard.widgets if item.id == widget_id), None)
    if not widget:
        raise HTTPException(404, "Widget not found.")
    if widget.error or widget.result is None:
        raise HTTPException(400, "Refresh the widget successfully before exporting.")
    return export_result(widget.result, widget.title)
