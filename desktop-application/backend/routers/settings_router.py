"""Module containing settings_router functionality."""

import asyncio
import json
import time

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response, StreamingResponse
from httpx import HTTPError
from openai import OpenAIError
from pydantic import BaseModel

from models.settings_models import (
    activate_provider_profile,
    clear_chat_history_db,
    delete_all_files_db,
    delete_provider_profile,
    merge_settings,
    save_provider_profile,
)
from models.settings_models import (
    get_settings as db_get_settings,
)
from schemas.settings_schemas import (
    ProviderProfileDraft,
    PublicSettingsResponse,
    PullModelRequest,
    TestLLMRequest,
    UpdateSettingsRequest,
    normalize_ollama_url,
    normalize_provider_url,
)
from services.llm_client import complete_openai, llm_clients, provider_error_message

router = APIRouter(prefix="/settings", tags=["settings"])


class TestLLMResponse(BaseModel):
    """Schema or class representation for TestLLMResponse."""

    success: bool
    provider: str
    latency_ms: int
    message: str
    models: list[str] = []
    context_window: int | None = None


class PullModelResponse(BaseModel):
    """Schema or class representation for PullModelResponse."""

    success: bool
    model: str


class ClearHistoryResponse(BaseModel):
    """Schema or class representation for ClearHistoryResponse."""

    success: bool
    deleted_sessions: int


class DeleteFilesResponse(BaseModel):
    """Schema or class representation for DeleteFilesResponse."""

    success: bool
    deleted_files: int


def _connection_key(body: TestLLMRequest, settings, url: str) -> str:
    key = (body.api_key or "").strip()
    if key:
        return key
    if body.profile_id is not None:
        profile = next((p for p in settings.provider_profiles if p.id == body.profile_id), None)
        return (
            profile.api_key
            if profile and profile.provider == "openai" and profile.url == url
            else ""
        )
    return settings.openai.api_key if settings.openai.base_url == url else ""


@router.post("/discover-models", response_model=list[str])
async def discover_models(body: TestLLMRequest) -> list[str]:
    """List available models without changing the configured provider."""
    settings = await asyncio.to_thread(db_get_settings)
    try:
        if body.provider == "ollama":
            url = normalize_ollama_url(body.url or settings.ollama.url)
            response = await llm_clients.ollama().get(f"{url}/api/tags", timeout=10)
            response.raise_for_status()
            return [item["name"] for item in response.json()["models"]][:300]
        url = normalize_provider_url(body.url or settings.openai.base_url)
        key = _connection_key(body, settings, url)
        if not key:
            raise ValueError("Enter the API key before discovering hosted models.")
        client = llm_clients.openai(key, url).with_options(timeout=10, max_retries=0)
        page = await client.models.list()
        return sorted(model.id for model in page.data)[:300]
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except OpenAIError as exc:
        raise HTTPException(502, provider_error_message(exc)) from exc
    except (HTTPError, TypeError, KeyError) as exc:
        raise HTTPException(
            502, "Could not list models. Check the provider URL and connection."
        ) from exc


@router.get("", response_model=PublicSettingsResponse)
def get_settings() -> PublicSettingsResponse:
    """Execute the get_settings operation."""
    return PublicSettingsResponse.from_stored(db_get_settings())


@router.put("", response_model=PublicSettingsResponse)
def update_settings(body: UpdateSettingsRequest) -> PublicSettingsResponse:
    """Execute the update_settings operation."""
    return PublicSettingsResponse.from_stored(merge_settings(body))


@router.post("/providers", response_model=PublicSettingsResponse)
def create_provider(body: ProviderProfileDraft) -> PublicSettingsResponse:
    """Add a named provider configuration."""
    return PublicSettingsResponse.from_stored(save_provider_profile(body))


