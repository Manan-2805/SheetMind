"""Module containing excel_editor_service functionality."""

import json
import os
import shutil
from collections.abc import Callable
from contextlib import closing, contextmanager, suppress
from copy import copy
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock

import duckdb
import pandas as pd
from openpyxl import load_workbook
from openpyxl.cell import MergedCell
from openpyxl.styles import PatternFill, Side

from dependencies import current_username
from schemas.excel_editor_schemas import (
    CellFormatting,
    ExcelEditorFile,
    HistoryRecord,
    SheetData,
)
from services.duckdb_service import get_connection
from services.excel_import_service import import_df_to_duckdb, now_utc, read_excel_frame
from services.excel_mutation_service import Formula
from services.excel_workbook_service import (
    AxisEdit,
    comparable,
    infer_origins,
    read_sheet,
    reshape,
    update_cell,
)
from services.file_versions import copy_snapshot, fingerprint, next_snapshot, version_path
from services.logging_service import get_logger
from services.storage_service import get_app_root, get_user_dir, is_valid_username


def get_available_files() -> list[ExcelEditorFile]:
    """Execute the get_available_files operation."""
    conn = get_connection()
    rows = conn.execute(
        """
        SELECT id, original_filename, num_sheets, file_size_bytes, uploaded_at, stored_path
        FROM excel_files
        WHERE status = 'completed' AND ends_with(lower(original_filename), '.xlsx')
        ORDER BY uploaded_at DESC
        """
    ).fetchall()

    return [
        ExcelEditorFile(
            fileId=row[0],
            filename=row[1],
            sheetCount=row[2] or 0,
            fileSizeBytes=row[3] or 0,
            uploadedAt=row[4],
        )
        for row in rows
    ]


def get_hex_color(color_obj) -> str | None:
    """Execute the get_hex_color operation."""
    if color_obj is None:
        return None
    try:
        if color_obj.type == "rgb" and color_obj.rgb:
            rgb_str = str(color_obj.rgb)
            if len(rgb_str) >= 6:
                return "#" + rgb_str[-6:]
        return None
    except Exception:
        return None


def extract_formatting_map(path: str) -> dict[str, dict]:
    """Execute the extract_formatting_map operation."""
    formatting_map = {}
    try:
        with closing(load_workbook(path, read_only=False, data_only=True)) as wb:
            for sheet_name in wb.sheetnames:
                ws = wb[sheet_name]
                max_r = min(ws.max_row, 1000)
                max_c = min(ws.max_column, 100)
                for r in range(2, max_r + 1):
                    r_idx = r - 2
                    for c in range(1, max_c + 1):
                        c_idx = c - 1
                        cell = ws.cell(row=r, column=c)
                        bold = cell.font.bold if cell.font else None
                        italic = cell.font.italic if cell.font else None
                        font_size = int(cell.font.size) if cell.font and cell.font.size else None
                        text_color = None
                        if cell.font and cell.font.color:
                            text_color = get_hex_color(cell.font.color)
                        bg_color = None
                        if (
                            cell.fill
                            and isinstance(cell.fill, PatternFill)
                            and cell.fill.fill_type not in (None, "none")
                        ):
                            bg_color = get_hex_color(cell.fill.fgColor)
                        border_top = (
                            cell.border.top.style is not None
                            if cell.border and cell.border.top
                            else None
                        )
                        border_bottom = (
                            cell.border.bottom.style is not None
                            if cell.border and cell.border.bottom
                            else None
                        )
                        border_left = (
                            cell.border.left.style is not None
                            if cell.border and cell.border.left
                            else None
                        )
                        border_right = (
                            cell.border.right.style is not None
                            if cell.border and cell.border.right
                            else None
                        )
                        align = None
                        if cell.alignment and cell.alignment.horizontal in (
                            "left",
                            "center",
                            "right",
                        ):
                            align = cell.alignment.horizontal
                        has_format = (
                            bold
                            or italic
                            or font_size
                            or text_color
                            or bg_color
                            or align
                            or border_top
                            or border_bottom
                            or border_left
                            or border_right
                        )
                        if has_format:
                            key = f"{sheet_name}:{r_idx}:{c_idx}"
                            fmt_dict = {}
                            if bold is not None:
                                fmt_dict["bold"] = bold
                            if italic is not None:
                                fmt_dict["italic"] = italic
                            if font_size is not None:
                                fmt_dict["fontSize"] = font_size
                            if text_color is not None:
                                fmt_dict["textColor"] = text_color
                            if bg_color is not None:
                                fmt_dict["bgColor"] = bg_color
                            if border_top is not None:
                                fmt_dict["borderTop"] = border_top
                            if border_bottom is not None:
                                fmt_dict["borderBottom"] = border_bottom
                            if border_left is not None:
                                fmt_dict["borderLeft"] = border_left
                            if border_right is not None:
                                fmt_dict["borderRight"] = border_right
                            if align is not None:
                                fmt_dict["align"] = align
                            formatting_map[key] = fmt_dict
    except Exception as e:
        get_logger().error("Error extracting formatting map: %s", e)
    return formatting_map


