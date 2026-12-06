"""Store and resolve explicitly selected worksheet IDs."""

import json
from threading import Lock

from services.duckdb_service import get_connection

CHAT_SOURCES_SETTINGS_ID = 2
chat_sources_lock = Lock()


def _imported_sheets(conn, sheet_ids: list[str] | None = None) -> list[tuple[str, str, str, str]]:
    return conn.execute(
        """
        SELECT s.id, f.original_filename, s.sheet_name, s.table_name
        FROM excel_sheets s
        JOIN excel_files f ON f.id = s.excel_file_id
        WHERE f.status = 'completed'
            AND (?::VARCHAR[] IS NULL OR list_contains(?::VARCHAR[], s.id))
        ORDER BY f.original_filename, s.sheet_name, s.id
        """,
        [sheet_ids, sheet_ids],
    ).fetchall()


def get_saved_sources(conn, session_id: str) -> list[str] | None:
    """Read an explicit selection, preserving the distinction between empty and unset."""
    path = "/" + session_id.replace("~", "~0").replace("/", "~1")
    row = conn.execute(
        "SELECT json_extract(settings_json, ?) FROM settings WHERE id = ?",
        [path, CHAT_SOURCES_SETTINGS_ID],
    ).fetchone()
    return json.loads(row[0]) if row and row[0] else None


def selected_tables(conn, sheet_ids: list[str]) -> list[dict[str, str]]:
    """Resolve ready sheets in the current user's database."""
    rows = _imported_sheets(conn, sheet_ids)
    if len(rows) != len(set(sheet_ids)):
        raise ValueError("A selected sheet is no longer available. Review the Sources selection.")
    return [
        {"filename": filename, "sheet_name": sheet, "table_name": table}
        for _, filename, sheet, table in rows
    ]


def _write_sources(conn, session_id: str, sheet_ids: list[str] | None) -> None:
    patch = json.dumps({session_id: sheet_ids})
    if sheet_ids is None:
        conn.execute(
            "UPDATE settings SET settings_json = json_merge_patch(settings_json, ?) WHERE id = ?",
            [patch, CHAT_SOURCES_SETTINGS_ID],
        )
        return
    conn.execute(
        """
        INSERT INTO settings (id, settings_json) VALUES (?, ?)
        ON CONFLICT (id) DO UPDATE
        SET settings_json = json_merge_patch(settings.settings_json, excluded.settings_json)
        """,
        [CHAT_SOURCES_SETTINGS_ID, patch],
    )


def get_chat_sources(session_id: str) -> list[str] | None:
    """Return the saved composer selection, including unavailable sheets."""
    with get_connection() as conn:
        if not conn.execute("SELECT 1 FROM chat_sessions WHERE id = ?", [session_id]).fetchone():
            raise LookupError("Chat session not found.")
        return get_saved_sources(conn, session_id) or []


def set_chat_sources(session_id: str, sheet_ids: list[str]) -> list[str] | None:
    """Replace a chat's source selection with the valid sheets still available."""
    with chat_sources_lock, get_connection() as conn:
        if not conn.execute("SELECT 1 FROM chat_sessions WHERE id = ?", [session_id]).fetchone():
            return None
        return store_chat_sources(conn, session_id, sheet_ids)


def store_chat_sources(conn, session_id: str, sheet_ids: list[str]) -> list[str]:
    """Validate sheet choices and write them through the caller's locked transaction."""
    resolved = list(dict.fromkeys(sheet_ids))
    selected_tables(conn, resolved)
    _write_sources(conn, session_id, resolved)
    return resolved


def remove_chat_sources(conn, session_id: str) -> None:
    """Remove source metadata when a chat is deleted."""
    _write_sources(conn, session_id, None)
