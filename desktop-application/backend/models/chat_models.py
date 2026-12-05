"""Module containing chat_models functionality."""

import asyncio
import json
import re
import time
import uuid
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

import pandas as pd
from fastapi import WebSocket
from httpx import HTTPError, HTTPStatusError, TimeoutException

from dependencies import current_username
from models import artifact_models
from models.chat_source_models import (
    chat_sources_lock,
    get_saved_sources,
    remove_chat_sources,
    selected_tables,
    store_chat_sources,
)
from models.settings_models import get_settings
from schemas.chat_schemas import (
    ChatContextRequest,
    ChatContextUsage,
    ChatMessageResponse,
    ChatSessionResponse,
    ResultColumn,
    ResultTable,
)
from services.chart_service import generate_chart
from services.chat_context import IMPORTANT_CONTEXT_PATTERN, PromptPlan, make_prompt, model_limits
from services.duckdb_service import get_connection
from services.llm_client import (
    ProviderRequestError,
    complete_openai,
    llm_clients,
    unwrap_json_fence,
)
from services.logging_service import get_logger
from services.prompt_debug_service import append_debug_response, write_debug_prompt
from services.query_service import get_result_row_limit
from services.sql_guard import QueryTimeoutError, run_chat_query, run_user_query
from services.storage_service import (
    get_charts_dir,
    get_exports_dir,
    remove_chat_charts,
)


def _now() -> datetime:
    """Execute the _now operation."""
    return datetime.now(UTC)


def get_sessions() -> list[ChatSessionResponse]:
    """Execute the get_sessions operation."""
    conn = get_connection()
    result = conn.execute("""
        SELECT s.id, s.title, s.created_at, s.updated_at, s.is_favorite, COUNT(m.id) as message_count
        FROM chat_sessions s
        LEFT JOIN chat_messages m ON s.id = m.session_id
        GROUP BY s.id, s.title, s.created_at, s.updated_at, s.is_favorite
        ORDER BY s.updated_at DESC
    """).fetchall()

    sessions = []
    for row in result:
        sessions.append(
            ChatSessionResponse(
                id=row[0],
                title=row[1],
                created_at=row[2],
                updated_at=row[3],
                is_favorite=row[4],
                message_count=row[5],
            )
        )
    return sessions


_SQL_FORMAT_ERROR = "I had trouble formatting my response. Please try rephrasing your question."


def _is_error_response(content: str) -> bool:
    return content.startswith("SQL Error:") or content == _SQL_FORMAT_ERROR


def get_messages(
    session_id: str, turn_ids: list[str] | None = None, *, conn=None
) -> list[ChatMessageResponse]:
    """Read stored messages, optionally limited to the selected turn roots."""
    if turn_ids == []:
        return []
    conn = conn if conn is not None else get_connection()
    result = conn.execute(
        """
         SELECT id, session_id, role, content, created_at, sql_generated,
             sql_execution_ms, llm_generation_ms, token_count_input,
             token_count_output, confidence_score, result_row_count,
             parent_user_message_id, feedback, feedback_reason, result_data_json, version,
             sql_gen_ms, summary_gen_ms, total_ms, model_name,
             followups_json, referenced_files_json, chart_url
        FROM chat_messages
        WHERE session_id = ? AND (?::VARCHAR[] IS NULL OR list_contains(?, id)
            OR (role = 'assistant' AND list_contains(?, parent_user_message_id)))
        ORDER BY created_at ASC, id ASC
    """,
        [session_id, turn_ids, turn_ids, turn_ids],
    ).fetchall()

    messages = []
    for row in result:
        res_data = None
        if row[15]:
            try:
                res_data = ResultTable(**json.loads(row[15]))
            except Exception as exc:
                get_logger().warning("Could not decode stored chat result: %s", type(exc).__name__)

        messages.append(
            ChatMessageResponse(
                id=row[0],
                session_id=row[1],
                role=row[2],
                content=row[3],
                created_at=row[4],
                sql_generated=row[5],
                sql_execution_ms=row[6],
                llm_generation_ms=row[7],
                token_count_input=row[8],
                token_count_output=row[9],
                confidence_score=row[10],
                result_row_count=row[11],
                parent_user_message_id=row[12],
                feedback=row[13],
                feedback_reason=row[14],
                result_data=res_data,
                version=row[16] or 1,
                sql_gen_ms=row[17],
                summary_gen_ms=row[18],
                total_ms=row[19],
                model_name=row[20],
                followups=json.loads(row[21]) if row[21] else None,
                referenced_files=json.loads(row[22]) if row[22] else None,
                chart_url=row[23],
                is_error=row[2] == "assistant" and _is_error_response(row[3]),
            )
        )
    return messages


def create_session(
    title: str | None = None, source_sheet_ids: list[str] | None = None
) -> ChatSessionResponse:
    """Execute the create_session operation."""
    now = _now()
    session_id = f"sess-{uuid.uuid4().hex[:8]}"
    title_state = "fixed" if title else "waiting"
    title = title or "New conversation"
    with chat_sources_lock, get_connection() as conn:
        conn.begin()
        conn.execute(
            "INSERT INTO chat_sessions (id, title, created_at, updated_at, is_favorite, title_state) VALUES (?, ?, ?, ?, ?, ?)",
            [session_id, title, now, now, False, title_state],
        )
        if source_sheet_ids is not None:
            store_chat_sources(conn, session_id, source_sheet_ids)
        conn.commit()
    return ChatSessionResponse(
        id=session_id,
        title=title,
        created_at=now,
        updated_at=now,
        is_favorite=False,
        message_count=0,
    )


def update_session(
    session_id: str, title: str | None = None, is_favorite: bool | None = None
) -> ChatSessionResponse:
    """Execute the update_session operation."""
    conn = get_connection()
    if title is not None:
        conn.execute(
            "UPDATE chat_sessions SET title = ?, updated_at = ?, title_state = 'fixed' WHERE id = ?",
            [title, _now(), session_id],
        )
    if is_favorite is not None:
        conn.execute(
            "UPDATE chat_sessions SET is_favorite = ?, updated_at = ? WHERE id = ?",
            [is_favorite, _now(), session_id],
        )

    # fetch updated session
    row = conn.execute(
        "SELECT id, title, created_at, updated_at, is_favorite FROM chat_sessions WHERE id = ?",
        [session_id],
    ).fetchone()
    if row:
        return ChatSessionResponse(
            id=row[0],
            title=row[1],
            created_at=row[2],
            updated_at=row[3],
            is_favorite=row[4],
            message_count=0,
        )
    raise ValueError("Session not found")


def delete_session(session_id: str):
    """Delete a chat session and remove the PNGs generated for it."""
    with chat_sources_lock, get_connection() as conn:
        conn.begin()
        charts = conn.execute(
            "SELECT chart_url FROM chat_messages WHERE session_id = ? AND chart_url IS NOT NULL",
            [session_id],
        ).fetchall()
        conn.execute("DELETE FROM chat_messages WHERE session_id = ?", [session_id])
        conn.execute("DELETE FROM chat_sessions WHERE id = ?", [session_id])
        remove_chat_sources(conn, session_id)
        conn.commit()
    remove_chat_charts([url for (url,) in charts])


def _collect_schema_refs(
    conn,
    referenced_files: list[str],
    content: str,
    turns: list[dict[str, Any]],
) -> list[str]:
    """Execute the _collect_schema_refs operation."""
    refs = [r for r in referenced_files if r.strip()]
    if not refs:
        refs = _extract_references_from_content(conn, content)

    history_refs: list[str] = []
    for turn in turns:
        history_refs.extend(turn.get("referenced_files") or [])

    combined: list[str] = []
    seen = set()
    for ref in refs + history_refs:
        ref = ref.strip() if isinstance(ref, str) else ""
        if ref and ref not in seen:
            combined.append(ref)
            seen.add(ref)

    if not combined:
        rows = conn.execute(
            "SELECT DISTINCT original_filename FROM excel_files WHERE status = 'completed'"
        ).fetchall()
        for r in rows:
            combined.append(r[0])

    return combined


