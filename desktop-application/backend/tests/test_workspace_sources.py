"""Verify stored chat sources with synthetic imported sheet metadata."""

import os
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from models.chat_models import _prepare_session_schema_context, create_session
from models.chat_source_models import get_chat_sources, set_chat_sources
from services.duckdb_service import close_connection, get_connection
from services.sql_guard import run_user_query


class WorkspaceSourceTests(TestCase):
    """Verify explicit source choices, transient references and SQL scoping."""

    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=directory))
        self.addCleanup(close_connection, "default")
        self.conn = self.enterContext(get_connection())
        for name in ("orders", "returns"):
            self.conn.execute(
                "INSERT INTO excel_files (id, original_filename, stored_path, uploaded_at, status) "
                "VALUES (?, ?, 'test', CURRENT_TIMESTAMP, 'completed')",
                [name, f"{name}.xlsx"],
            )
            self.conn.execute(
                "INSERT INTO excel_sheets (id, excel_file_id, sheet_name, table_name, imported_at) "
                "VALUES (?, ?, 'Sheet', ?, CURRENT_TIMESTAMP)",
                [name, name, f"file_{name}"],
            )
            self.conn.execute(f"CREATE TABLE file_{name} AS SELECT 1 AS value")

    def test_persists_empty_and_explicit_sources(self):
        """Store empty and nonempty selections independently per chat."""
        first = create_session(source_sheet_ids=["orders"])
        second = create_session(source_sheet_ids=[])
        self.assertEqual(get_chat_sources(first.id), ["orders"])
        self.assertEqual(get_chat_sources(second.id), [])
        self.assertEqual(set_chat_sources(first.id, ["returns"]), ["returns"])
        self.assertEqual(get_chat_sources(first.id), ["returns"])

    def test_temporary_reference_does_not_carry_to_next_turn(self):
        """Use selected sheets plus only the current message references."""
        session = create_session(source_sheet_ids=["orders"])
        history = [
            {"referenced_files": ["returns.xlsx"], "sql_generated": "SELECT * FROM file_returns"}
        ]
        _, _, tables = _prepare_session_schema_context(
            self.conn, [], "Continue", history, session.id
        )
        self.assertEqual(tables, {"file_orders"})
        _, _, tables = _prepare_session_schema_context(
            self.conn, ["returns.xlsx"], "Check returns", history, session.id
        )
        self.assertEqual(tables, {"file_orders", "file_returns"})
        self.assertEqual(get_chat_sources(session.id), ["orders"])

    def test_guard_enforces_selection(self):
        """Keep an unselected imported table outside the active chat scope."""
        with self.assertRaisesRegex(ValueError, "selected"):
            run_user_query(
                self.conn, "SELECT * FROM file_returns", 10, allowed_tables={"file_orders"}
            )
