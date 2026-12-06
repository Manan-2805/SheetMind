"""Module containing data_sources_router functionality."""

import asyncio
import os
import re
import urllib.parse
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock
from typing import Literal

import aiofiles
import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

import models.data_source_models as ds_models
from dependencies import current_username
from models.chat_models import broadcast_datasource_status
from schemas.common_schemas import SuccessResponse
from schemas.data_source_schemas import (
    DataSourceResponse,
    PreviewResponse,
)
from services.background_tasks import ImportQueue
from services.duckdb_service import get_connection
from services.excel_editor_service import EditorError, get_file_version, workbook_lock
from services.source_downloads import convert_csv, format_download
from services.storage_service import get_uploads_dir


class UrlUploadRequest(BaseModel):
    """Schema or class representation for UrlUploadRequest."""

    url: str


router = APIRouter(prefix="/data-sources", tags=["data-sources"])


MAX_UPLOAD_BYTES = 200 * 1024 * 1024
UPLOAD_CHUNK_BYTES = 1024 * 1024
_DOWNLOAD_TIMEOUT_SECONDS = 30


class UploadLimitExceeded(MultiPartException):
    """The multipart request exceeded its upload allowance."""


def _upload_limit() -> int:
    configured = os.environ.get("MAX_UPLOAD_BYTES")
    return max(1, int(configured)) if configured else MAX_UPLOAD_BYTES


def _supported_filename(filename: str) -> tuple[str, str]:
    name = filename.replace("\\", "/").rsplit("/", 1)[-1]
    extension = Path(name).suffix.lower()
    if extension not in {".csv", ".xlsx"}:
        raise HTTPException(status_code=415, detail="Only .csv and .xlsx files are supported.")
    return name, extension


async def _limited_request_stream(request: Request, maximum: int) -> AsyncIterator[bytes]:
    received = 0
    async for chunk in request.stream():
        received += len(chunk)
        if received > maximum + UPLOAD_CHUNK_BYTES:
            raise UploadLimitExceeded(f"Upload exceeds the {maximum}-byte limit.")
        yield chunk


async def _file_chunks(file: UploadFile) -> AsyncIterator[bytes]:
    while chunk := await file.read(UPLOAD_CHUNK_BYTES):
        yield chunk


def _register_upload(
    file_id: str, filename: str, path: Path, uploaded_at: datetime, size: int
) -> None:
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO excel_files (id, original_filename, stored_path, uploaded_at, "
            "file_size_bytes, status) VALUES (?, ?, ?, ?, ?, ?)",
            [file_id, filename, str(path), uploaded_at, size, "pending"],
        )


async def _store_upload(
    filename: str, chunks: AsyncIterator[bytes], limit: int, queue: ImportQueue
) -> DataSourceResponse:
    name, extension = _supported_filename(filename)
    username = current_username.get("default")
    file_id = f"ds-{uuid.uuid4().hex[:8]}"
    stem = re.sub(r"[^a-zA-Z0-9_]", "_", Path(name).stem)[:120] or "upload"
    path = get_uploads_dir(username) / f"{file_id}_{stem}{extension}"
    size = 0
    uploaded_at = datetime.now(UTC)
    try:
        async with aiofiles.open(path, "xb") as output:
            async for chunk in chunks:
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, f"Upload exceeds the {limit}-byte limit.")
                await output.write(chunk)
    except FileExistsError:
        raise
    except BaseException:
        path.unlink(missing_ok=True)
        raise

    registration = asyncio.create_task(
        asyncio.to_thread(_register_upload, file_id, name, path, uploaded_at, size)
    )
    try:
        await asyncio.shield(registration)
    except asyncio.CancelledError:
        try:
            await registration
        except Exception:
            path.unlink(missing_ok=True)
            raise
        queue.put_nowait((username, file_id, str(path)))
        raise
    except Exception:
        path.unlink(missing_ok=True)
        raise

    queue.put_nowait((username, file_id, str(path)))
    await broadcast_datasource_status()
    return DataSourceResponse(
        id=file_id,
        original_filename=name,
        uploaded_at=uploaded_at,
        num_sheets=0,
        file_size_bytes=size,
        status="pending",
        sheets=[],
    )