def _extract_table_names_from_sql(sql: str) -> list[str]:
    """Execute the _extract_table_names_from_sql operation."""
    if not sql:
        return []
    return re.findall(r"\bfile_[0-9A-Za-z_]+\b", sql)


def _extract_table_names_from_turns(turns: list[dict[str, Any]]) -> list[str]:
    """Execute the _extract_table_names_from_turns operation."""
    names: list[str] = []
    seen = set()
    for turn in turns:
        sql = turn.get("sql_generated") or ""
        for name in _extract_table_names_from_sql(sql):
            if name not in seen:
                names.append(name)
                seen.add(name)
    return names


def _resolve_tables_by_name(conn, table_names: list[str]) -> list[dict[str, str]]:
    """Execute the _resolve_tables_by_name operation."""
    if not table_names:
        return []

    placeholders = ", ".join(["?"] * len(table_names))
    rows = conn.execute(
        f"""
        SELECT f.original_filename, s.sheet_name, s.table_name
        FROM excel_sheets s
        JOIN excel_files f ON f.id = s.excel_file_id
        WHERE s.table_name IN ({placeholders}) AND f.status = 'completed'
        """,
        table_names,
    ).fetchall()

    entries: dict[str, dict[str, str]] = {}
    for filename, sheet_name, table_name in rows:
        entries[str(table_name)] = {
            "filename": str(filename),
            "sheet_name": str(sheet_name),
            "table_name": str(table_name),
        }

    return [entries[name] for name in table_names if name in entries]


def _merge_table_entries(
    base: list[dict[str, str]],
    extra: list[dict[str, str]],
) -> list[dict[str, str]]:
    """Execute the _merge_table_entries operation."""
    seen = {entry.get("table_name") for entry in base}
    for entry in extra:
        table_name = entry.get("table_name")
        if table_name and table_name not in seen:
            base.append(entry)
            seen.add(table_name)
    return base


def _get_recent_turns(
    conn,
    session_id: str,
    exclude_message_id: str | None = None,
    limit_pairs: int = 48,
) -> list[dict[str, Any]]:
    """Read recent turns and a bounded, prioritized extract from earlier history."""
    rows = conn.execute(
        """WITH before_turn AS (
                SELECT created_at, id FROM chat_messages WHERE session_id = ? AND id = ?
            ), ranked_questions AS (
                SELECT q.id, q.created_at, q.content, q.referenced_files_json,
                       row_number() OVER (ORDER BY q.created_at DESC, q.id DESC) AS ordinal,
                       count(*) OVER () AS question_count
                FROM chat_messages q
                WHERE q.session_id = ? AND q.role = 'user' AND NOT EXISTS (
                    SELECT 1 FROM before_turn b WHERE (q.created_at, q.id) >= (b.created_at, b.id)
                )
            ), questions AS (
                SELECT * FROM ranked_questions WHERE ordinal <= ?
                UNION ALL
                (SELECT * FROM ranked_questions WHERE ordinal > ?
                 ORDER BY regexp_matches(content, ?) DESC NULLS LAST, ordinal LIMIT 24)
            )
            SELECT q.content, q.referenced_files_json, a.content, a.sql_generated, a.feedback_reason,
                   (SELECT list(coalesce(title, filename)) FROM artifacts WHERE source_message_id = a.id),
                   q.ordinal > ?, q.question_count > ? + 24
            FROM questions q LEFT JOIN LATERAL (
                SELECT id, content, sql_generated, feedback_reason FROM chat_messages a
                WHERE a.session_id = ? AND a.parent_user_message_id = q.id AND a.role = 'assistant'
                ORDER BY coalesce(a.version, 1) DESC, a.created_at DESC, a.id DESC LIMIT 1
            ) a ON true ORDER BY q.created_at, q.id""",
        [
            session_id,
            exclude_message_id,
            session_id,
            limit_pairs,
            limit_pairs,
            IMPORTANT_CONTEXT_PATTERN,
            limit_pairs,
            limit_pairs,
            session_id,
        ],
    ).fetchall()
    return [
        {
            "user_message": question or "",
            "bot_message": answer or "",
            "sql_generated": sql,
            "feedback_reason": feedback,
            "referenced_files": json.loads(refs) if refs else [],
            "artifacts": artifacts or [],
            "older_excerpt": older,
            "unreviewed_earlier_turns": unreviewed and older,
        }
        for question, refs, answer, sql, feedback, artifacts, older, unreviewed in rows
    ]


def set_message_feedback(message_id: str, feedback: str, reason: str | None = None) -> None:
    """Execute the set_message_feedback operation."""
    conn = get_connection()
    conn.execute(
        "UPDATE chat_messages SET feedback = ?, feedback_reason = ? WHERE id = ?",
        [feedback, reason, message_id],
    )


def _extract_json_sql(raw: str) -> dict[str, Any]:
    """Parse JSON response from LLM. Returns a dict with sql, message, confidence."""
    text = raw.strip()
    # Strip markdown code fences if present
    if text.startswith("```"):
        lines = text.splitlines()
        # Find start and end of json block
        start_idx = 1
        end_idx = len(lines)
        if lines[-1].strip() == "```":
            end_idx = -1
        text = "\n".join(lines[start_idx:end_idx])

    # Clean up any leading/trailing non-json characters (sometimes LLMs add prose)
    if "{" in text and "}" in text:
        text = text[text.find("{") : text.rfind("}") + 1]

    try:
        data = json.loads(text)
        return {
            "sql": str(data.get("sql", "")).strip(),
            "message": str(data.get("message") or ""),
            "confidence": data.get("confidence", 3),
            "title": data.get("title"),
        }
    except json.JSONDecodeError as exc:
        raise ValueError("Invalid JSON response from LLM") from exc


def _split_reference(value: str) -> tuple[str, str | None]:
    """Execute the _split_reference operation."""
    if "::" in value:
        filename, sheet_name = value.split("::", 1)
        return filename.strip(), sheet_name.strip() or None
    if ":" in value:
        filename, sheet_name = value.split(":", 1)
        return filename.strip(), sheet_name.strip() or None
    return value.strip(), None


def _extract_references_from_content(conn, content: str) -> list[str]:
    """Execute the _extract_references_from_content operation."""
    if not content:
        return []

    file_rows = conn.execute(
        "SELECT id, original_filename FROM excel_files WHERE status = 'completed'"
    ).fetchall()
    if not file_rows:
        return []

    sheets_rows = conn.execute("SELECT excel_file_id, sheet_name FROM excel_sheets").fetchall()
    sheets_by_file: dict[str, list[str]] = {}
    for file_id, sheet_name in sheets_rows:
        sheets_by_file.setdefault(str(file_id), []).append(str(sheet_name))

    refs: list[str] = []
    seen = set()
    for file_id, filename in file_rows:
        file_id = str(file_id)
        filename = str(filename)
        matched_sheet = False
        for sheet_name in sheets_by_file.get(file_id, []):
            if f"#{filename}::{sheet_name}" in content or f"#{filename}:{sheet_name}" in content:
                ref = f"{filename}::{sheet_name}"
                if ref not in seen:
                    refs.append(ref)
                    seen.add(ref)
                matched_sheet = True
        if not matched_sheet and f"#{filename}" in content and filename not in seen:
            refs.append(filename)
            seen.add(filename)
    return refs


