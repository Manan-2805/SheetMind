"""Verify stored chat sources with synthetic imported sheet metadata."""

import os
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from models.chat_models import (
    _query_scope,
    create_message,
    create_session,
    edit_user_message,
    get_messages,
    regenerate_response,
)
from models.chat_source_models import get_chat_sources, set_chat_sources
from services.duckdb_service import close_connection, get_connection
from services.sql_guard import run_user_query


class WorkspaceSourceTests(IsolatedAsyncioTestCase):
    """Verify explicit source choices and SQL scoping."""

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

    def test_only_explicit_sheets_are_available(self):
        """Keep empty selections empty and reject unavailable sheets."""
        _, tables = _query_scope(self.conn, ["orders"])
        self.assertEqual(tables, {"file_orders"})
        _, tables = _query_scope(self.conn, [])
        self.assertEqual(tables, set())
        with self.assertRaisesRegex(ValueError, "no longer available"):
            _query_scope(self.conn, ["missing"])

    def test_guard_enforces_selection(self):
        """Keep an unselected imported table outside the active chat scope."""
        with self.assertRaisesRegex(ValueError, "selected"):
            run_user_query(
                self.conn, "SELECT * FROM file_returns", 10, allowed_tables={"file_orders"}
            )

    async def test_hash_text_and_retry_preserve_original_selection(self):
        """Treat a hash as text and recover the captured scope after changing Sources."""
        chat = create_session(source_sheet_ids=["orders"])
        with patch("models.chat_models.generate_sql", return_value={"message": "Done"}) as generate:
            first = await create_message(chat.id, "Check #returns.xlsx", ["orders"])
            self.assertEqual(first.source_sheet_ids, ["orders"])
            prompt = str(generate.await_args.args[0])
            self.assertIn("Check #returns.xlsx", prompt)
            self.assertIn("DuckDB Table Name: file_orders", prompt)
            self.assertNotIn("DuckDB Table Name: file_returns", prompt)
            set_chat_sources(chat.id, ["returns"])
            again = await regenerate_response(chat.id, first.parent_user_message_id)
            self.assertEqual(again.source_sheet_ids, ["orders"])
            self.assertEqual(get_messages(chat.id)[0].content, "Check #returns.xlsx")
            self.assertEqual(get_messages(chat.id)[0].source_sheet_ids, ["orders"])
            edited = await edit_user_message(
                chat.id, first.parent_user_message_id, "Check # inventory", ["returns"]
            )
            self.assertEqual(edited.source_sheet_ids, ["returns"])
            self.conn.execute("DELETE FROM excel_sheets WHERE id = 'returns'")
            with self.assertRaisesRegex(ValueError, "no longer available"):
                await regenerate_response(chat.id, first.parent_user_message_id)
