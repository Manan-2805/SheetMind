"""Requests and results for saved analyses."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from schemas.chat_schemas import ResultTable


class DashboardTitle(BaseModel):
    """Name a dashboard or widget."""

    title: str = Field(min_length=1, max_length=100, pattern=r"\S")


class PinRequest(DashboardTitle):
    """Pin a validated analysis with its visualization configuration."""

    message_id: str | None = None
    saved_query_id: str | None = None
    new_dashboard_title: str | None = Field(
        default=None, min_length=1, max_length=100, pattern=r"\S"
    )
    kind: Literal["table", "kpi", "chart"] = "table"
    x: str | None = None
    y: str | None = None
    chart_type: Literal["bar", "line"] = "bar"

    @model_validator(mode="after")
    def validate_pin(self):
        """Require one query origin and meaningful chart axes."""
        if bool(self.message_id) == bool(self.saved_query_id):
            raise ValueError("Select one analysis to pin.")
        if self.kind == "chart" and (not self.x or not self.y or self.x == self.y):
            raise ValueError("Select distinct chart axes.")
        return self


class WidgetOrder(BaseModel):
    """Supply the complete list of widgets in display order."""

    ids: list[str] = Field(max_length=100)


class DashboardWidget(BaseModel):
    """Render a widget with its last successful data and status."""

    id: str
    title: str
    kind: Literal["table", "kpi", "chart"]
    x: str | None
    y: str | None
    chart_type: Literal["bar", "line"] = "bar"
    refreshed_at: datetime | None
    error: str | None
    result: ResultTable | None


class DashboardRead(DashboardTitle):
    """List a dashboard and optionally include its saved widgets."""

    id: str
    widgets: list[DashboardWidget] = Field(default_factory=list)
