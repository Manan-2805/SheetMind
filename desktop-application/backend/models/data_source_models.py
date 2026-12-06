"""Module containing data_source_models functionality."""

from pathlib import Path
from typing import Any

import pandas as pd

from schemas.data_source_schemas import (
    DataSourceResponse,
    PreviewResponse,
    SheetResponse,
)
from services.duckdb_service import get_connection
from services.excel_editor_service import workbook_lock
from services.file_versions import version_path
from services.logging_service import get_logger
from services.storage_service import remove_workbook_drafts


def get_all() -> list[DataSourceResponse]:
    """Return sources and their imported sheets in a single database read."""
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT f.id, f.original_filename, f.uploaded_at, f.num_sheets, f.file_size_bytes,
                      f.status, f.error_message, s.id, s.sheet_name, s.table_name,
                      s.row_count, s.col_count, s.imported_at
               FROM excel_files f LEFT JOIN excel_sheets s
                 ON f.id = s.excel_file_id AND f.status = 'completed'
               ORDER BY f.uploaded_at DESC, f.id, s.imported_at, s.sheet_name"""
        ).fetchall()
    result: dict[str, DataSourceResponse] = {}
    for (
        key,
        name,
        uploaded,
        size,
        bytes_used,
        status,
        error,
        sheet,
        label,
        table,
        count,
        cols,
        imported,
    ) in rows:
        if key not in result:
            result[key] = DataSourceResponse(
                id=key,
                original_filename=name,
                uploaded_at=uploaded,
                num_sheets=size or 0,
                file_size_bytes=bytes_used or 0,
                status=status,
                error_message=error,
                sheets=[],
            )
        if sheet:
            result[key].sheets.append(
                SheetResponse(
                    id=sheet,
                    sheet_name=label,
                    table_name=table,
                    row_count=count,
                    col_count=cols,
                    imported_at=imported,
                )
            )
    return list(result.values())


def delete(source_id: str) -> None:
    """Execute the delete operation."""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT stored_path FROM excel_files WHERE id = ?", [source_id]
        ).fetchone()
        if not row:
            return
        source = Path(row[0]).resolve()
        with workbook_lock(source):
            tables = conn.execute(
                "SELECT table_name FROM excel_sheets WHERE excel_file_id = ?", [source_id]
            ).fetchall()
            versions = conn.execute(
                "SELECT path FROM source_versions WHERE excel_file_id = ?", [source_id]
            ).fetchall()
            conn.begin()
            try:
                for (name,) in tables:
                    identifier = name.replace('"', '""')
                    conn.execute(f'DROP TABLE IF EXISTS "{identifier}"')
                conn.execute("DELETE FROM excel_sheets WHERE excel_file_id = ?", [source_id])
                conn.execute("DELETE FROM source_versions WHERE excel_file_id = ?", [source_id])
                conn.execute("DELETE FROM excel_files WHERE id = ?", [source_id])
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            remove_workbook_drafts(source_id)
            for path in [source, *(version_path(value) for (value,) in versions)]:
                try:
                    path.unlink(missing_ok=True)
                except OSError as exc:
                    get_logger().warning("Source storage cleanup failed: %s", type(exc).__name__)


def get_preview(source_id: str, sheet_name: str | None = None) -> PreviewResponse:
    """Execute the get_preview operation."""
    with get_connection() as conn:
        row = conn.execute(
            """SELECT s.table_name FROM excel_sheets s
               JOIN excel_files f ON f.id = s.excel_file_id
               WHERE f.id = ? AND f.status = 'completed' AND (? IS NULL OR s.sheet_name = ?)
               ORDER BY s.imported_at, s.sheet_name LIMIT 1""",
            [source_id, sheet_name, sheet_name],
        ).fetchone()
        if not row:
            raise LookupError("The requested source or worksheet is unavailable.")
        table = row[0].replace('"', '""')
        df = conn.execute(f'SELECT * FROM "{table}" LIMIT 50').fetchdf()
    columns = list(df.columns)
    rows = df.values.tolist()

    cleaned_rows: list[list[Any]] = []
    for row in rows:
        cleaned_rows.append([None if pd.isna(x) else x for x in row])

    return PreviewResponse(columns=columns, rows=cleaned_rows)
