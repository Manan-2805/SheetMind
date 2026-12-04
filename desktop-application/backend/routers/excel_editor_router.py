"""Module containing excel_editor_router functionality."""

import asyncio

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from httpx import HTTPError, HTTPStatusError, TimeoutException
from pydantic import ValidationError

from models.settings_models import get_settings
from schemas.common_schemas import SuccessResponse
from schemas.excel_editor_schemas import (
    ApplyRequest,
    DraftApplyRequest,
    DraftRequest,
    DraftRestoreRequest,
    DraftSyncRequest,
    DraftVersion,
    FileListResponse,
    HistoryResponse,
    MutationRequest,
    MutationResponse,
    OpenDraftResponse,
    OpenFileResponse,
    RestoreRequest,
    SaveRequest,
    SheetData,
)
from schemas.excel_operations import MutationPlan
from services import excel_draft_service as drafts
from services.excel_editor_service import (
    EditorError,
    apply_mutation_to_disk,
    get_available_files,
    get_edit_history,
    get_workbook_download,
    load_mutation_frame,
    open_excel_file,
    open_excel_sheet,
    restore_backup,
    save_manual_edits,
)
from services.excel_mutation_service import (
    build_mutation_prompt,
    dry_run_mutation,
    missing_formula_calculation,
)
from services.llm_client import (
    ProviderRequestError,
    complete_openai,
    llm_clients,
    unwrap_json_fence,
)
from services.logging_service import get_logger
from services.prompt_debug_service import append_debug_response, write_debug_prompt

router = APIRouter(prefix="/excel-editor", tags=["excel-editor"])


@router.get("/files", response_model=FileListResponse)
def list_files():
    """Execute the list_files operation."""
    files = get_available_files()
    return FileListResponse(files=files)


