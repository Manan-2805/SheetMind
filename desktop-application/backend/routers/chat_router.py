"""Module containing chat_router functionality."""

import asyncio
from collections.abc import Coroutine
from typing import Any, Literal, TypeVar

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from models import chat_history_models, chat_models, chat_source_models, export_models
from schemas.chat_schemas import (
    ChatMessagePage,
    ChatMessageResponse,
    ChatSearchResponse,
    ChatSessionCreate,
    ChatSessionResponse,
    ChatSessionUpdate,
    ChatSourcesUpdate,
    ChatSuggestionsRequest,
    ChatSuggestionsResponse,
    ResultTable,
    SavedChatSources,
    SendMessageRequest,
)
from schemas.export_schemas import ExportResponse
from services import chart_service
from services.chat_suggestions import get_suggestions, prioritize_chat
from services.llm_client import ProviderRequestError

router = APIRouter(prefix="/chat", tags=["chat"])

CHAT_TIMEOUT_SECONDS = 85
T = TypeVar("T")


async def _wait_for_disconnect(request: Request) -> None:
    while (await request.receive())["type"] != "http.disconnect":
        continue


async def _until_disconnect(
    request: Request, generation: Coroutine[Any, Any, ChatMessageResponse]
) -> ChatMessageResponse | Response:
    with prioritize_chat():
        return await _wait_for_work(request, generation)


async def _wait_for_work(request: Request, generation: Coroutine[Any, Any, T]) -> T | Response:
    work = asyncio.create_task(generation)
    disconnect = asyncio.create_task(_wait_for_disconnect(request))
    try:
        done, _ = await asyncio.wait(
            (work, disconnect), timeout=CHAT_TIMEOUT_SECONDS, return_when=asyncio.FIRST_COMPLETED
        )
        if work in done:
            return work.result()
        if disconnect in done:
            return Response(status_code=499)
        raise ProviderRequestError(
            "Chat timed out. Try a simpler question or choose a faster model.",
            cause="ChatDeadline",
            timed_out=True,
        )
    finally:
        for task in (work, disconnect):
            if not task.done():
                task.cancel()
        await asyncio.gather(work, disconnect, return_exceptions=True)


@router.post("/suggestions", response_model=ChatSuggestionsResponse)
async def chat_suggestions(body: ChatSuggestionsRequest, request: Request):
    """Get source-specific starters, optionally refreshing the model-generated pool."""
    return await _wait_for_work(request, get_suggestions(body.sheet_ids, body.refresh))


class ChartGenerateRequest(BaseModel):
    """Schema or class representation for ChartGenerateRequest."""

    data: list[dict[str, Any]]
    chart_type: str
    x_key: str
    y_key: str
    title: str = "Chart"
    colors: list[str] | None = None
    output_format: Literal["png", "svg"] = "png"
    save_export: bool = False
    session_id: str | None = None
    query_id: str | None = None
    value_key: str | None = None


@router.post("/charts/generate")
async def generate_chart_endpoint(body: ChartGenerateRequest):
    """Execute the generate_chart_endpoint operation."""
    try:
        buf = chart_service.generate_chart(
            data=body.data,
            chart_type=body.chart_type,
            x_key=body.x_key,
            y_key=body.y_key,
            title=body.title,
            colors=body.colors,
            output_format=body.output_format,
            value_key=body.value_key,
        )
        if body.save_export:
            await asyncio.to_thread(
                export_models.create,
                body.title,
                body.output_format,
                lambda path: path.write_bytes(buf.getvalue()),
                session_id=body.session_id,
                query_id=body.query_id,
            )
        media_type = "image/png" if body.output_format == "png" else "image/svg+xml"
        return StreamingResponse(buf, media_type=media_type)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/sessions", response_model=list[ChatSessionResponse])
def get_chat_sessions() -> list[ChatSessionResponse]:
    """Execute the get_chat_sessions operation."""
    return chat_models.get_sessions()


@router.post("/sessions", response_model=ChatSessionResponse)
def create_chat_session(
    body: ChatSessionCreate = ChatSessionCreate(),
) -> ChatSessionResponse:
    """Execute the create_chat_session operation."""
    return chat_models.create_session(body.title, body.source_sheet_ids)


@router.get("/sessions/{session_id}/sources", response_model=SavedChatSources)
def get_chat_sources(session_id: str) -> SavedChatSources:
    """Return the conversation's selected sheets."""
    try:
        sheets = chat_source_models.get_chat_sources(session_id)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    return SavedChatSources(sheet_ids=sheets)


@router.put("/sessions/{session_id}/sources", response_model=SavedChatSources)
def set_chat_sources(session_id: str, body: ChatSourcesUpdate) -> SavedChatSources:
    """Save sources for future turns in the conversation."""
    try:
        sheets = chat_source_models.set_chat_sources(session_id, body.sheet_ids)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if sheets is None:
        raise HTTPException(404, "Chat session not found.")
    return SavedChatSources(sheet_ids=sheets)


