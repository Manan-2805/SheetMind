"""Module containing chat_schemas functionality."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ResultColumn(BaseModel):
    """Schema or class representation for ResultColumn."""

    key: str
    label: str


class ResultTable(BaseModel):
    """Schema or class representation for ResultTable."""

    columns: list[ResultColumn]
    rows: list[dict[str, Any]]
    total_rows: int
    page: int = 1
    page_size: int = 500
    total_pages: int = 1


class ChatSessionResponse(BaseModel):
    """Schema or class representation for ChatSessionResponse."""

    id: str
    title: str
    created_at: datetime
    updated_at: datetime
    is_favorite: bool
    message_count: int | None = None


class ChatMessageResponse(BaseModel):
    """Schema or class representation for ChatMessageResponse."""

    id: str
    session_id: str
    role: str
    content: str
    created_at: datetime
    sql_generated: str | None = None
    sql_execution_ms: int | None = None
    llm_generation_ms: int | None = None
    token_count_input: int | None = None
    token_count_output: int | None = None
    confidence_score: int | None = None
    result_row_count: int | None = None
    result_data: ResultTable | None = None
    nl_summary: str | None = None
    referenced_files: list[str] | None = None
    session_title: str | None = None
    parent_user_message_id: str | None = None
    feedback: str | None = None
    feedback_reason: str | None = None
    version: int | None = 1
    sql_gen_ms: int | None = None
    summary_gen_ms: int | None = None
    total_ms: int | None = None
    model_name: str | None = None
    followups: list[str] | None = None
    confidence_score: int | None = None
    is_typing: bool | None = None
    is_error: bool = False
    context_usage: "ChatContextUsage | None" = None
    chart_url: str | None = None


class SendMessageRequest(BaseModel):
    """Schema or class representation for SendMessageRequest."""

    content: str
    referenced_files: list[str] = []
    parent_user_message_id: str | None = None
    user_message_id: str | None = Field(default=None, pattern=r"^msg-[0-9a-f]{32}-u$")


class ChatSessionCreate(BaseModel):
    """Schema or class representation for ChatSessionCreate."""

    title: str | None = None
    source_sheet_ids: list[str] | None = None


class SavedChatSources(BaseModel):
    """The sheet IDs available to a conversation."""

    sheet_ids: list[str] | None


class ChatSourcesUpdate(BaseModel):
    """Request to choose the sheets available in future chat turns."""

    sheet_ids: list[str]


class ChatSessionUpdate(BaseModel):
    """Schema or class representation for ChatSessionUpdate."""

    title: str | None = None
    is_favorite: bool | None = None


class ChatSuggestionsRequest(BaseModel):
    """Request questions for a set of imported sheets."""

    sheet_ids: list[str] | None = Field(default=None, max_length=500)
    refresh: bool = False


class ChatSuggestion(BaseModel):
    """A question grounded in the selected worksheets."""

    text: str = Field(min_length=5, max_length=220)
    sheet_ids: list[str] = Field(min_length=1, max_length=8)


class ChatSuggestionsResponse(BaseModel):
    """The current pool and whether it can be refreshed in the background."""

    suggestions: list[ChatSuggestion]
    needs_refresh: bool = False


class ChatMessagePage(BaseModel):
    """An ordered page of whole conversation turns."""

    messages: list[ChatMessageResponse]
    previous_cursor: str | None = None
    has_newer: bool = False


class ChatQuestionMatch(BaseModel):
    """A stored user message and the conversation it belongs to."""

    message_id: str
    session_id: str
    title: str
    excerpt: str


class ChatSearchResponse(BaseModel):
    """Title and user-question matches in the current profile."""

    conversations: list[ChatSessionResponse]
    questions: list[ChatQuestionMatch]


class PromptSection(BaseModel):
    """A read-only view of a prompt component and its estimated cost."""

    name: str
    text: str
    tokens: int


class ChatContextUsage(BaseModel):
    """The next chat request's estimated effective context and budget."""

    sections: list[PromptSection]
    estimated_input_tokens: int
    input_budget: int
    context_window: int | None = None
    response_reserve: int
    compacted: bool = False
    history_omitted: bool = False
    over_budget: bool = False
    provider_prompt_tokens: int | None = None


class ChatContextRequest(BaseModel):
    """Preview a pending chat request without running a model."""

    session_id: str | None = None
    question: str = Field(default="", max_length=50000)
    sheet_ids: list[str] | None = Field(default=None, max_length=500)
    referenced_files: list[str] = Field(default_factory=list, max_length=50)


ChatMessageResponse.model_rebuild()
