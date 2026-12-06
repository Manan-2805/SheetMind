"""Store immutable snapshots of successfully published data sources."""

import os
import shutil
from hashlib import file_digest
from pathlib import Path
from uuid import uuid4

from services.storage_service import get_versions_dir


def fingerprint(path: Path) -> str:
    """Hash published bytes without loading the workbook into memory."""
    with path.open("rb") as source:
        return file_digest(source, "sha256").hexdigest()


def version_path(value: str) -> Path:
    """Resolve a snapshot contained in the current profile's version storage."""
    root = get_versions_dir().resolve()
    path = Path(value).resolve()
    if not path.is_relative_to(root):
        raise ValueError("Version path is outside source version storage.")
    return path


def next_snapshot(source: Path) -> tuple[str, Path]:
    """Allocate an immutable snapshot ID and destination."""
    version_id = uuid4().hex
    return version_id, get_versions_dir() / f"{version_id}{source.suffix}"


def copy_snapshot(source: Path, target: Path) -> None:
    """Write and flush a snapshot before publishing database metadata."""
    with source.open("rb") as read, target.open("wb") as write:
        shutil.copyfileobj(read, write)
        write.flush()
        os.fsync(write.fileno())