def _resolve_schema_tables(
    conn, referenced_files: list[str], content: str
) -> tuple[list[dict[str, str]], list[str]]:
    """Execute the _resolve_schema_tables operation."""
    effective_refs = [r for r in referenced_files if r.strip()]
    if not effective_refs:
        effective_refs = _extract_references_from_content(conn, content)

    tables: list[dict[str, str]] = []
    seen_tables: set[str] = set()

    if effective_refs:
        for ref in effective_refs:
            filename, sheet_name = _split_reference(ref)
            # 1. Verify file exists and belongs to user (status=completed)
            file_row = conn.execute(
                "SELECT id FROM excel_files WHERE original_filename = ? AND status = 'completed'",
                [filename],
            ).fetchone()
            if not file_row:
                continue
            file_id = str(file_row[0])

            # 2. Query only from excel_sheets to get valid table_names
            if sheet_name:
                sheet_row = conn.execute(
                    """
                    SELECT sheet_name, table_name
                    FROM excel_sheets
                    WHERE excel_file_id = ? AND sheet_name = ?
                    """,
                    [file_id, sheet_name],
                ).fetchone()
                if sheet_row:
                    table_name = sheet_row[1]
                    # DOUBLE CHECK: table_name must start with file_ (SheetMind naming convention)
                    if (
                        table_name
                        and table_name.startswith("file_")
                        and table_name not in seen_tables
                    ):
                        tables.append(
                            {
                                "filename": filename,
                                "sheet_name": sheet_row[0],
                                "table_name": table_name,
                            }
                        )
                        seen_tables.add(table_name)
            else:
                sheet_rows = conn.execute(
                    """
                    SELECT sheet_name, table_name
                    FROM excel_sheets
                    WHERE excel_file_id = ?
                    ORDER BY sheet_name ASC
                    """,
                    [file_id],
                ).fetchall()
                for sheet_row in sheet_rows:
                    table_name = sheet_row[1]
                    if (
                        table_name
                        and table_name.startswith("file_")
                        and table_name not in seen_tables
                    ):
                        tables.append(
                            {
                                "filename": filename,
                                "sheet_name": sheet_row[0],
                                "table_name": table_name,
                            }
                        )
                        seen_tables.add(table_name)

    return tables, effective_refs


def _build_schema_info(conn, tables: list[dict[str, str]]) -> str:
    """Describe selected tables with one catalog read regardless of source count."""
    empty = "No completed tables available yet."
    if not tables:
        return empty
    columns = defaultdict(list)
    descriptions = {}
    rows = conn.execute(
        """SELECT c.table_name, c.column_name, c.data_type, c.comment, t.comment
           FROM duckdb_columns() c JOIN duckdb_tables() t USING (database_name, schema_name, table_name)
           WHERE c.schema_name = 'main' AND list_contains(?, c.table_name)
           ORDER BY c.table_name, c.column_index""",
        [[entry["table_name"] for entry in tables]],
    ).fetchall()
    for table, name, dtype, description, table_comment in rows:
        columns[table].append(f"{name} ({dtype})" + (f" - {description}" if description else ""))
        if table_comment:
            descriptions[table] = f"Description: {table_comment}\n"

    parts = []
    for entry in tables:
        name = entry["table_name"]
        if name not in columns:
            continue
        parts.append(
            f"File: {entry['filename']}\n"
            f"Sheet: {entry['sheet_name']}\n"
            f"DuckDB Table Name: {name}\n"
            f"{descriptions.get(name, '')}"
            f"Columns: {', '.join(columns[name])}\n\n"
        )
    return "".join(parts) or empty


def _get_message_sql(conn, message_id: str) -> tuple[str, str]:
    """Execute the _get_message_sql operation."""
    row = conn.execute(
        "SELECT sql_generated, session_id FROM chat_messages WHERE id = ?",
        [message_id],
    ).fetchone()
    if not row:
        raise ValueError("Message not found")
    sql, session_id = row
    sql = str(sql or "").strip()
    if not sql or sql.startswith("ERROR"):
        raise ValueError("Message has no valid SQL")
    return sql, str(session_id)


def get_message_data(message_id: str, page: int = 1, page_size: int | None = None) -> ResultTable:
    """Execute the get_message_data operation."""
    conn = get_connection()
    sql, _session_id = _get_message_sql(conn, message_id)
    return run_user_query(conn, sql, get_result_row_limit(), page, page_size)


def export_message(message_id: str):
    """Execute the export_message operation."""
    conn = get_connection()
    sql, session_id = _get_message_sql(conn, message_id)
    table = run_user_query(conn, sql, get_result_row_limit())
    session_row = conn.execute(
        "SELECT title FROM chat_sessions WHERE id = ?",
        [session_id],
    ).fetchone()
    session_title = session_row[0] if session_row and session_row[0] else "Chat export"

    exports_dir = get_exports_dir()
    safe_title = re.sub(r"[^0-9A-Za-z_]+", "_", session_title).strip("_") or "chat_export"
    timestamp = datetime.now(UTC).strftime("%Y%m%d_%H%M%S")
    filename = f"{safe_title}_{timestamp}.xlsx"
    file_path = exports_dir / filename
    pd.DataFrame(table.rows, columns=[column.key for column in table.columns]).to_excel(
        file_path, index=False
    )
    file_size = file_path.stat().st_size

    return artifact_models.create_export(
        filename=filename,
        file_path=str(file_path),
        file_size_bytes=file_size,
        title=session_title,
        source_message_id=message_id,
    )


async def generate_sql(messages: list[dict]) -> dict[str, Any]:
    """Returns a dict with {sql, message, confidence, model, input_tokens, output_tokens}."""
    settings = await asyncio.to_thread(get_settings)
    model_name = "unknown"

    fallback_res = {
        "sql": "",
        "message": _SQL_FORMAT_ERROR,
        "confidence": 1,
        "model": "fallback",
        "input_tokens": 0,
        "output_tokens": 0,
    }

    for attempt in range(2):
        try:
            input_tokens = 0
            output_tokens = 0
            content_out = ""

            if settings.llm_provider == "openai":
                model_name = settings.openai.model
                response = await complete_openai(
                    settings.openai,
                    messages=messages
                    if attempt == 0
                    else [
                        *messages,
                        {
                            "role": "user",
                            "content": "Your last response was not valid JSON. Respond ONLY with the JSON object.",
                        },
                    ],
                    temperature=0,
                    json_object=True,
                    interactive=True,
                )
                content_out = response.choices[0].message.content or "{}"
                input_tokens = (response.usage.prompt_tokens or 0) if response.usage else 0
                output_tokens = (response.usage.completion_tokens or 0) if response.usage else 0
            else:
                url = settings.ollama.url.rstrip("/")
                model_name = settings.ollama.model
                client = llm_clients.ollama()
                resp = await client.post(
                    f"{url}/api/generate",
                    json={
                        "model": model_name,
                        "prompt": "\n".join([f"{m['role']}: {m['content']}" for m in messages])
                        if attempt == 0
                        else "\n".join([f"{m['role']}: {m['content']}" for m in messages])
                        + "\nuser: Your last response was not valid JSON. Respond ONLY with the JSON object.",
                        "stream": False,
                        "format": "json",
                    },
                    timeout=45.0,
                )
                resp.raise_for_status()
                data = resp.json()
                content_out = data["response"]
                input_tokens = data.get("prompt_eval_count", 0)
                output_tokens = data.get("eval_count", 0)

            res = _extract_json_sql(content_out)
            res.update(
                {"model": model_name, "input_tokens": input_tokens, "output_tokens": output_tokens}
            )
            return res

        except TimeoutException as exc:
            raise ProviderRequestError(
                "The provider timed out. Try again or choose a faster model.",
                cause=type(exc).__name__,
                timed_out=True,
            ) from None
        except HTTPError as exc:
            status = exc.response.status_code if isinstance(exc, HTTPStatusError) else None
            message = (
                f"The Ollama endpoint returned HTTP {status}. Check the configured model."
                if status
                else "Could not reach Ollama. Check the configured URL and connection."
            )
            raise ProviderRequestError(message, status=status, cause=type(exc).__name__) from None
        except (ValueError, TypeError, KeyError, AttributeError) as e:
            get_logger().warning(
                "SQL generation attempt %s failed: %s", attempt + 1, type(e).__name__
            )
            if attempt == 1:
                fallback_res.update({"model": model_name})
                return fallback_res

    return fallback_res


