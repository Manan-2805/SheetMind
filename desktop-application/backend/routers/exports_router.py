"""Browse, download, and manage generated files."""

import pandas as pd
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from models import export_models
from schemas.chat_schemas import ResultTable
from schemas.export_schemas import ExportResponse
from services.query_service import dataframe_to_result_table, get_result_row_limit

router = APIRouter(prefix="/exports", tags=["exports"])


class ExportTitle(BaseModel):
    """Rename one generated result."""

    title: str = Field(min_length=1, max_length=150, pattern=r"\S")


class ExportSelection(BaseModel):
    """Select one or more exports to delete."""

    ids: list[str] = Field(min_length=1, max_length=1000)


def _download(key):
    try:
        return export_models.download(key)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("", response_model=list[ExportResponse])
def get_exports():
    """List generated outputs and their origin metadata."""
    return export_models.get_all()


@router.get("/{export_id}/download")
def download_export(export_id: str):
    """Download a generated file."""
    name, _, path = _download(export_id)
    return FileResponse(path, filename=name)


@router.get("/{export_id}/data", response_model=ResultTable)
def preview_export(export_id: str):
    """Preview values from a generated workbook."""
    _, kind, path = _download(export_id)
    if kind != "xlsx":
        raise HTTPException(415, "This file format has no tabular preview.")
    try:
        return dataframe_to_result_table(pd.read_excel(path), get_result_row_limit())
    except (OSError, ValueError) as exc:
        raise HTTPException(422, "The generated workbook could not be read.") from exc


@router.put("/{export_id}", response_model=ExportResponse)
def rename_export(export_id: str, body: ExportTitle):
    """Rename a generated file in the library."""
    try:
        return export_models.rename(export_id, body.title)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/delete", status_code=204)
def delete_exports(body: ExportSelection):
    """Delete selected exports."""
    export_models.delete(body.ids)