@router.get("/open", response_model=OpenFileResponse)
def open_file(file_id: str):
    """Execute the open_file operation."""
    if not file_id:
        raise HTTPException(status_code=400, detail="fileId is required")

    try:
        return OpenFileResponse(**open_excel_file(file_id))
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/download")
def download_workbook(file_id: str) -> FileResponse:
    """Download the current saved workbook with its original file name."""
    try:
        filename, path = get_workbook_download(file_id)
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return FileResponse(
        path,
        filename=filename,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@router.get("/sheet-data", response_model=SheetData)
def get_sheet_data(file_id: str, sheet_name: str):
    """Execute the get_sheet_data operation."""
    if not file_id or not sheet_name:
        raise HTTPException(status_code=400, detail="fileId and sheetName are required")

    try:
        return open_excel_sheet(file_id, sheet_name)
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/mutate", response_model=MutationResponse)
async def mutate_file(body: MutationRequest):
    # 1. Build prompt
    """Execute the mutate_file operation."""
    try:
        if body.draftRevision is None:
            df = await asyncio.to_thread(
                load_mutation_frame,
                body.fileId,
                body.sheetName,
                len(body.currentRows),
                body.columns,
            )
        else:
            df = await asyncio.to_thread(
                drafts.draft_frame, body.fileId, body.sheetName, body.draftRevision
            )
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    question = missing_formula_calculation(body.userInstruction)
    if question:
        return MutationResponse(
            operationType="formula_injection",
            operations=[],
            operationSummary=question,
            confidence=5,
            diffRows=[],
            affectedRowCount=0,
            followupSuggestions=[],
        )
    col_types = {col: str(df[col].dtype) for col in df.columns}
    sample_rows = df.head(5).values.tolist()

    prompt_msgs = build_mutation_prompt(
        user_instruction=body.userInstruction,
        sheet_name=body.sheetName,
        columns=list(df.columns),
        col_types=col_types,
        sample_rows=sample_rows,
        row_count=len(df),
    )
    debug_path = write_debug_prompt(prompt_msgs, "EXCEL_MUTATION")

    # 2. Call LLM
    settings = await asyncio.to_thread(get_settings)
    try:
        if settings.llm_provider == "openai":
            response = await complete_openai(
                settings.openai,
                messages=prompt_msgs,
                temperature=0.0,
                json_object=True,
                interactive=True,
            )
            llm_response_text = response.choices[0].message.content
        else:
            url = settings.ollama.url.rstrip("/")
            client = llm_clients.ollama()
            resp = await client.post(
                f"{url}/api/generate",
                json={
                    "model": settings.ollama.model,
                    "system": prompt_msgs[0]["content"],
                    "prompt": prompt_msgs[1]["content"],
                    "stream": False,
                    "format": MutationPlan.model_json_schema(),
                    "options": {"temperature": 0},
                },
                timeout=60.0,
            )
            resp.raise_for_status()
            llm_response_text = resp.json()["response"]
    except ProviderRequestError as exc:
        raise HTTPException(status_code=504 if exc.timed_out else 502, detail=str(exc)) from exc
    except TimeoutException as exc:
        raise HTTPException(status_code=504, detail="Ollama timed out preparing the edit.") from exc
    except HTTPStatusError as exc:
        detail = (
            "Ollama could not find the selected model. Check the model name in Settings."
            if exc.response.status_code == 404
            else "Ollama could not generate an edit. Check the model in Settings."
        )
        raise HTTPException(status_code=502, detail=detail) from exc
    except HTTPError as exc:
        raise HTTPException(
            status_code=502, detail="Could not reach Ollama. Check its URL in Settings."
        ) from exc
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Ollama returned an invalid response.") from exc

    try:
        plan = MutationPlan.model_validate_json(unwrap_json_fence(llm_response_text or ""))
    except ValidationError as exc:
        get_logger().warning("The LLM returned an invalid spreadsheet edit plan")
        raise HTTPException(status_code=502, detail="LLM returned an invalid editing plan") from exc

    append_debug_response(debug_path, plan.model_dump(), "EXCEL_MUTATION RESPONSE")
    try:
        diff_rows, modified = await asyncio.to_thread(dry_run_mutation, df, plan.operations)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    unchanged = (
        not diff_rows and df.index.equals(modified.index) and df.columns.equals(modified.columns)
    )
    return MutationResponse(
        operationType=plan.operation_type,
        operations=[] if unchanged else plan.operations,
        operationSummary=(
            "The requested edit did not change any cells."
            if unchanged and plan.operations
            else plan.operation_summary
        ),
        confidence=plan.confidence,
        diffRows=diff_rows,
        affectedRowCount=len({row["rowIndex"] for row in diff_rows}),
        followupSuggestions=plan.followup_suggestions,
    )


@router.post("/apply", response_model=SuccessResponse)
def apply_mutation(body: ApplyRequest):
    """Revalidate and apply the proposed operations."""
    if not body.operations:
        raise HTTPException(status_code=400, detail="There is no edit to apply.")
    try:
        apply_mutation_to_disk(
            file_id=body.fileId,
            sheet_name=body.sheetName,
            operations=body.operations,
            current_rows=body.currentRows,
            columns=body.columns,
        )
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return SuccessResponse(success=True)


@router.post("/save", response_model=SuccessResponse)
def save_edits(body: SaveRequest):
    """Execute the save_edits operation."""
    try:
        save_manual_edits(
            file_id=body.fileId, sheets=body.sheets, formatting_map=body.formattingMap
        )
        return SuccessResponse(success=True)
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/history/{file_id}", response_model=HistoryResponse)
def get_history(file_id: str):
    """Execute the get_history operation."""
    history = get_edit_history(file_id)
    return HistoryResponse(history=history)


@router.post("/restore", response_model=SuccessResponse)
def restore(body: RestoreRequest):
    """Restore the selected workbook revision."""
    try:
        restore_backup(body.fileId, body.historyId)
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return SuccessResponse(success=True)


def _draft_operation(operation, *args):
    try:
        return operation(*args)
    except EditorError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/draft/open", response_model=OpenDraftResponse)
def open_draft(file_id: str):
    """Open or recover a workbook draft."""
    return _draft_operation(drafts.open_draft, file_id)


@router.get("/draft/sheet", response_model=SheetData)
def get_draft_sheet(file_id: str, sheet_name: str, revision: str):
    """Read a sheet from a particular workbook draft revision."""
    return _draft_operation(drafts.read_draft_sheet, file_id, sheet_name, revision)


@router.post("/draft/sync", response_model=DraftVersion)
def sync_draft(body: DraftSyncRequest):
    """Persist a manual edit to the workbook draft."""
    return _draft_operation(
        drafts.sync_draft, body.fileId, body.revision, body.sheets, body.formattingMap
    )


@router.post("/draft/apply", response_model=DraftVersion)
def apply_draft(body: DraftApplyRequest):
    """Apply an AI proposal to the current draft."""
    return _draft_operation(
        drafts.apply_draft, body.fileId, body.revision, body.sheetName, body.operations
    )


@router.post("/draft/save", response_model=DraftVersion)
def save_draft(body: DraftRequest):
    """Publish all workbook draft changes together."""
    return _draft_operation(drafts.save_draft, body.fileId, body.revision)


@router.post("/draft/discard", response_model=DraftVersion)
def discard_draft(body: DraftRequest):
    """Discard unpublished edits."""
    return _draft_operation(drafts.discard_draft, body.fileId, body.revision)


@router.post("/draft/restore", response_model=DraftVersion)
def restore_draft(body: DraftRestoreRequest):
    """Load an older revision into the draft."""
    return _draft_operation(drafts.restore_draft, body.fileId, body.revision, body.historyId)


@router.get("/draft/download")
def download_draft(file_id: str) -> FileResponse:
    """Download a copy of unpublished edits."""
    filename, path = _draft_operation(drafts.get_draft_download, file_id)
    return FileResponse(
        path,
        filename=filename,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
