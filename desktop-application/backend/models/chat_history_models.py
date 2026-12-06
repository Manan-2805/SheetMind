"""Read bounded conversation windows and search the current user's history."""

from models.chat_models import get_messages
from schemas.chat_schemas import (
    ChatContextUsage,
    ChatMessagePage,
    ChatQuestionMatch,
    ChatQuestionPreview,
    ChatSearchResponse,
    ChatSessionResponse,
)
from services.duckdb_service import get_connection

# A reply with a valid user parent travels with its question regardless of when it was regenerated.
_TURN_ROOTS = """
    SELECT m.id, m.created_at FROM chat_messages m
    WHERE m.session_id = ? AND (m.role = 'user' OR NOT EXISTS (
        SELECT 1 FROM chat_messages parent
        WHERE parent.id = m.parent_user_message_id
          AND parent.session_id = m.session_id AND parent.role = 'user'
    ))
"""


def get_message_page(
    session_id: str, limit: int, before: str | None, focus: str | None
) -> ChatMessagePage:
    """Fetch the latest turns, one older page, or a window containing a searched question."""
    with get_connection() as conn:
        session = conn.execute(
            "SELECT last_context_json FROM chat_sessions WHERE id = ?", [session_id]
        ).fetchone()
        if session is None:
            raise LookupError("Chat session not found.")
        bound = before or focus
        if bound:
            anchor = conn.execute(
                "SELECT created_at, id FROM chat_messages WHERE session_id = ? AND id = ?",
                [session_id, bound],
            ).fetchone()
            if anchor is None:
                raise LookupError("That message is no longer in this conversation.")
        else:
            anchor = None
        rows = conn.execute(
            f"""WITH roots AS ({_TURN_ROOTS})
                SELECT id, created_at FROM roots
                WHERE NOT ? OR (created_at, id) < (?, ?) OR (? AND id = ?)
                ORDER BY created_at DESC, id DESC LIMIT ?""",
            [session_id, bool(anchor), *(anchor or (None, None)), bool(focus), bound, limit + 1],
        ).fetchall()
        newer = bool(
            focus
            and conn.execute(
                "SELECT 1 FROM chat_messages WHERE session_id = ? AND role = 'user' AND (created_at, id) > (?, ?) LIMIT 1",
                [session_id, *anchor],
            ).fetchone()
        )
        page = rows[:limit]
        messages = get_messages(session_id, [row[0] for row in page], conn=conn)
        questions = []
        last_usage = None
        if before is None:
            questions = [
                ChatQuestionPreview(id=message_id, content=content, created_at=date)
                for message_id, content, date in conn.execute(
                    """SELECT id, left(content, 160), created_at FROM chat_messages
                    WHERE session_id = ? AND role = 'user' ORDER BY created_at, id""",
                    [session_id],
                ).fetchall()
            ]
            if session[0]:
                last_usage = ChatContextUsage.model_validate_json(session[0])
    return ChatMessagePage(
        messages=messages,
        previous_cursor=page[-1][0] if len(rows) > limit else None,
        questions=questions,
        last_context=last_usage,
        has_newer=newer,
    )


def search_history(query: str) -> ChatSearchResponse:
    """Find a literal case-insensitive fragment in titles and stored user questions."""
    if not query.strip():
        return ChatSearchResponse(conversations=[], questions=[])
    query = query.strip()
    with get_connection() as conn:
        titles = conn.execute(
            """SELECT id, title, created_at, updated_at, is_favorite,
                      (SELECT count(*) FROM chat_messages m WHERE m.session_id = s.id)
               FROM chat_sessions s WHERE strpos(lower(title), lower(?)) > 0
               ORDER BY updated_at DESC, id LIMIT 30""",
            [query],
        ).fetchall()
        questions = conn.execute(
            """SELECT m.id, m.session_id, s.title,
                      substr(m.content, greatest(1, strpos(lower(m.content), lower(?)) - 40), 180)
               FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
               WHERE m.role = 'user' AND strpos(lower(m.content), lower(?)) > 0
               ORDER BY m.created_at DESC, m.id LIMIT 50""",
            [query, query],
        ).fetchall()
    return ChatSearchResponse(
        conversations=[
            ChatSessionResponse(
                id=row[0],
                title=row[1],
                created_at=row[2],
                updated_at=row[3],
                is_favorite=row[4],
                message_count=row[5],
            )
            for row in titles
        ],
        questions=[
            ChatQuestionMatch(message_id=row[0], session_id=row[1], title=row[2], excerpt=row[3])
            for row in questions
        ],
    )