async def generate_nl_summary(
    result_rows: list, columns: list, user_question: str
) -> dict[str, Any]:
    """Execute the generate_nl_summary operation."""
    prompt = f"""Summarize this query result in 1-2 sentences in plain English.
Be specific about numbers. Do not use technical terms.

User asked: {user_question}
Columns: {columns}
First 5 rows: {result_rows[:5]}
Total rows: {len(result_rows)}

Respond with only the summary sentence. No JSON."""
    debug_path = write_debug_prompt(prompt, "NL SUMMARY")

    settings = await asyncio.to_thread(get_settings)
    input_tokens = 0
    output_tokens = 0

    if settings.llm_provider == "openai":
        response = await complete_openai(
            settings.openai,
            use_mini=True,
            messages=[{"role": "user", "content": prompt}],
            temperature=0,
            max_tokens=120,
        )
        input_tokens = (response.usage.prompt_tokens or 0) if response.usage else 0
        output_tokens = (response.usage.completion_tokens or 0) if response.usage else 0
        res = {
            "summary": response.choices[0].message.content.strip(),
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
        }
        append_debug_response(debug_path, res, "NL SUMMARY RESPONSE")
        return res
    else:
        url = settings.ollama.url.rstrip("/")
        client = llm_clients.ollama()
        resp = await client.post(
            f"{url}/api/generate",
            json={
                "model": settings.ollama.model,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0, "num_predict": 120},
            },
            timeout=60.0,
        )
        resp.raise_for_status()
        data = resp.json()
        input_tokens = data.get("prompt_eval_count", 0)
        output_tokens = data.get("eval_count", 0)
        res = {
            "summary": data["response"].strip(),
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
        }
        append_debug_response(debug_path, res, "NL SUMMARY RESPONSE")
        return res


async def generate_followups(result_rows: list, columns: list, user_question: str) -> list[str]:
    """Generates 3 follow-up questions. Completely silent on failure."""
    try:
        prompt = f"""Generate exactly 3 short follow-up questions a user might ask
next based on this data query result. Each question must be answerable from the
same data. Each question must be under 12 words. Return ONLY a JSON array of
3 strings. No prose, no markdown.

User asked: {user_question}
Columns: {columns}
Row count: {len(result_rows)}"""

        settings = await asyncio.to_thread(get_settings)
        if settings.llm_provider == "openai":
            response = await complete_openai(
                settings.openai,
                use_mini=True,
                messages=[{"role": "user", "content": prompt}],
                temperature=0.7,
                max_tokens=150,
            )
            text = response.choices[0].message.content or "[]"
        else:
            url = settings.ollama.url.rstrip("/")
            client = llm_clients.ollama()
            resp = await client.post(
                f"{url}/api/generate",
                json={
                    "model": settings.ollama.model,
                    "prompt": prompt,
                    "stream": False,
                    "format": "json",
                },
                timeout=20.0,  # Allow for cold-start latency
            )
            resp.raise_for_status()
            text = resp.json()["response"]

        # Simple cleanup if not pure json
        if "[" in text and "]" in text:
            text = text[text.find("[") : text.rfind("]") + 1]

        data = json.loads(text)
        if isinstance(data, list):
            return data[:3]
        if isinstance(data, dict):
            # Sometimes LLMs wrap it in an object
            for val in data.values():
                if isinstance(val, list):
                    return val[:3]
        return []
    except Exception as e:
        get_logger().warning("Follow-up generation failed: %s", type(e).__name__)
        return []


def _session_title(content: str) -> str:
    return " ".join(content.split())[:100] or "New conversation"


def _prepare_title(conn, session_id: str, content: str) -> tuple[bool, str | None]:
    conn.execute(
        "UPDATE chat_sessions SET title = ?, title_state = 'pending' WHERE id = ? AND title_state = 'waiting'",
        [_session_title(content), session_id],
    )
    row = conn.execute(
        "SELECT title, title_state FROM chat_sessions WHERE id = ?", [session_id]
    ).fetchone()
    return (True, row[0]) if row and row[1] == "pending" else (False, None)


def _finalize_title(conn, session_id: str, candidate: Any, fallback: str) -> str | None:
    if not isinstance(candidate, str) or not candidate.strip():
        candidate = fallback
    title = (
        " ".join(candidate.strip("\"' ").split()[:7])[:100] if candidate != fallback else fallback
    )
    try:
        row = conn.execute(
            "UPDATE chat_sessions SET title = ?, title_state = 'fixed' WHERE id = ? AND title_state = 'pending' RETURNING title",
            [title or fallback, session_id],
        ).fetchone()
        return row[0] if row else None
    except Exception as exc:
        get_logger().warning("Could not finalize the conversation title: %s", type(exc).__name__)
        return None


async def generate_query_label(nl_query: str, sql_query: str) -> str:
    """Execute the generate_query_label operation."""
    prompt = f'Create a short, human-readable label (max 6 words) for a saved SQL query.\nThe user asked: "{nl_query}"\nThe SQL generated: {sql_query[:200]}\nReturn ONLY the label text, no quotes, no punctuation at end.'
    debug_path = write_debug_prompt(prompt, "QUERY LABEL GENERATION")
    settings = await asyncio.to_thread(get_settings)
    if settings.llm_provider == "openai":
        response = await complete_openai(
            settings.openai,
            messages=[{"role": "user", "content": prompt}],
            temperature=0.7,
        )
        res = response.choices[0].message.content.strip()
        append_debug_response(debug_path, res, "QUERY LABEL GENERATION RESPONSE")
        return res
    else:
        url = settings.ollama.url.rstrip("/")
        client = llm_clients.ollama()
        resp = await client.post(
            f"{url}/api/generate",
            json={"model": settings.ollama.model, "prompt": prompt, "stream": False},
            timeout=30.0,
        )
        resp.raise_for_status()
        res = resp.json()["response"].strip()
        append_debug_response(debug_path, res, "QUERY LABEL GENERATION RESPONSE")
        return res


_ws_clients: dict[str, set[WebSocket]] = {}


def register_ws_client(username: str, websocket: WebSocket) -> None:
    """Subscribe a connection to the authenticated user's events."""
    _ws_clients.setdefault(username, set()).add(websocket)


def unregister_ws_client(username: str, websocket: WebSocket) -> None:
    """Remove a closed connection and discard empty buckets."""
    sockets = _ws_clients.get(username)
    if sockets is not None:
        sockets.discard(websocket)
        if not sockets:
            _ws_clients.pop(username, None)


async def _send_user_event(payload: dict) -> None:
    username = current_username.get()
    for websocket in tuple(_ws_clients.get(username, ())):
        try:
            await websocket.send_json(payload)
        except Exception as exc:
            unregister_ws_client(username, websocket)
            get_logger().warning("Removed unavailable WebSocket: %s", type(exc).__name__)


async def _broadcast_ws_event(session_id: str, payload: dict) -> None:
    """Send an event for a chat session to its user's connections."""
    await _send_user_event({**payload, "session_id": session_id})