@router.get("", response_model=list[DataSourceResponse])
def get_data_sources() -> list[DataSourceResponse]:
    """Execute the get_data_sources operation."""
    return ds_models.get_all()


@router.post(
    "/upload",
    response_model=DataSourceResponse,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def upload_data_source(request: Request) -> DataSourceResponse:
    """Validate multipart size before spooling and store the file in chunks."""
    if request.headers.get("content-type", "").split(";", 1)[0].lower() != "multipart/form-data":
        raise HTTPException(415, "Expected a multipart file upload.")
    limit = _upload_limit()
    parser = MultiPartParser(
        request.headers, _limited_request_stream(request, limit), max_files=1, max_fields=0
    )
    try:
        form = await parser.parse()
    except UploadLimitExceeded as exc:
        raise HTTPException(413, exc.message) from exc
    except MultiPartException as exc:
        raise HTTPException(400, "Invalid multipart file upload.") from exc
    try:
        file = form.get("file")
        if not isinstance(file, UploadFile) or not file.filename:
            raise HTTPException(400, "A file is required.")
        return await _store_upload(
            file.filename, _file_chunks(file), limit, request.app.state.import_queue
        )
    finally:
        await form.close()


@router.post("/upload-from-url", response_model=DataSourceResponse)
async def upload_from_url(body: UrlUploadRequest, request: Request) -> DataSourceResponse:
    """Stream an HTTP or HTTPS file using the same type and byte limits."""
    try:
        parsed = urllib.parse.urlsplit(body.url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("Unsupported URL")
    except ValueError as exc:
        raise HTTPException(400, "An HTTP or HTTPS URL is required.") from exc
    filename, _ = _supported_filename(urllib.parse.unquote(parsed.path))
    try:
        async with (
            asyncio.timeout(_DOWNLOAD_TIMEOUT_SECONDS),
            httpx.AsyncClient(timeout=_DOWNLOAD_TIMEOUT_SECONDS) as client,
            client.stream("GET", body.url) as response,
        ):
            response.raise_for_status()
            return await _store_upload(
                filename,
                response.aiter_bytes(chunk_size=UPLOAD_CHUNK_BYTES),
                _upload_limit(),
                request.app.state.import_queue,
            )
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise HTTPException(408, "The download timed out after 30 seconds.") from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        raise HTTPException(400, "Could not download the file from the URL.") from exc


@router.delete("/{source_id}", response_model=SuccessResponse)
async def delete_data_source(source_id: str) -> SuccessResponse:
    """Execute the delete_data_source operation."""
    await asyncio.to_thread(ds_models.delete, source_id)
    await broadcast_datasource_status()
    return SuccessResponse(success=True)


@router.get("/{source_id}/preview", response_model=PreviewResponse)
def preview_data_source(
    source_id: str,
    sheet: str | None = Query(default=None),
) -> PreviewResponse:
    """Execute the preview_data_source operation."""
    try:
        return ds_models.get_preview(source_id, sheet)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


_conversion_lock = Lock()


def _convert_source(source_id: str, username: str) -> tuple[str, tuple[str, str, str] | None]:
    with _conversion_lock, get_connection() as conn:
        row = conn.execute(
            "SELECT stored_path FROM excel_files WHERE id = ?", [source_id]
        ).fetchone()
        if not row:
            raise EditorError(404, "Source not found.")
        with workbook_lock(Path(row[0]).resolve()):
            filename, original = get_file_version(conn, source_id)
            if original.suffix.lower() != ".csv":
                raise EditorError(415, "Only CSV sources can be converted to Excel.")
            existing = conn.execute(
                "SELECT id FROM excel_files WHERE converted_from = ?", [source_id]
            ).fetchone()
            if existing:
                return existing[0], None
            stem = f"{Path(filename).stem} (converted)"
            name = f"{stem}.xlsx"
            suffix = 2
            while conn.execute(
                "SELECT 1 FROM excel_files WHERE original_filename = ?", [name]
            ).fetchone():
                name = f"{stem} {suffix}.xlsx"
                suffix += 1
            file_id = f"ds-{uuid.uuid4().hex[:8]}"
            target = get_uploads_dir(username) / f"{file_id}_converted.xlsx"
            try:
                convert_csv(original, target)
                conn.execute(
                    """INSERT INTO excel_files (id, original_filename, stored_path, uploaded_at,
                       status, file_size_bytes, converted_from)
                       VALUES (?, ?, ?, ?, 'pending', ?, ?)""",
                    [
                        file_id,
                        name,
                        str(target),
                        datetime.now(UTC),
                        target.stat().st_size,
                        source_id,
                    ],
                )
            except Exception:
                target.unlink(missing_ok=True)
                raise
    from_queue = (username, file_id, str(target))
    return file_id, from_queue


@router.post("/{source_id}/convert", response_model=DataSourceResponse)
async def convert_source(source_id: str, request: Request) -> DataSourceResponse:
    """Create one independently editable workbook from an uploaded CSV."""
    conversion = asyncio.create_task(
        asyncio.to_thread(_convert_source, source_id, current_username.get("default"))
    )
    try:
        file_id, queued = await asyncio.shield(conversion)
    except asyncio.CancelledError:
        _, queued = await conversion
        if queued:
            request.app.state.import_queue.put_nowait(queued)
        raise
    except EditorError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    if queued:
        request.app.state.import_queue.put_nowait(queued)
        await broadcast_datasource_status()
    source = next(
        (source for source in await asyncio.to_thread(ds_models.get_all) if source.id == file_id),
        None,
    )
    if source is None:
        raise HTTPException(404, "The converted source was removed.")
    return source


@router.get("/{source_id}/download")
def download_source(
    source_id: str,
    file_format: Literal["original", "current", "xlsx", "csv", "json"] = Query(alias="format"),
    sheet_id: str | None = None,
) -> FileResponse:
    """Download an original, complete workbook, or explicitly chosen sheet."""
    try:
        with get_connection() as conn:
            filename, source = get_file_version(conn, source_id)
            if file_format == "original":
                return FileResponse(source, filename=filename)
            if source.suffix.lower() == ".xlsx" and file_format == "current":
                current = conn.execute(
                    "SELECT id FROM source_versions WHERE excel_file_id = ? ORDER BY version DESC LIMIT 1",
                    [source_id],
                ).fetchone()
                _, path = get_file_version(conn, source_id, current[0])
                return FileResponse(path, filename=filename)
            if (source.suffix.lower() == ".csv" and file_format == "current") or (
                source.suffix.lower() == ".xlsx" and file_format == "xlsx"
            ):
                raise EditorError(415, "This format is unavailable for the selected source.")
            sheet = ""
            if source.suffix.lower() == ".xlsx":
                rows = conn.execute(
                    "SELECT id, sheet_name FROM excel_sheets WHERE excel_file_id = ?", [source_id]
                ).fetchall()
                sheet = next((name for key, name in rows if key == sheet_id), "")
                if not sheet and sheet_id is None and len(rows) == 1:
                    sheet = rows[0][1]
                if not sheet:
                    raise EditorError(400, "Select a sheet to download.")
                current = conn.execute(
                    "SELECT id FROM source_versions WHERE excel_file_id = ? ORDER BY version DESC LIMIT 1",
                    [source_id],
                ).fetchone()
                _, source = get_file_version(conn, source_id, current[0])
            path = format_download(source, file_format, sheet)
        return FileResponse(
            path,
            filename=f"{Path(filename).stem}{f' - {sheet}' if sheet else ''}.{file_format}",
            background=BackgroundTask(path.unlink, missing_ok=True),
        )
    except EditorError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