@router.get("/sessions/{session_id}/message-page", response_model=ChatMessagePage)
def get_message_page(
    session_id: str,
    limit: int = Query(default=8, ge=1, le=8),
    before: str | None = Query(default=None, max_length=100),
    focus: str | None = Query(default=None, max_length=100),
) -> ChatMessagePage:
    """Load a bounded window of conversation turns."""
    if before and focus:
        raise HTTPException(400, "Use a page cursor or a focus message.")
    try:
        return chat_history_models.get_message_page(session_id, limit, before, focus)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("/search", response_model=ChatSearchResponse)
def search_history(q: str = Query(max_length=120)) -> ChatSearchResponse:
    """Search titles and user questions across the current local profile."""
    return chat_history_models.search_history(q)


@router.post(
    "/sessions/{session_id}/messages",
    response_model=ChatMessageResponse,
)
async def create_message(
    session_id: str,
    body: SendMessageRequest,
    request: Request,
) -> ChatMessageResponse | Response:
    """Execute the create_message operation."""
    if len(body.content) > 2000:
        raise HTTPException(
            status_code=400,
            detail="Message content cannot exceed 2000 characters.",
        )
    try:
        return await _until_disconnect(
            request,
            chat_models.create_message(
                session_id=session_id,
                content=body.content,
                source_sheet_ids=body.source_sheet_ids,
                user_message_id=body.user_message_id,
            ),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/sessions/{session_id}", response_model=ChatSessionResponse)
def update_session(session_id: str, body: ChatSessionUpdate) -> ChatSessionResponse:
    """Execute the update_session operation."""
    return chat_models.update_session(session_id, title=body.title, is_favorite=body.is_favorite)


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str):
    """Execute the delete_session operation."""
    chat_models.delete_session(session_id)
    return {"status": "success"}


class FeedbackRequest(BaseModel):
    """Schema or class representation for FeedbackRequest."""

    feedback: str  # "like" | "dislike"
    reason: str | None = None


@router.get("/messages/{message_id}/data", response_model=ResultTable)
def get_message_data(message_id: str, page: int = 1, page_size: int | None = None) -> ResultTable:
    """Execute the get_message_data operation."""
    try:
        return chat_models.get_message_data(message_id, page=page, page_size=page_size)
    except ValueError as exc:
        message = str(exc)
        status = 404 if "not found" in message.lower() else 400
        raise HTTPException(status_code=status, detail=message) from exc


@router.post("/messages/{message_id}/export", response_model=ExportResponse)
def export_message(message_id: str) -> ExportResponse:
    """Execute the export_message operation."""
    try:
        return chat_models.export_message(message_id)
    except ValueError as exc:
        message = str(exc)
        status = 404 if "not found" in message.lower() else 400
        raise HTTPException(status_code=status, detail=message) from exc


@router.put("/messages/{message_id}/feedback")
def set_message_feedback(message_id: str, body: FeedbackRequest):
    """Execute the set_message_feedback operation."""
    chat_models.set_message_feedback(message_id, body.feedback, body.reason)
    return {
        "status": "success",
        "message_id": message_id,
        "feedback": body.feedback,
        "reason": body.reason,
    }


class RegenerateRequest(BaseModel):
    """Schema or class representation for RegenerateRequest."""

    parent_user_message_id: str
    reason: str = Field(default="", max_length=200)
    instruction: str = Field(default="", max_length=2000)


@router.post("/sessions/{session_id}/regenerate", response_model=ChatMessageResponse)
async def regenerate_message(
    session_id: str, body: RegenerateRequest, request: Request
) -> ChatMessageResponse | Response:
    """Generate another answer using the stored question and selection."""
    try:
        return await _until_disconnect(
            request,
            chat_models.regenerate_response(
                session_id, body.parent_user_message_id, body.reason, body.instruction
            ),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class EditMessageRequest(BaseModel):
    """A replacement question and its explicitly selected sources."""

    content: str
    source_sheet_ids: list[str] = Field(max_length=500)


@router.put("/sessions/{session_id}/messages/{message_id}", response_model=ChatMessageResponse)
async def edit_message(
    session_id: str, message_id: str, body: EditMessageRequest, request: Request
) -> ChatMessageResponse | Response:
    """Execute the edit_message operation."""
    if len(body.content) > 2000:
        raise HTTPException(
            status_code=400,
            detail="Message content cannot exceed 2000 characters.",
        )
    try:
        return await _until_disconnect(
            request,
            chat_models.edit_user_message(
                session_id=session_id,
                message_id=message_id,
                new_content=body.content,
                source_sheet_ids=body.source_sheet_ids,
            ),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.delete("/sessions/{session_id}/messages/{message_id}")
def delete_message_branch(session_id: str, message_id: str):
    """Execute the delete_message_branch operation."""
    try:
        chat_models.delete_message_branch(session_id, message_id)
        return {"status": "success"}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