class EditorError(ValueError):
    """A workbook error with an HTTP status appropriate for API callers."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code


_FILE_LOCKS = tuple(RLock() for _ in range(32))


def workbook_lock(path: Path):
    """Serialize all in-process draft and saved workbook writes for this file."""
    return _FILE_LOCKS[hash(path) % len(_FILE_LOCKS)]


def _is_editable(filename: str, stored_path: str) -> bool:
    return Path(filename).suffix.lower() == Path(stored_path).suffix.lower() == ".xlsx"


def _editable_file(conn: duckdb.DuckDBPyConnection, file_id: str) -> tuple[str, Path]:
    row = conn.execute(
        "SELECT original_filename, stored_path FROM excel_files WHERE id = ?", [file_id]
    ).fetchone()
    if not row:
        raise EditorError(404, "File not found")
    filename, stored_path = row
    if not _is_editable(filename, stored_path):
        raise EditorError(400, "Only .xlsx files are editable")
    path = Path(stored_path).resolve()
    if not path.is_file():
        raise EditorError(404, "Workbook file not found")
    return filename, path


def _workbook_sheet(workbook, sheet_name: str):
    if sheet_name not in workbook.sheetnames:
        raise EditorError(404, "Sheet not found")
    return workbook[sheet_name]


def open_excel_file(file_id: str) -> dict:
    """Open an editable workbook and load the first sheet."""
    with get_connection() as conn:
        filename, path = _editable_file(conn, file_id)
        metadata = conn.execute(
            "SELECT sheet_name, row_count, col_count FROM excel_sheets WHERE excel_file_id = ?",
            [file_id],
        ).fetchall()
    with workbook_lock(path):
        return read_editor_workbook(file_id, filename, path, metadata)


def read_editor_workbook(file_id: str, filename: str, path: Path, metadata: list[tuple]) -> dict:
    """Read the first worksheet and retain lazy loading for other sheets."""
    counts = {name: (rows, columns) for name, rows, columns in metadata}
    with closing(load_workbook(path)) as workbook:
        first, *other_sheets = workbook.worksheets
        sheets = [read_sheet(first)]
        for sheet in other_sheets:
            row_count, column_count = counts.get(sheet.title, (0, 0))
            sheets.append(
                SheetData(sheetName=sheet.title, rowCount=row_count, colCount=column_count)
            )
    return {
        "fileId": file_id,
        "filename": filename,
        "sheets": sheets,
        "formattingMap": extract_formatting_map(str(path)),
    }


def open_excel_sheet(file_id: str, sheet_name: str) -> SheetData:
    """Read a workbook sheet with its stored values and formula locations."""
    with get_connection() as conn:
        _, path = _editable_file(conn, file_id)
    with workbook_lock(path), closing(load_workbook(path)) as workbook:
        return read_sheet(_workbook_sheet(workbook, sheet_name))


def get_workbook_download(file_id: str) -> tuple[str, Path]:
    """Find the saved workbook in the requesting profile."""
    with get_connection() as conn:
        _editable_file(conn, file_id)
        row = conn.execute(
            "SELECT id FROM source_versions WHERE excel_file_id = ? ORDER BY version DESC LIMIT 1",
            [file_id],
        ).fetchone()
        if not row:
            raise EditorError(404, "No published workbook version is available.")
        return get_file_version(conn, file_id, row[0])


def _sheet_values(data: SheetData) -> list[list]:
    positions = set(data.formulaCells or [])
    return [
        [
            Formula(value)
            if isinstance(value, str) and value.startswith("=") and f"{row}:{col}" in positions
            else value
            for col, value in enumerate(values)
        ]
        for row, values in enumerate(data.rows or [])
    ]


@contextmanager
def _temporary_workbook(path: Path):
    with NamedTemporaryFile(dir=path.parent, suffix=path.suffix, delete=False) as file:
        temporary = Path(file.name)
    try:
        yield temporary
    finally:
        temporary.unlink(missing_ok=True)


def _restore_saved_copy(backup: Path, saved: Path) -> None:
    with _temporary_workbook(saved) as rollback:
        shutil.copy2(backup, rollback)
        os.replace(rollback, saved)


def recover_pending_workbook_saves() -> None:
    """Repair interrupted publishes before the API is available after restart."""
    for marker in (get_app_root() / "users").glob("*/workbook-publishes/*.json"):
        username = marker.parents[1].name
        if not is_valid_username(username):
            continue
        token = current_username.set(username)
        try:
            saved_state = json.loads(marker.read_text(encoding="utf-8"))
            file_id = saved_state["file_id"]
            previous = version_path(saved_state["previous"])
            snapshot = version_path(saved_state["snapshot"])
            with get_connection() as conn:
                _, saved = _editable_file(conn, file_id)
                if not conn.execute(
                    "SELECT 1 FROM source_versions WHERE id = ? AND excel_file_id = ?",
                    [saved_state["version_id"], file_id],
                ).fetchone():
                    _restore_saved_copy(previous, saved)
                    snapshot.unlink(missing_ok=True)
            marker.unlink(missing_ok=True)
        except (EditorError, OSError, ValueError, KeyError, duckdb.Error) as exc:
            get_logger().warning("Could not recover a workbook publish: %s", type(exc).__name__)
        finally:
            current_username.reset(token)


def _publish(
    conn: duckdb.DuckDBPyConnection,
    file_id: str,
    path: Path,
    write: Callable[[Path], None],
    *,
    sheets: list[str],
    restored_from: int | None,
) -> None:
    previous = conn.execute(
        "SELECT version, path, digest FROM source_versions WHERE excel_file_id = ? "
        "ORDER BY version DESC LIMIT 1",
        [file_id],
    ).fetchone()
    if previous is None:
        raise EditorError(409, "The original file version is unavailable.")
    previous_number, previous_path, previous_digest = previous
    previous_path = version_path(previous_path)
    if not previous_path.is_file():
        raise EditorError(409, "The current archived file version is unavailable.")
    with _temporary_workbook(path) as staged:
        write(staged)
        digest = fingerprint(staged)
        if digest == previous_digest:
            return
        version_id, snapshot = next_snapshot(path)
        folder = get_user_dir() / "workbook-publishes"
        folder.mkdir(parents=True, exist_ok=True)
        marker = folder / f"{sha256(file_id.encode()).hexdigest()}.json"
        replaced = False
        try:
            with _temporary_workbook(marker) as marker_stage:
                marker_stage.write_text(
                    json.dumps(
                        {
                            "file_id": file_id,
                            "previous": str(previous_path),
                            "snapshot": str(snapshot),
                            "version_id": version_id,
                        }
                    ),
                    encoding="utf-8",
                )
                with marker_stage.open("r+b") as marker_file:
                    os.fsync(marker_file.fileno())
                os.replace(marker_stage, marker)
            copy_snapshot(staged, snapshot)
            conn.begin()
            for name in sheets:
                refresh_duckdb_sheet(conn, file_id, name, staged)
            updated = now_utc()
            conn.execute(
                "INSERT INTO source_versions VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    version_id,
                    file_id,
                    previous_number + 1,
                    "restore" if restored_from else "save",
                    updated,
                    str(snapshot),
                    digest,
                    restored_from,
                ],
            )
            conn.execute(
                """UPDATE excel_files SET file_size_bytes = ?, updated_at = ?,
                    row_count = (SELECT sum(row_count) FROM excel_sheets WHERE excel_file_id = ?),
                    column_count = (SELECT max(col_count) FROM excel_sheets WHERE excel_file_id = ?)
                    WHERE id = ?""",
                [staged.stat().st_size, updated, file_id, file_id, file_id],
            )
            os.replace(staged, path)
            replaced = True
            conn.commit()
        except Exception:
            with suppress(duckdb.TransactionException):
                conn.rollback()
            if replaced:
                _restore_saved_copy(previous_path, path)
            snapshot.unlink(missing_ok=True)
            marker.unlink(missing_ok=True)
            raise
        try:
            marker.unlink(missing_ok=True)
        except OSError as exc:
            get_logger().warning(
                "Could not remove the workbook publication journal: %s", type(exc).__name__
            )


def write_mutation(sheet, original, updated, diffs) -> int:
    """Apply a validated worksheet plan while preserving surviving cell metadata."""
    columns = list(original.columns)
    old_cols = {column: index for index, column in enumerate(columns, 1)}
    col_origins = [old_cols.get(name) for name in updated.attrs["column_origins"].values()]
    row_origins = [1, *(row + 2 if row < len(original) else None for row in updated.index)]
    reshape(sheet, AxisEdit(len(original) + 1, row_origins), AxisEdit(len(columns), col_origins))
    for col, (name, origin) in enumerate(zip(updated.columns, col_origins, strict=True), 1):
        if origin is None:
            update_cell(sheet, 1, col, name)
    for row_index, values in enumerate(updated.itertuples(index=False, name=None), 2):
        for col_index, value in enumerate(values, 1):
            update_cell(sheet, row_index, col_index, value)
    return len({row["rowIndex"] for row in diffs})


def apply_cell_formatting(cell, fmt: CellFormatting):
    """Execute the apply_cell_formatting operation."""
    if isinstance(cell, MergedCell):
        return
    font = copy(cell.font)
    for prop, update in (("bold", fmt.bold), ("italic", fmt.italic), ("size", fmt.fontSize)):
        if update is not None:
            setattr(font, prop, update)
    if fmt.textColor and fmt.textColor.lower() != (get_hex_color(font.color) or "").lower():
        font.color = fmt.textColor.lstrip("#")
    if font != cell.font:
        cell.font = font
    if fmt.bgColor and fmt.bgColor.lower() != (get_hex_color(cell.fill.fgColor) or "").lower():
        cell.fill = PatternFill(fill_type="solid", fgColor=fmt.bgColor.lstrip("#"))
    border = copy(cell.border)
    for prop, update in (
        ("top", fmt.borderTop),
        ("bottom", fmt.borderBottom),
        ("left", fmt.borderLeft),
        ("right", fmt.borderRight),
    ):
        if update is None:
            continue
        current = getattr(border, prop)
        if update != bool(current and current.style):
            setattr(border, prop, Side(style="thin") if update else None)
    if border != cell.border:
        cell.border = border
    if fmt.align and fmt.align != cell.alignment.horizontal:
        alignment = copy(cell.alignment)
        alignment.horizontal = fmt.align
        cell.alignment = alignment


def write_manual_changes(
    workbook, sheets: list[SheetData], formatting_map: dict[str, CellFormatting]
) -> list[str]:
    """Copy validated grid snapshots into a workbook and return changed sheet names."""
    modified = []
    for data in sheets:
        if data.columns is None or data.rows is None:
            continue
        if any(len(row) != len(data.columns) for row in data.rows):
            raise EditorError(400, "Every row must match the worksheet columns")
        sheet = _workbook_sheet(workbook, data.sheetName)
        original = read_sheet(sheet)
        values = _sheet_values(data)
        rows = [tuple(map(comparable, row)) for row in original.rows or []]
        incoming = [tuple(map(comparable, row)) for row in values]
        old_columns = original.columns or []
        if (
            rows == incoming
            and old_columns == data.columns
            and (data.formulaCells or []) == (original.formulaCells or [])
        ):
            continue
        try:
            row_origins = infer_origins(rows, incoming, 2)
        except TypeError as exc:
            raise EditorError(400, "Unsupported worksheet cell value") from exc
        column_origins = infer_origins(old_columns, data.columns, 1)
        reshape(
            sheet,
            AxisEdit(original.rowCount + 1, [1, *row_origins]),
            AxisEdit(original.colCount, column_origins),
        )
        for col, (name, old) in enumerate(zip(data.columns, column_origins, strict=True), 1):
            if old is None or name != old_columns[old - 1]:
                update_cell(sheet, 1, col, name)
        for row, cells in enumerate(values, 2):
            for col, value in enumerate(cells, 1):
                update_cell(sheet, row, col, value)
        modified.append(data.sheetName)

    for key, formatting in formatting_map.items():
        sheet_name, row, col = key.rsplit(":", 2)
        sheet = _workbook_sheet(workbook, sheet_name)
        cell = sheet.cell(int(row) + 2, int(col) + 1)
        before = copy(cell._style)
        apply_cell_formatting(cell, formatting)
        if before != cell._style and sheet_name not in modified:
            modified.append(sheet_name)

    return modified


def refresh_duckdb_sheet(
    conn: duckdb.DuckDBPyConnection, file_id: str, sheet_name: str, file_path: Path
):
    """Execute the refresh_duckdb_sheet operation."""
    # Get table name
    row = conn.execute(
        "SELECT table_name FROM excel_sheets WHERE excel_file_id = ? AND sheet_name = ?",
        [file_id, sheet_name],
    ).fetchone()

    if not row:
        return

    table_name = row[0]

    # Import evaluated values (data_only=True)
    with pd.ExcelFile(file_path, engine="openpyxl") as workbook:
        df = read_excel_frame(workbook, sheet_name)
    import_df_to_duckdb(conn, df, table_name)

    # Update row/col count in excel_sheets
    conn.execute(
        "UPDATE excel_sheets SET row_count = ?, col_count = ?, imported_at = ? WHERE excel_file_id = ? AND sheet_name = ?",
        [len(df), len(df.columns), now_utc(), file_id, sheet_name],
    )


def get_file_versions(file_id: str) -> list[HistoryRecord]:
    """Return available versions, newest first."""
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT id, version, operation, created_at, restored_from
               FROM source_versions WHERE excel_file_id = ? ORDER BY version DESC""",
            [file_id],
        ).fetchall()
    return [
        HistoryRecord(
            id=row[0],
            version=row[1],
            operation=row[2],
            createdAt=row[3],
            restoredFrom=row[4],
            current=index == 0,
        )
        for index, row in enumerate(rows)
    ]


def get_file_version(conn, file_id: str, version_id: str | None = None) -> tuple[str, Path]:
    """Resolve a selected snapshot, or the original import if none was selected."""
    row = conn.execute(
        """SELECT f.original_filename, v.path FROM source_versions v
           JOIN excel_files f ON f.id = v.excel_file_id
           WHERE f.id = ? AND ((? IS NULL AND v.version = 1) OR v.id = ?)""",
        [file_id, version_id, version_id],
    ).fetchone()
    if not row:
        raise EditorError(404, "The requested file version is unavailable.")
    path = version_path(row[1])
    if not path.is_file():
        raise EditorError(404, "The stored file for this version is unavailable.")
    return row[0], path
