"""Module containing saved_queries_router functionality."""

from datetime import datetime

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

import models.saved_query_models as sq_models
from models import chat_models, export_models
from models.chat_source_models import selected_tables
from schemas.chat_schemas import ResultTable
from schemas.common_schemas import SuccessResponse
from schemas.export_schemas import ExportResponse
from schemas.saved_query_schemas import (
    CreateSavedQueryRequest,
    SavedQueryResponse,
    UpdateSavedQueryRequest,
)
from services.duckdb_service import get_connection
from services.query_service import get_result_row_limit
from services.sql_guard import run_user_query

router = APIRouter(prefix="/saved-queries", tags=["saved-queries"])


class RunSavedQueryResponse(BaseModel):
    """Schema or class representation for RunSavedQueryResponse."""

    id: str
    label: str
    nl_query: str
    sql_query: str
    result: ResultTable


class GenerateLabelRequest(BaseModel):
    """Schema or class representation for GenerateLabelRequest."""

    nl_query: str
    sql_query: str


class GenerateLabelResponse(BaseModel):
    """Schema or class representation for GenerateLabelResponse."""

    label: str


@router.post("/generate-label", response_model=GenerateLabelResponse)
async def generate_label(body: GenerateLabelRequest) -> GenerateLabelResponse:
    """Execute the generate_label operation."""
    label = await chat_models.generate_query_label(body.nl_query, body.sql_query)
    return GenerateLabelResponse(label=label)


@router.get("", response_model=list[SavedQueryResponse])
def get_saved_queries(
    q: str | None = None,
    from_: datetime | None = Query(default=None, alias="from"),
    to: datetime | None = Query(default=None, alias="to"),
) -> list[SavedQueryResponse]:
    """Execute the get_saved_queries operation."""
    query = q.strip() if q else None
    return sq_models.search(query, from_, to)


@router.post("", response_model=SavedQueryResponse)
def create_saved_query(body: CreateSavedQueryRequest) -> SavedQueryResponse:
    """Execute the create_saved_query operation."""
    try:
        with get_connection() as conn:
            sql, _, sheets = chat_models.get_message_query(conn, body.message_id)
            question = conn.execute(
                "SELECT q.content FROM chat_messages a LEFT JOIN chat_messages q "
                "ON q.id = a.parent_user_message_id WHERE a.id = ?",
                [body.message_id],
            ).fetchone()
        return sq_models.create(body.label, question[0] or body.label, sql, sheets)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.put("/{query_id}/favorite", response_model=SavedQueryResponse)
def toggle_favorite(query_id: str) -> SavedQueryResponse:
    """Execute the toggle_favorite operation."""
    updated = sq_models.toggle_favorite(query_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Saved query not found")
    return updated


@router.put("/{query_id}", response_model=SavedQueryResponse)
def rename_saved_query(query_id: str, body: UpdateSavedQueryRequest) -> SavedQueryResponse:
    """Execute the rename_saved_query operation."""
    updated = sq_models.rename(query_id, body.label)
    if not updated:
        raise HTTPException(status_code=404, detail="Saved query not found")
    return updated


@router.delete("/{query_id}", response_model=SuccessResponse)
def delete_saved_query(query_id: str) -> SuccessResponse:
    """Execute the delete_saved_query operation."""
    sq_models.delete(query_id)
    return SuccessResponse(success=True)


def _run_query(query_id: str, sql: str, page: int = 1, page_size: int | None = None):
    with get_connection() as conn:
        row = conn.execute(
            "SELECT source_sheet_ids FROM saved_queries WHERE id = ?", [query_id]
        ).fetchone()
        if not row:
            raise HTTPException(404, "Saved query not found.")
        try:
            scope = {item["table_name"] for item in selected_tables(conn, row[0])}
            return run_user_query(
                conn, sql, get_result_row_limit(), page, page_size, allowed_tables=scope
            )
        except (ValueError, TimeoutError) as exc:
            raise HTTPException(400, str(exc)) from exc


@router.post("/{query_id}/run", response_model=RunSavedQueryResponse)
def run_saved_query(
    query_id: str,
    page: int = Query(default=1),
    page_size: int = Query(default=10),
) -> RunSavedQueryResponse:
    """Execute the run_saved_query operation."""
    saved_query = sq_models.get_by_id(query_id)
    if not saved_query:
        raise HTTPException(status_code=404, detail="Saved query not found")

    result_table = _run_query(query_id, saved_query.sql_query, page, page_size)
    sq_models.mark_used(query_id)

    return RunSavedQueryResponse(
        id=saved_query.id,
        label=saved_query.label,
        nl_query=saved_query.nl_query,
        sql_query=saved_query.sql_query,
        result=result_table,
    )


@router.post("/{query_id}/export", response_model=ExportResponse)
def export_saved_query(query_id: str) -> ExportResponse:
    """Execute the export_saved_query operation."""
    saved_query = sq_models.get_by_id(query_id)
    if not saved_query:
        raise HTTPException(status_code=404, detail="Saved query not found")

    result = _run_query(query_id, saved_query.sql_query)
    sq_models.mark_used(query_id)
    return export_models.export_result(result, saved_query.label, query_id=query_id)