def datasource_status_payload() -> dict:
    """Read the active user's datasource status for a WebSocket event."""
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, status, error_message, row_count, column_count FROM excel_files"
        ).fetchall()
    updates = [
        {
            "id": identifier,
            "status": status,
            "error_message": error,
            "row_count": rows,
            "column_count": columns,
        }
        for identifier, status, error, rows, columns in rows
    ]
    return {"type": "status_update", "data": updates}


async def broadcast_datasource_status() -> None:
    """Send datasource status only to connections belonging to the current user."""
    if current_username.get() not in _ws_clients:
        return
    try:
        payload = await asyncio.to_thread(datasource_status_payload)
        await _send_user_event(payload)
    except Exception as exc:
        get_logger().warning("Could not broadcast datasource status: %s", type(exc).__name__)


async def _summarize_query(
    result: ResultTable, question: str, *, propose_title: bool = False
) -> dict:
    columns = [column.key for column in result.columns]
    if not result.total_rows:
        return {"summary": "No rows matched the query."}
    if result.total_rows <= 6 and len(result.rows) == result.total_rows and len(columns) <= 2:
        if len(columns) == 1 and result.total_rows == 1:
            column = columns[0]
            value = result.rows[0][column]
            return {
                "summary": f"{column.replace('_', ' ').capitalize()}: {value if value is not None else 'no value'}"
            }
        if len(columns) == 2 and all(
            isinstance(row[columns[1]], (int, float)) for row in result.rows
        ):
            values = ", ".join(f"{row[columns[0]]}: {row[columns[1]]}" for row in result.rows)
            return {"summary": values}
        return {"summary": f"Returned {result.total_rows} rows."}

    try:
        async with asyncio.timeout(8):
            return await _generate_combined_second_call(
                result.rows, columns, question, result.total_rows, propose_title=propose_title
            )
    except TimeoutError:
        get_logger().info("Optional chat summary exceeded its time budget")
        return {}


