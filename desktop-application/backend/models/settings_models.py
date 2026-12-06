"""Read, update, and clear persistent desktop application data."""

import json
from threading import Lock
from uuid import uuid4

from models.chat_source_models import CHAT_SOURCES_SETTINGS_ID, chat_sources_lock
from schemas.settings_schemas import (
    OllamaSettingsSchema,
    OpenAISettingsSchema,
    ProviderProfile,
    ProviderProfileDraft,
    SettingsResponse,
    UpdateSettingsRequest,
)
from services.duckdb_service import get_connection
from services.storage_service import (
    get_app_root,
    get_debug_prompts_dir,
    get_uploads_dir,
    get_versions_dir,
    remove_chat_charts,
    remove_workbook_drafts,
)

_settings_lock = Lock()
CHAT_SUGGESTIONS_SETTINGS_ID = 3


def _include_legacy_profiles(settings: SettingsResponse) -> SettingsResponse:
    if (
        settings.openai.api_key
        and settings.openai.model.strip()
        and not any(profile.provider == "openai" for profile in settings.provider_profiles)
    ):
        settings.provider_profiles.append(
            ProviderProfile(
                id="legacy-openai",
                name="OpenAI-compatible",
                provider="openai",
                url=settings.openai.base_url,
                model=settings.openai.model,
                api_key=settings.openai.api_key,
                max_input_tokens=settings.openai.max_input_tokens,
            )
        )
    if settings.ollama.model.strip() and not any(
        profile.provider == "ollama" for profile in settings.provider_profiles
    ):
        settings.provider_profiles.append(
            ProviderProfile(
                id="legacy-ollama",
                name="Ollama",
                provider="ollama",
                url=settings.ollama.url,
                model=settings.ollama.model,
                max_input_tokens=settings.ollama.max_input_tokens,
            )
        )
    if settings.active_provider_id is None:
        legacy_id = f"legacy-{settings.llm_provider}"
        if any(profile.id == legacy_id for profile in settings.provider_profiles):
            settings.active_provider_id = legacy_id
    return settings


def get_settings() -> SettingsResponse:
    """Read the current user's settings with stored credentials."""
    with get_connection() as conn:
        row = conn.execute("SELECT settings_json FROM settings WHERE id = 1").fetchone()
    settings = SettingsResponse(**json.loads(row[0])) if row and row[0] else SettingsResponse()
    return _include_legacy_profiles(settings)


def update_settings_db(settings: SettingsResponse) -> None:
    """Persist the current user's full settings."""
    with get_connection() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO settings (id, settings_json) VALUES (1, ?)",
            [settings.model_dump_json()],
        )


def _merge_settings(body: UpdateSettingsRequest) -> SettingsResponse:
    current = get_settings().model_dump()
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    openai = changes.pop("openai", {})
    if not openai.get("api_key"):
        openai.pop("api_key", None)
        if openai.get("base_url", current["openai"]["base_url"]) != current["openai"]["base_url"]:
            current["openai"]["api_key"] = ""
    current["openai"].update(openai)
    current["ollama"].update(changes.pop("ollama", {}))
    current.update(changes)
    settings = _include_legacy_profiles(SettingsResponse.model_validate(current))
    profile = next(
        (p for p in settings.provider_profiles if p.id == settings.active_provider_id), None
    )
    if profile is not None and profile.provider != settings.llm_provider:
        settings.active_provider_id = None
    elif profile is not None and profile.provider == "openai":
        profile.url = settings.openai.base_url
        profile.model = settings.openai.model
        profile.api_key = settings.openai.api_key
        profile.max_input_tokens = settings.openai.max_input_tokens
    elif profile is not None:
        profile.url = settings.ollama.url
        profile.model = settings.ollama.model
        profile.max_input_tokens = settings.ollama.max_input_tokens
    update_settings_db(settings)
    return settings


def merge_settings(body: UpdateSettingsRequest) -> SettingsResponse:
    """Apply submitted fields while keeping the active profile in sync."""
    with _settings_lock:
        return _merge_settings(body)


def _activate(settings: SettingsResponse, profile: ProviderProfile) -> None:
    settings.active_provider_id = profile.id
    settings.llm_provider = profile.provider
    if profile.provider == "openai":
        settings.openai = OpenAISettingsSchema(
            base_url=profile.url,
            model=profile.model,
            api_key=profile.api_key,
            max_input_tokens=profile.max_input_tokens,
        )
    else:
        settings.ollama = OllamaSettingsSchema(
            url=profile.url,
            model=profile.model,
            max_input_tokens=profile.max_input_tokens,
        )


