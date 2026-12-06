"""Metadata for a retrievable, point-in-time analysis file."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class ExportResponse(BaseModel):
    """Expose export metadata without local storage paths."""

    id: str
    filename: str
    format: Literal["xlsx", "png", "svg"]
    file_size_bytes: int
    created_at: datetime
    source_session_id: str | None
    source_session_name: str | None
    source_query_id: str | None
    source_query_name: str | None
    title: str
    available: bool
