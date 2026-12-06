"""Store and retrieve generated analysis exports for the active profile."""

import re
from collections.abc import Callable
from pathlib import Path
from uuid import uuid4

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell

from schemas.chat_schemas import ResultTable
from schemas.export_schemas import ExportResponse
from services.duckdb_service import get_connection
from services.excel_import_service import now_utc
from services.logging_service import get_logger
from services.storage_service import get_exports_dir

_EXPORTS = """
    SELECT e.id, e.filename, e.format, e.file_size_bytes, e.created_at,
           s.id, s.title, q.id, q.label, e.title, e.file_path
    FROM exports e LEFT JOIN chat_sessions s ON s.id = e.source_session_id
    LEFT JOIN saved_queries q ON q.id = e.source_query_id
"""


def _file(path: str) -> Path:
    resolved = Path(path).resolve()
    if not resolved.is_relative_to(get_exports_dir().resolve()):
        raise LookupError("The export file is unavailable.")
    return resolved


def _response(row) -> ExportResponse:
    return ExportResponse(
        id=row[0],
        filename=row[1],
        format=row[2],
        file_size_bytes=row[3],
        created_at=row[4],
        source_session_id=row[5],
        source_session_name=row[6],
        source_query_id=row[7],
        source_query_name=row[8],
        title=row[9],
        available=_file(row[10]).is_file(),
    )


def get_all() -> list[ExportResponse]:
    """List generated files including unavailable ones."""
    with get_connection() as conn:
        return [
            _response(row)
            for row in conn.execute(_EXPORTS + " ORDER BY e.created_at DESC").fetchall()
        ]


def _filename(title: str, file_format: str) -> str:
    stem = re.sub(r"[^\w-]+", "_", title).strip("_")[:100] or "analysis"
    return f"{stem}.{file_format}"


def create(
    title: str,
    file_format: str,
    write: Callable[[Path], None],
    *,
    session_id: str | None = None,
    message_id: str | None = None,
    query_id: str | None = None,
) -> ExportResponse:
    """Write a uniquely stored file and register it only on success."""
    title = title.strip()[:150] or "Analysis"
    key = uuid4().hex
    filename = _filename(title, file_format)
    path = get_exports_dir() / f"{key}.{file_format}"
    try:
        write(path)
        with get_connection() as conn:
            conn.execute(
                "INSERT INTO exports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    key,
                    filename,
                    file_format,
                    str(path),
                    path.stat().st_size,
                    now_utc(),
                    session_id,
                    message_id,
                    query_id,
                    title,
                ],
            )
            return _response(conn.execute(_EXPORTS + " WHERE e.id = ?", [key]).fetchone())
    except Exception:
        path.unlink(missing_ok=True)
        raise


def export_result(result: ResultTable, title: str, **origin) -> ExportResponse:
    """Write validated query results as XLSX, keeping text cells inert."""

    def write(path: Path) -> None:
        workbook = Workbook(write_only=True)
        sheet = workbook.create_sheet("Results")

        def cell(value):
            if isinstance(value, str):
                output = WriteOnlyCell(sheet, value=value)
                output.data_type = "s"
                return output
            return value

        sheet.append([cell(column.label) for column in result.columns])
        for row in result.rows:
            sheet.append([cell(row.get(column.key)) for column in result.columns])
        workbook.save(path)

    return create(title, "xlsx", write, **origin)


def download(key: str) -> tuple[str, str, Path]:
    """Resolve an available export on disk."""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT filename, format, file_path FROM exports WHERE id = ?", [key]
        ).fetchone()
    if not row:
        raise LookupError("Export not found.")
    path = _file(row[2])
    if not path.is_file():
        raise LookupError("The generated file is unavailable.")
    return row[0], row[1], path


def delete(ids: list[str]) -> None:
    """Remove generated files and their library entries as one selection."""
    with get_connection() as conn:
        rows = conn.execute(
            "DELETE FROM exports WHERE list_contains(?, id) RETURNING file_path", [ids]
        ).fetchall()
    for (path,) in rows:
        try:
            _file(path).unlink(missing_ok=True)
        except (LookupError, OSError) as exc:
            get_logger().warning("Export storage cleanup failed: %s", type(exc).__name__)


def rename(key: str, title: str) -> ExportResponse:
    """Rename a generated file while keeping its stable storage key."""
    with get_connection() as conn:
        row = conn.execute("SELECT format FROM exports WHERE id = ?", [key]).fetchone()
        if not row:
            raise LookupError("Export not found.")
        conn.execute(
            "UPDATE exports SET title = ?, filename = ? WHERE id = ?",
            [title.strip(), _filename(title.strip(), row[0]), key],
        )
        row = conn.execute(_EXPORTS + " WHERE e.id = ?", [key]).fetchone()
        if not row:
            raise LookupError("Export not found.")
        return _response(row)