def save_provider_profile(
    body: ProviderProfileDraft, profile_id: str | None = None
) -> SettingsResponse:
    """Create or update a provider and preserve only credentials bound to the same URL."""
    with _settings_lock:
        settings = get_settings()
        old = next((p for p in settings.provider_profiles if p.id == profile_id), None)
        if profile_id is not None and old is None:
            raise LookupError("Provider profile not found.")
        profile = ProviderProfile(id=profile_id or uuid4().hex, **body.model_dump())
        if (
            not profile.api_key
            and old
            and old.provider == profile.provider
            and old.url == profile.url
        ):
            profile.api_key = old.api_key
        if old:
            settings.provider_profiles[settings.provider_profiles.index(old)] = profile
        else:
            settings.provider_profiles.append(profile)
        if settings.active_provider_id == profile.id:
            _activate(settings, profile)
        update_settings_db(settings)
        return settings


def activate_provider_profile(profile_id: str) -> SettingsResponse:
    """Use the stored connection settings for all model calls."""
    with _settings_lock:
        settings = get_settings()
        profile = next((p for p in settings.provider_profiles if p.id == profile_id), None)
        if profile is None:
            raise LookupError("Provider profile not found.")
        _activate(settings, profile)
        update_settings_db(settings)
        return settings


def delete_provider_profile(profile_id: str) -> SettingsResponse:
    """Remove a configuration, leaving activation of a replacement to the user."""
    with _settings_lock:
        settings = get_settings()
        profile = next((item for item in settings.provider_profiles if item.id == profile_id), None)
        if profile is None:
            raise LookupError("Model not found.")
        settings.provider_profiles.remove(profile)
        if settings.active_provider_id == profile_id:
            settings.active_provider_id = None
        # A removed profile must not be reconstructed from the legacy connection fields.
        if profile.provider == "openai" and (
            settings.openai.base_url == profile.url and settings.openai.model == profile.model
        ):
            settings.openai = OpenAISettingsSchema()
        if profile.provider == "ollama" and (
            settings.ollama.url == profile.url and settings.ollama.model == profile.model
        ):
            settings.ollama = OllamaSettingsSchema()
        update_settings_db(settings)
        return settings


def clear_chat_history_db() -> int:
    """Remove chat records, their PNGs, and the user's prompt files."""
    with chat_sources_lock, get_connection() as conn:
        conn.begin()
        session_ids = [row[0] for row in conn.execute("SELECT id FROM chat_sessions").fetchall()]
        file_ids = [row[0] for row in conn.execute("SELECT id FROM excel_files").fetchall()]
        charts = conn.execute(
            "SELECT chart_url FROM chat_messages WHERE chart_url IS NOT NULL"
        ).fetchall()
        conn.execute("DELETE FROM chat_messages")
        conn.execute("DELETE FROM chat_sessions")
        conn.execute(
            "DELETE FROM settings WHERE id IN (?, ?)",
            [CHAT_SOURCES_SETTINGS_ID, CHAT_SUGGESTIONS_SETTINGS_ID],
        )
        conn.commit()

    remove_chat_charts([url for (url,) in charts])
    for path in get_debug_prompts_dir().glob("*.txt"):
        path.unlink(missing_ok=True)
    legacy_ids = set(session_ids + file_ids)
    for path in (get_app_root() / "debug_prompts").glob("*.txt"):
        if legacy_ids.intersection(path.stem.split("_")):
            path.unlink(missing_ok=True)
    return len(session_ids)


def delete_all_files_db() -> int:
    """Remove all imported tables, upload content, backups, and edit records."""
    with get_connection() as conn:
        conn.begin()
        count = conn.execute("SELECT count(*) FROM excel_files").fetchone()[0]
        tables = conn.execute(
            "SELECT table_name FROM information_schema.tables "
            "WHERE table_schema = 'main' AND table_type = 'BASE TABLE' "
            "AND starts_with(lower(table_name), 'file_')"
        ).fetchall()
        for (name,) in tables:
            identifier = name.replace('"', '""')
            conn.execute(f'DROP TABLE main."{identifier}"')
        conn.execute("DELETE FROM excel_sheets")
        conn.execute("DELETE FROM excel_files")
        conn.execute("DELETE FROM source_versions")
        conn.execute("DELETE FROM settings WHERE id = ?", [CHAT_SUGGESTIONS_SETTINGS_ID])
        conn.commit()

    for root in (get_uploads_dir(), get_versions_dir()):
        for path in root.iterdir():
            if path.is_symlink() or path.is_file():
                path.unlink(missing_ok=True)
    remove_workbook_drafts()
    return count