async def _generate_combined_second_call(
    result_rows: list,
    columns: list,
    user_question: str,
    total_rows: int,
    *,
    propose_title: bool = False,
) -> dict:
    """Single second LLM call returning summary, chart config, and followups JSON."""
    prompt = f"""You are a data analysis assistant. Based on the query result below, provide:
1. A 1-2 sentence plain English summary of what the data shows. Be specific about numbers.
2. An optimal plottable chart configuration ONLY if the data can be plotted visually in a useful way (e.g. trends, category distributions, comparisons). Choose the chart type from: "bar", "horizontal-bar", "line", "area", "pie", "donut", "scatter", "histogram", "heatmap".
3. Exactly 3 short follow-up questions (max 12 words each) a user might ask next.

User asked: {user_question}
Columns: {columns}
First 5 rows: {result_rows[:5]}
Total rows: {total_rows}

Respond ONLY with this JSON (no markdown, no prose):
{{
  "summary": "<1-2 sentence summary>",
  "chart_config": {{
    "should_generate": true_or_false,
    "chart_type": "bar_or_line_or_pie_etc",
    "x_key": "<column name for x axis>",
    "y_key": "<column name for y axis>",
    "title": "<short chart title>"
  }},
  "followups": ["<q1>", "<q2>", "<q3>"]
}}"""

    if propose_title:
        prompt += (
            "\nAlso set title to a descriptive 3-7 word conversation title based on the result."
        )

    settings = await asyncio.to_thread(get_settings)
    try:
        if settings.llm_provider == "openai":
            response = await complete_openai(
                settings.openai,
                use_mini=True,
                messages=[{"role": "user", "content": prompt}],
                temperature=0,
                max_tokens=300,
                json_object=True,
                interactive=True,
            )
            text = response.choices[0].message.content or "{}"
            in_tok = (response.usage.prompt_tokens or 0) if response.usage else 0
            out_tok = (response.usage.completion_tokens or 0) if response.usage else 0
        else:
            url = settings.ollama.url.rstrip("/")
            hclient = llm_clients.ollama()
            resp = await hclient.post(
                f"{url}/api/generate",
                json={
                    "model": settings.ollama.model,
                    "prompt": prompt,
                    "stream": False,
                    "format": "json",
                    "options": {"temperature": 0, "num_predict": 300},
                },
                timeout=60.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data.get("response", "{}")
            in_tok = data.get("prompt_eval_count", 0)
            out_tok = data.get("eval_count", 0)

        if "{" in text and "}" in text:
            text = text[text.find("{") : text.rfind("}") + 1]
        parsed = json.loads(unwrap_json_fence(text))
        return {
            "summary": parsed.get("summary", ""),
            "title": parsed.get("title"),
            "followups": parsed.get("followups", [])[:3],
            "chart_config": parsed.get("chart_config", {}),
            "input_tokens": in_tok,
            "output_tokens": out_tok,
        }
    except Exception as exc:
        get_logger().warning("Could not generate query summary: %s", type(exc).__name__)
        return {
            "summary": "",
            "followups": [],
            "chart_config": {},
            "input_tokens": 0,
            "output_tokens": 0,
        }


async def _auto_generate_chart(
    result_rows: list,
    columns: list,
    user_question: str,
    _session_id: str,
    chart_config: dict | None = None,
) -> str | None:
    """Auto-generate a chart and return the URL path."""
    if len(columns) < 1 or len(result_rows) < 2:
        return None

    # Default fallback chart configuration
    should_gen = True
    chart_type = "bar"
    x_key = columns[0]
    y_key = columns[1] if len(columns) > 1 else columns[0]
    title = user_question[:60]

    if chart_config:
        should_gen = bool(chart_config.get("should_generate", True))
        if not should_gen:
            return None

        cfg_x = chart_config.get("x_key")
        cfg_y = chart_config.get("y_key")
        cfg_type = chart_config.get("chart_type")
        cfg_title = chart_config.get("title")

        if cfg_type:
            chart_type = str(cfg_type).lower()
        if cfg_x in columns:
            x_key = str(cfg_x)
        if cfg_y in columns:
            y_key = str(cfg_y)
        if cfg_title:
            title = str(cfg_title)

    charts_dir = get_charts_dir()
    chart_filename = f"auto_{uuid.uuid4().hex[:8]}.png"
    chart_path = charts_dir / chart_filename

    try:
        buf = generate_chart(
            data=result_rows,
            chart_type=chart_type,
            x_key=x_key,
            y_key=y_key,
            title=title,
        )
        chart_path.write_bytes(buf.read())
        return f"/api/chat/charts/static/{chart_filename}"
    except Exception as e:
        get_logger().warning("Automatic plot failed: %s", type(e).__name__)
        return None


def _fetch_one(conn, sql: str, params: list):
    return conn.execute(sql, params).fetchone()


def _prepare_schema_context(
    conn, referenced_files: list[str], content: str, turns: list[dict[str, Any]]
) -> tuple[list[str], str]:
    _, effective_refs = _resolve_schema_tables(conn, referenced_files, content)
    schema_refs = _collect_schema_refs(conn, referenced_files, content, turns)
    schema_tables, _ = _resolve_schema_tables(conn, schema_refs, content)
    history_table_names = _extract_table_names_from_turns(turns)
    merged_tables = _merge_table_entries(
        schema_tables, _resolve_tables_by_name(conn, history_table_names)
    )
    return effective_refs, _build_schema_info(conn, merged_tables)


def _prepare_session_schema_context(
    conn, referenced_files: list[str], content: str, turns: list[dict[str, Any]], session_id: str
) -> tuple[list[str], str, set[str] | None]:
    selection = get_saved_sources(conn, session_id)
    if selection is None:
        refs, schema = _prepare_schema_context(conn, referenced_files, content, turns)
        return refs, schema, None

    additions, refs = _resolve_schema_tables(conn, referenced_files, content)
    tables = _merge_table_entries(selected_tables(conn, selection), additions)
    return refs, _build_schema_info(conn, tables), {table["table_name"] for table in tables}


def _plan_chat_prompt(
    conn, session_id, content, schema, turns, *, settings, propose_title=False
) -> PromptPlan:
    budget, window, reserve = model_limits(settings)
    saved = (
        conn.execute(
            "SELECT context_summary_json FROM chat_sessions WHERE id = ?", [session_id]
        ).fetchone()
        if session_id
        else None
    )
    memory = json.loads(saved[0]) if saved and saved[0] else None
    return make_prompt(
        content,
        schema,
        turns,
        budget,
        context_window=window,
        response_reserve=reserve,
        instructions=settings.chat_instructions,
        propose_title=propose_title,
        memory=memory,
    )


def preview_chat_context(body: ChatContextRequest) -> ChatContextUsage:
    """Account for the next prompt using the same workbook and profile lookup as chat."""
    with get_connection() as conn:
        settings = get_settings()
        turns = _get_recent_turns(conn, body.session_id) if body.session_id else []
        if body.sheet_ids is not None:
            additions, _ = _resolve_schema_tables(conn, body.referenced_files, body.question)
            schema = _build_schema_info(
                conn, _merge_table_entries(selected_tables(conn, body.sheet_ids), additions)
            )
        elif body.session_id:
            _, schema, _ = _prepare_session_schema_context(
                conn, body.referenced_files, body.question, turns, body.session_id
            )
        else:
            _, schema = _prepare_schema_context(conn, body.referenced_files, body.question, turns)
        return _plan_chat_prompt(
            conn,
            body.session_id,
            body.question,
            schema,
            turns,
            settings=settings,
            propose_title=not turns,
        ).usage


def _persist_chat_memory(conn, session_id: str, plan: PromptPlan) -> None:
    if plan.memory and plan.memory.get("text"):
        encoded = json.dumps(plan.memory)
        conn.execute(
            "UPDATE chat_sessions SET context_summary_json = ? "
            "WHERE id = ? AND context_summary_json IS DISTINCT FROM ?",
            [encoded, session_id, encoded],
        )


async def create_message(
    session_id: str,
    content: str,
    referenced_files: list[str],
    parent_user_message_id: str | None = None,
    user_message_id: str | None = None,
) -> ChatMessageResponse:
    """Save a question once and recover its answer if a request is retried."""
    now = _now()
    conn = await asyncio.to_thread(get_connection)
    user_msg_id = user_message_id or f"msg-{uuid.uuid4().hex[:8]}-u"

    inserted = await asyncio.to_thread(
        _fetch_one,
        conn,
        """
        INSERT INTO chat_messages (
            id, session_id, role, content, created_at, parent_user_message_id, referenced_files_json
        ) VALUES (?, ?, 'user', ?, ?, ?, ?)
        ON CONFLICT (id) DO NOTHING RETURNING id
        """,
        [
            user_msg_id,
            session_id,
            content,
            now,
            parent_user_message_id,
            json.dumps(referenced_files),
        ],
    )
    if inserted is None:
        messages = await asyncio.to_thread(get_messages, session_id, [user_msg_id])
        original = next((m for m in messages if m.id == user_msg_id and m.role == "user"), None)
        if (
            original is None
            or original.content != content
            or original.referenced_files != referenced_files
        ):
            raise ValueError("This retry does not match the original message.")
        for response in reversed(messages):
            if (
                response.role == "assistant"
                and response.parent_user_message_id == user_msg_id
                and not response.is_error
            ):
                return response
        return await regenerate_response(session_id, content, referenced_files, user_msg_id)

    settings = await asyncio.to_thread(get_settings)
    turns = await asyncio.to_thread(
        _get_recent_turns, conn, session_id, exclude_message_id=user_msg_id
    )

    # 1. Gathering files
    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "gathering_files"})
    effective_refs, schema_info, allowed_tables = await asyncio.to_thread(
        _prepare_session_schema_context, conn, referenced_files, content, turns, session_id
    )

    # 2. Preparing prompt
    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "preparing_prompt"})
    propose_title, session_title = await asyncio.to_thread(
        _prepare_title, conn, session_id, content
    )
    plan = await asyncio.to_thread(
        _plan_chat_prompt,
        conn,
        session_id,
        content,
        schema_info,
        turns,
        settings=settings,
        propose_title=propose_title,
    )
    if plan.usage.over_budget:
        raise ValueError(
            "The current question, instructions, and schemas exceed this model's input budget. Select fewer sheets, shorten the prompt, or choose a larger model budget."
        )
    messages = plan.messages
    debug_path = write_debug_prompt(messages, "SQL_GENERATION")
    t0 = time.perf_counter()

    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "generating_sql"})
    started = time.perf_counter()
    sql_res = await generate_sql(messages)
    title_candidate = sql_res.get("title")
    plan.usage.provider_prompt_tokens = sql_res.get("input_tokens") or None
    await asyncio.to_thread(_persist_chat_memory, conn, session_id, plan)
    sql_gen_ms = int((time.perf_counter() - started) * 1000)

    append_debug_response(debug_path, sql_res, "SQL_GENERATION RESPONSE")

    sql = sql_res.get("sql") or ""
    llm_message = sql_res.get("message") or ""
    model_name = sql_res.get("model") or "unknown"
    confidence = sql_res.get("confidence", 3)
    total_input_tokens = sql_res.get("input_tokens", 0)
    total_output_tokens = sql_res.get("output_tokens", 0)
    sql_exec_ms = 0
    summary_gen_ms = 0
    result_table = None
    row_limit = max(1, settings.result_row_limit)
    total_db_rows = 0
    result_rows: list[dict] = []
    columns: list[ResultColumn] = []
    nl_summary = llm_message or "I'm sorry, I couldn't process that request."
    sql_error: str | None = None
    followups_from_combined: list[str] = []
    chart_url: str | None = None

    if sql:
        sql_exec_succeeded = False
        auto_retry = settings.auto_sql_retry
        max_retries = settings.auto_sql_retry_max if auto_retry else 0
        retry_count = 0
        current_sql = sql
        failed_attempts = []

        while retry_count <= max_retries:
            await _broadcast_ws_event(
                session_id, {"type": "chat_status", "status": "executing_sql"}
            )
            started = time.perf_counter()
            try:
                result_table = await run_chat_query(
                    conn, current_sql, row_limit, allowed_tables=allowed_tables
                )
                sql_exec_ms += int((time.perf_counter() - started) * 1000)
                columns = result_table.columns
                result_rows = result_table.rows
                total_db_rows = result_table.total_rows
                sql = current_sql
                sql_exec_succeeded = True
                break
            except ValueError as exec_err:
                get_logger().warning(
                    "Chat query execution failed on attempt %s: %s",
                    retry_count + 1,
                    type(exec_err).__name__,
                )
                sql_exec_ms += int((time.perf_counter() - started) * 1000)
                sql_error = str(exec_err)
                failed_attempts.append({"sql": current_sql, "error": sql_error})
                if retry_count < max_retries and not isinstance(exec_err, QueryTimeoutError):
                    retry_count += 1
                    await _broadcast_ws_event(
                        session_id, {"type": "chat_status", "status": "fixing_sql"}
                    )
                    await _broadcast_ws_event(
                        session_id,
                        {
                            "type": "sql_retry",
                            "attempt": retry_count,
                            "max": max_retries,
                            "error": sql_error,
                        },
                    )

                    failed_attempts_str = ""
                    for idx, attempt in enumerate(failed_attempts):
                        failed_attempts_str += f"\nAttempt {idx + 1} SQL:\n{attempt['sql']}\nAttempt {idx + 1} Error:\n{attempt['error']}\n"

                    retry_content = (
                        f"{content}\n\n"
                        f"The SQL generated so far has failed execution. Here is the list of previous failed SQL attempts and their errors:\n"
                        f"{failed_attempts_str}\n"
                        f"CRITICAL: Do NOT generate the same SQL queries that failed. Analyze the errors, learn from them, "
                        f"and generate a different, corrected SQL query that will execute successfully and avoid these errors."
                    )
                    retry_plan = await asyncio.to_thread(
                        _plan_chat_prompt,
                        conn,
                        session_id,
                        retry_content,
                        schema_info,
                        turns,
                        settings=settings,
                    )
                    if retry_plan.usage.over_budget:
                        break
                    retry_messages = retry_plan.messages
                    retry_debug_path = write_debug_prompt(
                        retry_messages, f"SQL_RETRY_{retry_count}"
                    )
                    started = time.perf_counter()
                    retry_res = await generate_sql(retry_messages)
                    sql_gen_ms += int((time.perf_counter() - started) * 1000)
                    total_input_tokens += retry_res.get("input_tokens", 0)
                    total_output_tokens += retry_res.get("output_tokens", 0)
                    append_debug_response(
                        retry_debug_path, retry_res, f"SQL_RETRY_{retry_count} RESPONSE"
                    )
                    current_sql = retry_res.get("sql") or ""
                    if not current_sql or any(a["sql"] == current_sql for a in failed_attempts):
                        break
                else:
                    break

        if sql_exec_succeeded:
            await _broadcast_ws_event(
                session_id, {"type": "chat_status", "status": "generating_summary"}
            )
            t3 = time.perf_counter()
            combined_res = await _summarize_query(
                result_table, content, propose_title=propose_title
            )
            title_candidate = combined_res.get("title") or title_candidate
            nl_summary = combined_res.get("summary") or llm_message or "Query completed."
            followups_from_combined = combined_res.get("followups") or []
            chart_config_from_combined = combined_res.get("chart_config")
            total_input_tokens += combined_res.get("input_tokens", 0)
            total_output_tokens += combined_res.get("output_tokens", 0)
            summary_gen_ms = int((time.perf_counter() - t3) * 1000)
        else:
            nl_summary = f"SQL Error: {sql_error}"

    chart_url = None
    if result_rows and settings.auto_chart_display:
        await _broadcast_ws_event(
            session_id, {"type": "chat_status", "status": "generating_charts"}
        )
        try:
            chart_url = await _auto_generate_chart(
                result_rows=result_rows,
                columns=[c.key for c in columns],
                user_question=content,
                _session_id=session_id,
                chart_config=chart_config_from_combined,
            )
        except Exception as e:
            get_logger().warning("Automatic chart generation failed: %s", type(e).__name__)

    total_ms = int((time.perf_counter() - t0) * 1000)
    get_logger().info(
        "Chat timings in ms: SQL generation=%s, database=%s, summary=%s, total=%s",
        sql_gen_ms,
        sql_exec_ms,
        summary_gen_ms,
        total_ms,
    )
    assistant_msg_id = f"msg-{uuid.uuid4().hex[:8]}-a"
    now2 = _now()

    res_data_json = json.dumps(result_table.model_dump(), default=str) if result_table else None
    await asyncio.to_thread(
        conn.execute,
        """INSERT INTO chat_messages
        (id, session_id, role, content, created_at, sql_generated, sql_execution_ms, llm_generation_ms,
         token_count_input, token_count_output, result_row_count, parent_user_message_id, result_data_json, version,
         sql_gen_ms, summary_gen_ms, total_ms, model_name, confidence_score, chart_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        [
            assistant_msg_id,
            session_id,
            "assistant",
            nl_summary,
            now2,
            sql,
            sql_exec_ms,
            sql_gen_ms + summary_gen_ms,
            total_input_tokens,
            total_output_tokens,
            total_db_rows,
            user_msg_id,
            res_data_json,
            1,
            sql_gen_ms,
            summary_gen_ms,
            total_ms,
            model_name,
            confidence,
            chart_url,
        ],
    )
    await asyncio.to_thread(
        conn.execute, "UPDATE chat_sessions SET updated_at = ? WHERE id = ?", [now2, session_id]
    )

    followups: list[str] = []
    if result_rows and followups_from_combined:
        followups = followups_from_combined
        await asyncio.to_thread(
            conn.execute,
            "UPDATE chat_messages SET followups_json = ? WHERE id = ?",
            [json.dumps(followups), assistant_msg_id],
        )

    if session_title and nl_summary and not _is_error_response(nl_summary):
        session_title = await asyncio.to_thread(
            _finalize_title, conn, session_id, title_candidate, session_title
        )
    else:
        session_title = None
    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "complete"})

    return ChatMessageResponse(
        id=assistant_msg_id,
        session_id=session_id,
        role="assistant",
        content=nl_summary,
        is_error=_is_error_response(nl_summary),
        created_at=now2,
        sql_generated=sql,
        sql_execution_ms=sql_exec_ms,
        llm_generation_ms=sql_gen_ms + summary_gen_ms,
        token_count_input=total_input_tokens,
        token_count_output=total_output_tokens,
        result_row_count=total_db_rows,
        result_data=result_table,
        referenced_files=effective_refs,
        session_title=session_title,
        context_usage=plan.usage,
        parent_user_message_id=user_msg_id,
        sql_gen_ms=sql_gen_ms,
        summary_gen_ms=summary_gen_ms,
        total_ms=total_ms,
        model_name=model_name,
        confidence_score=confidence,
        followups=followups,
        chart_url=chart_url,
    )


async def regenerate_response(
    session_id: str,
    content: str,
    referenced_files: list[str],
    parent_user_message_id: str | None = None,
) -> ChatMessageResponse:
    """Re-run SQL generation + execution for an existing user query without inserting a new user message."""
    conn = await asyncio.to_thread(get_connection)

    # Query and append previous SQL error/query
    prev_sql = None
    prev_error = None
    if parent_user_message_id:
        prev_row = await asyncio.to_thread(
            _fetch_one,
            conn,
            """SELECT sql_generated, content FROM chat_messages
               WHERE session_id = ? AND role = 'assistant' AND parent_user_message_id = ?
               ORDER BY version DESC LIMIT 1""",
            [session_id, parent_user_message_id],
        )
        if prev_row:
            prev_sql = prev_row[0]
            if prev_row[1] and ("SQL Error:" in prev_row[1] or "error" in prev_row[1].lower()):
                prev_error = prev_row[1]

    effective_content = content
    if prev_sql and prev_error:
        effective_content = f"{content}\n\n[Previous SQL failed: {prev_error}\nSQL attempted: {prev_sql}\nPlease fix and generate a valid SQL query.]"

    turns = await asyncio.to_thread(
        _get_recent_turns,
        conn,
        session_id,
        exclude_message_id=parent_user_message_id,
    )

    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "gathering_files"})
    effective_refs, schema_info, allowed_tables = await asyncio.to_thread(
        _prepare_session_schema_context,
        conn,
        referenced_files,
        effective_content,
        turns,
        session_id,
    )

    settings = await asyncio.to_thread(get_settings)
    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "preparing_prompt"})
    propose_title, session_title = await asyncio.to_thread(
        _prepare_title, conn, session_id, content
    )
    plan = await asyncio.to_thread(
        _plan_chat_prompt,
        conn,
        session_id,
        effective_content,
        schema_info,
        turns,
        settings=settings,
        propose_title=propose_title,
    )
    if plan.usage.over_budget:
        raise ValueError(
            "The current question, instructions, and schemas exceed this model's input budget. Select fewer sheets, shorten the prompt, or choose a larger model budget."
        )
    messages = plan.messages
    debug_path = write_debug_prompt(messages, "SQL_REGENERATE")

    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "generating_sql"})
    t0 = time.perf_counter()
    sql_res = await generate_sql(messages)
    title_candidate = sql_res.get("title")
    plan.usage.provider_prompt_tokens = sql_res.get("input_tokens") or None
    await asyncio.to_thread(_persist_chat_memory, conn, session_id, plan)
    append_debug_response(debug_path, sql_res, "SQL_REGENERATE RESPONSE")
    sql = sql_res.get("sql") or ""
    llm_message = sql_res.get("message") or ""
    model_name = sql_res.get("model") or "unknown"
    confidence = sql_res.get("confidence", 3)
    total_input_tokens = sql_res.get("input_tokens", 0)
    total_output_tokens = sql_res.get("output_tokens", 0)
    sql_gen_ms = int((time.perf_counter() - t0) * 1000)

    sql_exec_ms = 0
    summary_gen_ms = 0
    result_table = None
    row_limit = max(1, settings.result_row_limit)
    total_db_rows = 0
    result_rows = []
    nl_summary = llm_message or "I'm sorry, I couldn't process that request."
    chart_config_from_combined = None
    followups = []

    if sql:
        await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "executing_sql"})
        t2 = time.perf_counter()
        try:
            result_table = await run_chat_query(conn, sql, row_limit, allowed_tables=allowed_tables)
            sql_exec_ms = int((time.perf_counter() - t2) * 1000)
            columns = result_table.columns
            result_rows = result_table.rows
            total_db_rows = result_table.total_rows

            await _broadcast_ws_event(
                session_id, {"type": "chat_status", "status": "generating_summary"}
            )
            t3 = time.perf_counter()
            combined_res = await _summarize_query(
                result_table, effective_content, propose_title=propose_title
            )
            title_candidate = combined_res.get("title") or title_candidate
            nl_summary = combined_res.get("summary") or llm_message or "Query completed."
            followups = combined_res.get("followups") or []
            chart_config_from_combined = combined_res.get("chart_config")
            total_input_tokens += combined_res.get("input_tokens", 0)
            total_output_tokens += combined_res.get("output_tokens", 0)
            summary_gen_ms = int((time.perf_counter() - t3) * 1000)
        except ValueError as e:
            sql_exec_ms = int((time.perf_counter() - t2) * 1000)
            nl_summary = f"SQL Error: {e!s}"

    chart_url = None
    if result_rows and settings.auto_chart_display:
        await _broadcast_ws_event(
            session_id, {"type": "chat_status", "status": "generating_charts"}
        )
        try:
            chart_url = await _auto_generate_chart(
                result_rows=result_rows,
                columns=[c.key for c in columns],
                user_question=effective_content,
                _session_id=session_id,
                chart_config=chart_config_from_combined,
            )
        except Exception as e:
            get_logger().warning("Automatic chart generation failed: %s", type(e).__name__)

    total_ms = int((time.perf_counter() - t0) * 1000)
    now2 = _now()
    assistant_msg_id = f"msg-{uuid.uuid4().hex[:8]}-r"

    v_row = await asyncio.to_thread(
        _fetch_one,
        conn,
        "SELECT MAX(version) FROM chat_messages WHERE parent_user_message_id = ?",
        [parent_user_message_id],
    )
    next_version = (v_row[0] or 1) + 1 if v_row and v_row[0] else 1

    res_data_json = json.dumps(result_table.model_dump(), default=str) if result_table else None
    await asyncio.to_thread(
        conn.execute,
        """INSERT INTO chat_messages
        (id, session_id, role, content, created_at, sql_generated, sql_execution_ms, llm_generation_ms,
         token_count_input, token_count_output, result_row_count, parent_user_message_id, result_data_json, version,
            sql_gen_ms, summary_gen_ms, total_ms, model_name, confidence_score, chart_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        [
            assistant_msg_id,
            session_id,
            "assistant",
            nl_summary,
            now2,
            sql,
            sql_exec_ms,
            sql_gen_ms + summary_gen_ms,
            total_input_tokens,
            total_output_tokens,
            total_db_rows,
            parent_user_message_id,
            res_data_json,
            next_version,
            sql_gen_ms,
            summary_gen_ms,
            total_ms,
            model_name,
            confidence,
            chart_url,
        ],
    )
    await asyncio.to_thread(
        conn.execute, "UPDATE chat_sessions SET updated_at = ? WHERE id = ?", [now2, session_id]
    )

    if result_rows and followups:
        await asyncio.to_thread(
            conn.execute,
            "UPDATE chat_messages SET followups_json = ? WHERE id = ?",
            [json.dumps(followups), assistant_msg_id],
        )

    if session_title and nl_summary and not _is_error_response(nl_summary):
        session_title = await asyncio.to_thread(
            _finalize_title, conn, session_id, title_candidate, session_title
        )
    else:
        session_title = None
    await _broadcast_ws_event(session_id, {"type": "chat_status", "status": "complete"})

    return ChatMessageResponse(
        id=assistant_msg_id,
        session_id=session_id,
        role="assistant",
        content=nl_summary,
        is_error=_is_error_response(nl_summary),
        created_at=now2,
        sql_generated=sql,
        sql_execution_ms=sql_exec_ms,
        llm_generation_ms=sql_gen_ms + summary_gen_ms,
        token_count_input=total_input_tokens,
        token_count_output=total_output_tokens,
        result_row_count=total_db_rows,
        result_data=result_table,
        referenced_files=effective_refs,
        session_title=session_title,
        context_usage=plan.usage,
        parent_user_message_id=parent_user_message_id,
        version=next_version,
        sql_gen_ms=sql_gen_ms,
        summary_gen_ms=summary_gen_ms,
        total_ms=total_ms,
        model_name=model_name,
        confidence_score=confidence,
        followups=followups,
        chart_url=chart_url,
    )


def delete_message_branch(session_id: str, message_id: str) -> None:
    """Deletes a message and all subsequent messages in the same session."""
    conn = get_connection()
    row = conn.execute("SELECT created_at FROM chat_messages WHERE id = ?", [message_id]).fetchone()
    if not row:
        raise ValueError("Message not found")
    target_time = row[0]
    conn.execute(
        "DELETE FROM chat_messages WHERE session_id = ? AND created_at >= ?",
        [session_id, target_time],
    )
    conn.execute("UPDATE chat_sessions SET updated_at = ? WHERE id = ?", [_now(), session_id])


def _apply_question_edit(
    session_id: str, message_id: str, content: str, referenced_files: list[str]
) -> None:
    with get_connection() as conn:
        conn.begin()
        row = conn.execute(
            "SELECT created_at FROM chat_messages WHERE session_id = ? AND id = ? AND role = 'user'",
            [session_id, message_id],
        ).fetchone()
        if row is None:
            raise ValueError("Message not found")
        conn.execute(
            "DELETE FROM chat_messages WHERE session_id = ? AND created_at >= ? AND id <> ?",
            [session_id, row[0], message_id],
        )
        conn.execute(
            "UPDATE chat_messages SET content = ?, referenced_files_json = ? WHERE id = ?",
            [content, json.dumps(referenced_files), message_id],
        )
        conn.commit()


async def edit_user_message(
    session_id: str, message_id: str, new_content: str, referenced_files: list[str]
) -> ChatMessageResponse:
    """Replace a question's content while keeping its ID available for a retry."""
    await asyncio.to_thread(
        _apply_question_edit, session_id, message_id, new_content, referenced_files
    )
    return await regenerate_response(session_id, new_content, referenced_files, message_id)
