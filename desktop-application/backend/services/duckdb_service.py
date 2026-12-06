"""Module containing duckdb_service functionality."""

import threading

import duckdb

from dependencies import current_username
from services.logging_service import get_logger
from services.storage_service import get_user_db_path

_conns: dict[str, duckdb.DuckDBPyConnection] = {}
_conn_lock = threading.Lock()


def get_connection() -> duckdb.DuckDBPyConnection:
    """Execute the get_connection operation."""
    username = current_username.get("default")
    safe_username = "".join(c for c in username if c.isalnum() or c in ("_", "-")) or "default"

    db_path = str(get_user_db_path(safe_username))

    with _conn_lock:
        if db_path not in _conns:
            conn = duckdb.connect(db_path, config={"enable_external_access": "false"})
            conn.execute("SET lock_configuration = true")
            init_schema(conn)
            _conns[db_path] = conn

        return _conns[db_path].cursor()


def close_connection(username: str) -> None:
    """Close and remove a user's DuckDB connection (needed before deleting the file)."""
    safe_username = "".join(c for c in username if c.isalnum() or c in ("_", "-")) or "default"
    db_path = str(get_user_db_path(safe_username))
    conn = _conns.pop(db_path, None)
    if conn:
        try:
            conn.close()
        except Exception as exc:
            get_logger().warning("Could not close a user database: %s", type(exc).__name__)


def init_schema(conn: duckdb.DuckDBPyConnection) -> None:
    """Create all tables in a single pass. Safe for fresh databases only."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS excel_files (
            id VARCHAR PRIMARY KEY,
            original_filename VARCHAR NOT NULL,
            stored_path VARCHAR NOT NULL,
            uploaded_at TIMESTAMP NOT NULL,
            num_sheets INTEGER NOT NULL DEFAULT 1,
            file_size_bytes BIGINT NOT NULL DEFAULT 0,
            status VARCHAR NOT NULL DEFAULT 'completed',
            error_message VARCHAR,
            row_count INTEGER,
            column_count INTEGER,
            updated_at TIMESTAMP,
            converted_from VARCHAR UNIQUE
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS excel_sheets (
            id VARCHAR PRIMARY KEY,
            excel_file_id VARCHAR NOT NULL,
            sheet_name VARCHAR NOT NULL,
            table_name VARCHAR NOT NULL,
            row_count INTEGER NOT NULL DEFAULT 0,
            col_count INTEGER NOT NULL DEFAULT 0,
            imported_at TIMESTAMP NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS chat_sessions (
            id VARCHAR PRIMARY KEY,
            title VARCHAR NOT NULL,
            created_at TIMESTAMP NOT NULL,
            updated_at TIMESTAMP NOT NULL,
            is_favorite BOOLEAN DEFAULT false,
            title_state VARCHAR DEFAULT 'fixed',
            context_summary_json VARCHAR,
            last_context_json VARCHAR
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS chat_messages (
            id VARCHAR PRIMARY KEY,
            session_id VARCHAR NOT NULL,
            role VARCHAR NOT NULL,
            content VARCHAR NOT NULL,
            created_at TIMESTAMP NOT NULL,
            sql_generated VARCHAR,
            sql_execution_ms INTEGER,
            llm_generation_ms INTEGER,
            token_count_input INTEGER,
            token_count_output INTEGER,
            confidence_score INTEGER,
            result_row_count INTEGER,
            feedback VARCHAR,
            feedback_reason VARCHAR,
            parent_user_message_id VARCHAR,
            result_data_json VARCHAR,
            version INTEGER DEFAULT 1,
            followups_json VARCHAR,
            source_sheet_ids VARCHAR[] NOT NULL DEFAULT [],
            context_usage_json VARCHAR,
            sql_gen_ms INTEGER,
            summary_gen_ms INTEGER,
            total_ms INTEGER,
            model_name VARCHAR,
            chart_url VARCHAR
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS saved_queries (
            id VARCHAR PRIMARY KEY,
            label VARCHAR NOT NULL,
            nl_query VARCHAR NOT NULL,
            sql_query VARCHAR NOT NULL,
            source_sheet_ids VARCHAR[] NOT NULL,
            created_at TIMESTAMP NOT NULL,
            last_used_at TIMESTAMP NOT NULL,
            use_count INTEGER DEFAULT 0,
            is_favorite BOOLEAN DEFAULT false
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS exports (
            id VARCHAR PRIMARY KEY,
            filename VARCHAR NOT NULL,
            format VARCHAR NOT NULL,
            file_path VARCHAR NOT NULL,
            file_size_bytes BIGINT NOT NULL,
            created_at TIMESTAMP NOT NULL,
            source_session_id VARCHAR,
            source_message_id VARCHAR,
            source_query_id VARCHAR,
            title VARCHAR NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY,
            settings_json VARCHAR NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS source_versions (
            id VARCHAR PRIMARY KEY,
            excel_file_id VARCHAR NOT NULL,
            version INTEGER NOT NULL,
            operation VARCHAR NOT NULL,
            created_at TIMESTAMP NOT NULL,
            path VARCHAR NOT NULL,
            digest VARCHAR NOT NULL,
            restored_from INTEGER,
            UNIQUE (excel_file_id, version)
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS dashboards (
            id VARCHAR PRIMARY KEY,
            title VARCHAR NOT NULL,
            created_at TIMESTAMP NOT NULL
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS dashboard_widgets (
            id VARCHAR PRIMARY KEY,
            dashboard_id VARCHAR NOT NULL,
            title VARCHAR NOT NULL,
            kind VARCHAR NOT NULL,
            x VARCHAR,
            y VARCHAR,
            chart_type VARCHAR NOT NULL,
            sql_query VARCHAR NOT NULL,
            source_sheet_ids VARCHAR[] NOT NULL,
            position INTEGER NOT NULL,
            result_json VARCHAR,
            refreshed_at TIMESTAMP,
            error VARCHAR
        )
    """)
