"""Verify chat starters, preemption, and first-turn titles without provider calls."""

import asyncio
import os
from collections import OrderedDict
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from models.chat_models import create_message, create_session, get_sessions, update_session
from models.settings_models import merge_settings
from schemas.chat_schemas import ChatSuggestion
from schemas.settings_schemas import UpdateSettingsRequest
from services.chat_suggestions import get_suggestions, prioritize_chat
from services.duckdb_service import close_connection, get_connection


class ChatStartupTests(IsolatedAsyncioTestCase):
    """Use a synthetic local worksheet and deterministic provider responses."""

    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=directory))
        self.addCleanup(close_connection, "default")
        with get_connection() as conn:
            conn.execute(
                "CREATE TABLE file_sales AS SELECT * FROM (VALUES ('North', 3), ('South', 9), ('North', 5), ('South', 13)) t(region,quantity)"
            )
            conn.execute("COMMENT ON COLUMN file_sales.quantity IS 'Units shipped'")
            conn.execute(
                "INSERT INTO excel_files (id, original_filename, stored_path, uploaded_at) VALUES ('demo', 'Sales.xlsx', 'unused', now())"
            )
            conn.execute(
                "INSERT INTO excel_sheets (id, excel_file_id, sheet_name, table_name, imported_at, row_count) VALUES ('sheet-demo', 'demo', 'Orders', 'file_sales', now(), 4)"
            )

    async def test_schema_fallback_and_cached_scope(self):
        """Generate only for selected sheets and reuse a valid cached model pool."""
        self.assertFalse((await get_suggestions([], False)).suggestions)
        initial = await get_suggestions(["sheet-demo"], False)
        self.assertTrue(any("quantity" in item.text for item in initial.suggestions))
        self.assertFalse(initial.needs_refresh)
        merge_settings(
            UpdateSettingsRequest(
                llm_provider="openai",
                openai={"model": "fixture", "api_key": "test-only"},
                allow_hosted_suggestions=True,
            )
        )
        generated = ChatSuggestion(text="Compare quantities by region", sheet_ids=["sheet-demo"])
        with patch("services.chat_suggestions._generate", return_value=[generated]) as generate:
            ready = await get_suggestions(["sheet-demo"], True)
            again = await get_suggestions(["sheet-demo"], True)
            self.assertEqual(ready.suggestions, again.suggestions)
            self.assertEqual(ready.suggestions[0], generated)
            self.assertIn("Units shipped", str(generate.await_args.args[1]))
            generate.assert_awaited_once()

    async def test_interactive_work_cancels_model_suggestions(self):
        """An interactive chat can start while a starter request is awaiting the model."""
        merge_settings(
            UpdateSettingsRequest(
                llm_provider="openai",
                openai={"model": "fixture", "api_key": "test-only"},
                allow_hosted_suggestions=True,
            )
        )
        started = asyncio.Event()
        stopped = asyncio.Event()

        async def wait_for_model(*_args):
            started.set()
            try:
                await asyncio.Future()
            finally:
                stopped.set()

        with patch("services.chat_suggestions._generate", side_effect=wait_for_model):
            pending = asyncio.create_task(get_suggestions(["sheet-demo"], True))
            await asyncio.wait_for(started.wait(), 1)
            with prioritize_chat():
                await asyncio.wait_for(stopped.wait(), 1)
                self.assertTrue((await pending).suggestions)

    async def test_first_answer_names_once_and_manual_rename_wins(self):
        """Reuse the first answer for the title and protect manually named chats."""
        session = create_session()
        manual = create_session()

        async def generated(prompt):
            if "Original manual question" in prompt[-1]["content"]:
                update_session(manual.id, title="My own name")
            return {"message": "Answered", "title": "Sales by Region"}

        with patch("models.chat_models.generate_sql", side_effect=generated) as model:
            answer = await create_message(session.id, "Show sales by each region", [])
            self.assertEqual(answer.session_title, "Sales by Region")
            await create_message(session.id, "Another question", [])
            await create_message(manual.id, "Original manual question", [])
            self.assertIn("title field", model.await_args_list[0].args[0][0]["content"])
            self.assertNotIn("title field", model.await_args_list[1].args[0][0]["content"])
        self.assertEqual(
            {item.id: item.title for item in get_sessions()},
            {session.id: "Sales by Region", manual.id: "My own name"},
        )

    async def test_offline_model_is_not_called_again_on_immediate_navigation(self):
        """Back off failed background calls while leaving schema suggestions available."""
        self.enterContext(patch("services.chat_suggestions._attempts", OrderedDict()))
        merge_settings(
            UpdateSettingsRequest(
                llm_provider="openai",
                openai={"model": "fixture", "api_key": "test-only"},
                allow_hosted_suggestions=True,
            )
        )
        with patch("services.chat_suggestions._generate", side_effect=TimeoutError) as generate:
            self.assertTrue((await get_suggestions(["sheet-demo"], True)).suggestions)
            fallback = await get_suggestions(["sheet-demo"], True)
            self.assertTrue(fallback.suggestions)
            self.assertFalse(fallback.needs_refresh)
            generate.assert_awaited_once()
