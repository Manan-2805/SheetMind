"""Exercise bounded chat pages, global search, and prompt budgeting."""

import os
from datetime import UTC, datetime, timedelta
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from dependencies import current_username
from models.chat_history_models import get_message_page, search_history
from models.chat_models import _get_recent_turns, create_session
from services.chat_context import make_prompt
from services.duckdb_service import close_connection, get_connection


class ChatHistoryTests(TestCase):
    """Use separate disposable profiles and more questions than a page can hold."""

    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=directory))
        self.addCleanup(close_connection, "default")
        self.session = create_session("Quarterly review")
        clock = datetime(2025, 1, 1, tzinfo=UTC)
        with get_connection() as conn:
            conn.executemany(
                "INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)",
                [
                    (
                        f"question-{i:02}",
                        self.session.id,
                        f"Shipped orders {i} percent %",
                        clock + timedelta(minutes=i),
                    )
                    for i in range(40)
                ],
            )
            conn.execute(
                "INSERT INTO chat_messages (id, session_id, role, content, created_at, parent_user_message_id, version) "
                "VALUES ('old-reply', ?, 'assistant', 'Revised answer', ?, 'question-10', 2)",
                [self.session.id, clock + timedelta(hours=3)],
            )

    def test_cursor_pages_and_focus_keep_reply_versions_with_their_question(self):
        """A late regeneration stays with the earlier question and pages have no overlap."""
        latest = get_message_page(self.session.id, 8, None, None)
        self.assertEqual(len(latest.messages), 8)
        self.assertEqual(latest.previous_cursor, "question-32")
        self.assertEqual(len(latest.questions), 40)
        older = get_message_page(self.session.id, 8, latest.previous_cursor, None)
        self.assertEqual(len(older.messages), 8)
        self.assertFalse({m.id for m in latest.messages} & {m.id for m in older.messages})
        focused = get_message_page(self.session.id, 8, None, "question-10")
        self.assertTrue(focused.has_newer)
        self.assertEqual(focused.messages[-1].id, "old-reply")

    def test_boundaries_count_complete_turns(self):
        """Check 0 through long histories without fetching full conversations."""
        for count in (0, 1, 8, 9, 16, 17, 128):
            with self.subTest(count=count):
                session = create_session(f"History {count}")
                with get_connection() as conn:
                    conn.execute(
                        """INSERT INTO chat_messages (id, session_id, role, content, created_at, parent_user_message_id)
                           SELECT ? || role || i, ?, role, role,
                               TIMESTAMP '2025-01-01' + i * INTERVAL '1 minute'
                                + CASE WHEN role = 'assistant' THEN INTERVAL '1 second' ELSE INTERVAL '0 seconds' END,
                               CASE WHEN role = 'assistant' THEN ? || 'user' || i END
                           FROM range(?) t(i), (VALUES ('user'), ('assistant')) r(role)""",
                        [session.id, session.id, session.id, count],
                    )
                page = get_message_page(session.id, 8, None, None)
                self.assertEqual(len(page.questions), count)
                seen = set()
                while True:
                    roots = {message.id for message in page.messages if message.role == "user"}
                    self.assertTrue(
                        all(
                            message.parent_user_message_id in roots
                            for message in page.messages
                            if message.role == "assistant"
                        )
                    )
                    self.assertFalse(seen.intersection(roots))
                    self.assertLessEqual(len(roots), 8)
                    seen.update(roots)
                    if not page.previous_cursor:
                        break
                    self.assertEqual(len(roots), 8)
                    page = get_message_page(session.id, 8, page.previous_cursor, None)
                    self.assertEqual(page.questions, [])
                self.assertEqual(len(seen), count)

    def test_search_contains_literal_text_and_is_user_scoped(self):
        """Search titles and questions without wildcard matching or cross-profile leaks."""
        self.assertEqual(search_history("QUARTER").conversations[0].id, self.session.id)
        self.assertEqual(len(search_history("%").questions), 40)
        self.assertEqual(search_history("orders 10").questions[0].title, "Quarterly review")
        token = current_username.set("OtherHistory")
        try:
            self.assertEqual(search_history("Shipped").questions, [])
            with self.assertRaises(LookupError):
                get_message_page(self.session.id, 8, None, "question-10")
        finally:
            close_connection("OtherHistory")
            current_username.reset(token)

    def test_context_preserves_fixed_sections_and_compacts_without_deleting(self):
        """Retain recent turns and reuse compacted context without modifying history."""
        turns = [
            {
                "user_message": f"Decision {index}: " + "Keep category details. " * 20,
                "bot_message": "Answered",
            }
            for index in range(8)
        ]
        plan = make_prompt("Next", "file_example", turns, 800, instructions="Use short answers.")
        self.assertTrue(plan.usage.compacted)
        self.assertFalse(plan.usage.over_budget)
        self.assertLessEqual(plan.usage.estimated_input_tokens, 800)
        self.assertIn("Decision 7", str(plan.messages))
        self.assertIn("Use short answers", str(plan.messages))
        self.assertIn("file_example", str(plan.messages))
        oversized = make_prompt("Next", "fields " * 600, turns, 700)
        self.assertTrue(oversized.usage.over_budget)
        self.assertIn("fields " * 600, str(oversized.messages))

    def test_compaction_recovers_early_decisions_in_long_history(self):
        """Keep an early instruction and disclose details skipped outside the bounded summary."""
        with get_connection() as conn:
            conn.execute(
                """
                INSERT INTO chat_messages (id, session_id, role, content, created_at)
                SELECT 'earlier-' || i, ?, 'user',
                       CASE WHEN i = 0 THEN 'Always use fiscal year 2023 for the baseline'
                            ELSE 'Earlier question ' || i END,
                       TIMESTAMP '2024-01-01' + i * INTERVAL '1 minute'
                FROM range(60) t(i)
                """,
                [self.session.id],
            )
            turns = _get_recent_turns(conn, self.session.id)
        plan = make_prompt("Use the established baseline", "", turns, 1000)
        self.assertTrue(plan.usage.compacted)
        self.assertTrue(plan.usage.history_omitted)
        self.assertIn("Always use fiscal year 2023", str(plan.messages))
        self.assertIn("Shipped orders 39", str(plan.messages))
        self.assertLessEqual(plan.usage.estimated_input_tokens, 1000)