@router.put("/providers/{profile_id}", response_model=PublicSettingsResponse)
def update_provider(profile_id: str, body: ProviderProfileDraft) -> PublicSettingsResponse:
    """Edit a saved provider configuration."""
    try:
        return PublicSettingsResponse.from_stored(save_provider_profile(body, profile_id))
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/providers/{profile_id}/activate", response_model=PublicSettingsResponse)
def activate_provider(profile_id: str) -> PublicSettingsResponse:
    """Use a saved provider for subsequent requests."""
    try:
        return PublicSettingsResponse.from_stored(activate_provider_profile(profile_id))
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.delete("/providers/{profile_id}", response_model=PublicSettingsResponse)
def remove_provider(profile_id: str) -> PublicSettingsResponse:
    """Remove a saved model."""
    try:
        return PublicSettingsResponse.from_stored(delete_provider_profile(profile_id))
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/test-llm", response_model=TestLLMResponse)
async def test_llm(body: TestLLMRequest) -> TestLLMResponse:
    """Execute the test_llm operation."""
    t0 = time.perf_counter()
    settings = await asyncio.to_thread(db_get_settings)

    if body.provider == "openai":
        try:
            base_url = normalize_provider_url(
                body.url if body.url is not None else settings.openai.base_url
            )
        except ValueError:
            message = "Use a valid HTTPS API base URL, or HTTP on localhost."
        else:
            model = (body.model if body.model is not None else settings.openai.model).strip()
            api_key = _connection_key(body, settings, base_url)
            if not model or not api_key:
                message = "Enter a model ID and an API key for this provider."
            else:
                candidate = settings.openai.model_copy(
                    update={"api_key": api_key, "base_url": base_url, "model": model}
                )
                try:
                    completion = await complete_openai(
                        candidate,
                        [{"role": "user", "content": "Reply with the single word OK."}],
                        test_connection=True,
                    )
                    if (
                        not completion.choices
                        or not (completion.choices[0].message.content or "").strip()
                    ):
                        raise ValueError("The model did not return text.")
                except (OpenAIError, ValueError, AttributeError) as error:
                    message = provider_error_message(error)
                else:
                    return TestLLMResponse(
                        success=True,
                        provider="openai",
                        latency_ms=int((time.perf_counter() - t0) * 1000),
                        message="The selected model returned a chat completion.",
                        models=[model],
                    )
        return TestLLMResponse(
            success=False,
            provider="openai",
            latency_ms=int((time.perf_counter() - t0) * 1000),
            message=message,
        )

    try:
        ollama_url = normalize_ollama_url(body.url or settings.ollama.url)
        client = llm_clients.ollama()
        response = await client.get(f"{ollama_url}/api/tags", timeout=10.0)
        response.raise_for_status()
        data = response.json()
        model_names = [m["name"] for m in data.get("models", [])]
        context_window = None
        if body.model:
            if body.model not in model_names and f"{body.model}:latest" not in model_names:
                return TestLLMResponse(
                    success=False,
                    provider="ollama",
                    latency_ms=int((time.perf_counter() - t0) * 1000),
                    message="Ollama is reachable, but the selected model is not installed.",
                    models=model_names,
                )
            details = await client.post(
                f"{ollama_url}/api/show", json={"model": body.model}, timeout=8
            )
            if details.is_success:
                context_window = next(
                    (
                        value
                        for key, value in details.json().get("model_info", {}).items()
                        if key.endswith(".context_length")
                        and isinstance(value, int)
                        and not isinstance(value, bool)
                        and value > 0
                    ),
                    None,
                )
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return TestLLMResponse(
            success=True,
            provider="ollama",
            latency_ms=latency_ms,
            message=f"Connected. {len(model_names)} models available.",
            models=model_names,
            context_window=context_window,
        )
    except (HTTPError, ValueError, KeyError, TypeError):
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return TestLLMResponse(
            success=False,
            provider="ollama",
            latency_ms=latency_ms,
            message="Could not connect to Ollama. Check its URL and that the server is running.",
        )


@router.get("/ollama-models")
async def get_ollama_models():
    """Execute the get_ollama_models operation."""
    settings = await asyncio.to_thread(db_get_settings)
    ollama_url = settings.ollama.url.rstrip("/")
    client = llm_clients.ollama()
    try:
        response = await client.get(f"{ollama_url}/api/tags")
        response.raise_for_status()
        return response.json()
    except Exception as e:
        return JSONResponse(status_code=500, content={"detail": str(e)})


@router.post("/pull-ollama-model")
async def pull_ollama_model(body: PullModelRequest):
    """Execute the pull_ollama_model operation."""
    settings = await asyncio.to_thread(db_get_settings)
    ollama_url = settings.ollama.url.rstrip("/")

    async def stream_pull():
        """Execute the stream_pull operation."""
        client = llm_clients.ollama()
        try:
            async with client.stream(
                "POST", f"{ollama_url}/api/pull", json={"name": body.model_name}
            ) as response:
                async for chunk in response.aiter_bytes():
                    yield chunk
        except Exception as e:
            yield json.dumps({"error": str(e)}).encode("utf-8")

    return StreamingResponse(stream_pull(), media_type="application/x-ndjson")


@router.post("/clear-chat-history", response_model=ClearHistoryResponse)
def clear_chat_history() -> ClearHistoryResponse:
    """Execute the clear_chat_history operation."""
    deleted = clear_chat_history_db()
    return ClearHistoryResponse(success=True, deleted_sessions=deleted)


@router.post("/delete-all-files", response_model=DeleteFilesResponse)
def delete_all_files() -> DeleteFilesResponse:
    """Execute the delete_all_files operation."""
    deleted = delete_all_files_db()
    return DeleteFilesResponse(success=True, deleted_files=deleted)


@router.get("/export")
def export_settings() -> Response:
    """Execute the export_settings operation."""
    settings = db_get_settings()
    data = settings.model_dump(exclude={"provider_profiles", "active_provider_id"})
    data["openai"]["api_key"] = ""
    content = json.dumps(data, indent=2, default=str)
    return Response(
        content=content,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="sheetmind-settings.json"'},
    )


@router.post("/import", response_model=PublicSettingsResponse)
async def import_settings(file: UploadFile = File(...)) -> PublicSettingsResponse:
    """Validate and apply an exported settings file, preserving local credentials."""
    limit = 1024 * 1024
    contents = await file.read(limit + 1)
    if len(contents) > limit:
        raise HTTPException(413, "Settings file is too large.")
    try:
        data = json.loads(contents)
        if isinstance(data, dict) and isinstance(data.get("openai"), dict):
            data["openai"].pop("api_key", None)
        body = UpdateSettingsRequest.model_validate(data)
    except ValueError as exc:
        raise HTTPException(400, "Invalid settings file.") from exc
    settings = await asyncio.to_thread(merge_settings, body)
    return PublicSettingsResponse.from_stored(settings)
