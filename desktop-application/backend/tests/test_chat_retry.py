"""Verify that retries recover the original chat turn."""

import os
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from models.chat_models import (
    create_message,
    create_session,
    edit_user_message,
    get_messages,
    regenerate_response,
)
from services.duckdb_service import close_connection
from services.llm_client import ProviderRequestError


class ChatRetryTests(IsolatedAsyncioTestCase):
    """Exercise a failed request and its retry with a fake model."""

    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=directory))
        self.addCleanup(close_connection, "default")

    async def test_same_message_id_recovers_the_original_question(self):
        """Keep one question after an upstream failure and a repeated request."""
        session = create_session()
        message_id = "msg-0123456789abcdef0123456789abcdef-u"
        with patch(
            "models.chat_models.generate_sql",
            side_effect=[ProviderRequestError("Temporary failure"), {"message": "Recovered"}],
        ) as generate:
            with self.assertRaises(ProviderRequestError):
                await create_message(
                    session.id, "Question", ["Orders.xlsx"], user_message_id=message_id
                )
            answer = await create_message(
                session.id, "Question", ["Orders.xlsx"], user_message_id=message_id
            )
            repeated = await create_message(
                session.id, "Question", ["Orders.xlsx"], user_message_id=message_id
            )
        self.assertEqual(generate.await_count, 2)
        self.assertEqual(answer.id, repeated.id)
        messages = get_messages(session.id)
        self.assertEqual([item.role for item in messages], ["user", "assistant"])
        self.assertEqual(messages[0].referenced_files, ["Orders.xlsx"])
        self.assertEqual(messages[1].parent_user_message_id, message_id)

    async def test_saved_sql_failure_can_be_retried(self):
        """Reload a failed SQL response and keep its original question when retrying."""
        session = create_session()
        invalid_sql = {"sql": "SELECT * FROM settings", "message": ""}
        with patch("models.chat_models.generate_sql", return_value=invalid_sql):
            failure = await create_message(session.id, "Count orders", ["Orders.xlsx"])
        question, saved_failure = get_messages(session.id)
        self.assertTrue(failure.is_error)
        self.assertTrue(saved_failure.is_error)

        with patch("models.chat_models.generate_sql", return_value={"message": "Recovered"}):
            answer = await regenerate_response(
                session.id, question.content, question.referenced_files, question.id
            )
        self.assertFalse(answer.is_error)
        self.assertEqual(answer.parent_user_message_id, question.id)
        self.assertEqual(sum(m.role == "user" for m in get_messages(session.id)), 1)

    async def test_failed_edit_preserves_question_id(self):
        """Keep the updated question available when the provider rejects an edit."""
        session = create_session()
        with patch("models.chat_models.generate_sql", return_value={"message": "Original answer"}):
            answer = await create_message(session.id, "Original question", [])
        message_id = answer.parent_user_message_id
        with (
            patch(
                "models.chat_models.generate_sql",
                side_effect=ProviderRequestError("Temporary failure"),
            ),
            self.assertRaises(ProviderRequestError),
        ):
            await edit_user_message(session.id, message_id, "Edited question", ["Orders.xlsx"])
        (question,) = get_messages(session.id)
        self.assertEqual(question.id, message_id)
        self.assertEqual(question.content, "Edited question")
        self.assertEqual(question.referenced_files, ["Orders.xlsx"])

        with patch("models.chat_models.generate_sql", return_value={"message": "Edited answer"}):
            recovered = await edit_user_message(
                session.id, message_id, question.content, question.referenced_files
            )
        self.assertEqual(recovered.parent_user_message_id, message_id)
