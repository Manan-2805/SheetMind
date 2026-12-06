"""Keep one durable, revision-checked workbook draft per local profile and file."""

import os
import shutil
from collections.abc import Callable
from contextlib import closing, contextmanager
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

import pandas as pd
from openpyxl import load_workbook

from schemas.excel_editor_schemas import DraftVersion, OpenDraftResponse, SheetData
from services.duckdb_service import get_connection
from services.excel_editor_service import (
    EditorError,
    _editable_file,
    _publish,
    _sheet_values,
    _temporary_workbook,
    _workbook_sheet,
    get_file_version,
    read_editor_workbook,
    workbook_lock,
    write_manual_changes,
    write_mutation,
)
from services.excel_mutation_service import dry_run_mutation
from services.excel_workbook_service import read_sheet
from services.storage_service import workbook_draft_dir


@dataclass(frozen=True)
class Draft:
    """The currently saved workbook and its optional unpublished working copy."""

    filename: str
    saved: Path
    base: str
    path: Path
    exists: bool

    @property
    def source(self) -> Path:
        """Read the latest draft, or the saved workbook before the first edit."""
        return self.path if self.exists else self.saved

    @property
    def revision(self) -> str:
        """Detect both another window's edit and changes to the managed file."""
        return (
            f"draft-{self.path.stem}-{_stamp(self.path)}" if self.exists else f"saved-{self.base}"
        )

    def version(self, *, saved: bool = False) -> DraftVersion:
        """Return the current client-facing workbook state."""
        return DraftVersion(revision=self.revision, hasDraft=self.exists, saved=saved)


def _stamp(path: Path) -> str:
    info = path.stat()
    return sha256(f"{info.st_size}:{info.st_mtime_ns}".encode()).hexdigest()[:24]


def _draft(file_id: str, filename: str, saved: Path) -> Draft:
    folder = workbook_draft_dir(file_id)
    base = _stamp(saved)
    existing = max(
        (path for path in folder.glob("draft-*.xlsx") if path.is_file()),
        key=lambda path: path.stat().st_mtime_ns,
        default=None,
    )
    return Draft(
        filename, saved, base, existing or (folder / f"draft-{base}.xlsx"), existing is not None
    )


@contextmanager
def _locked_draft(file_id: str, revision: str | None = None):
    with get_connection() as conn:
        filename, saved = _editable_file(conn, file_id)
        with workbook_lock(saved):
            state = _draft(file_id, filename, saved)
            if revision is not None and revision != state.revision:
                raise EditorError(
                    409, "The workbook draft changed. Reopen it or generate a new preview."
                )
            yield conn, state


def _write_draft(state: Draft, write: Callable[[Path], None]) -> DraftVersion:
    state.path.parent.mkdir(parents=True, exist_ok=True)
    with _temporary_workbook(state.path) as staged:
        write(staged)
        with staged.open("r+b") as data:
            os.fsync(data.fileno())
        os.replace(staged, state.path)
    return Draft(state.filename, state.saved, state.base, state.path, True).version()


def _members(path: Path) -> dict[str, tuple[int, int]]:
    with ZipFile(path) as app_file:
        return {
            member.filename: (member.CRC, member.file_size)
            for member in app_file.infolist()
            if member.filename != "docProps/core.xml"
        }


def open_draft(file_id: str) -> OpenDraftResponse:
    """Open a recoverable workbook workspace without writing a new draft."""
    with _locked_draft(file_id) as (conn, state):
        metadata = conn.execute(
            "SELECT sheet_name, row_count, col_count FROM excel_sheets WHERE excel_file_id = ?",
            [file_id],
        ).fetchall()
        data = read_editor_workbook(file_id, state.filename, state.source, metadata)
        return OpenDraftResponse(**data, **state.version().model_dump())


def read_draft_sheet(file_id: str, sheet_name: str, revision: str | None = None) -> SheetData:
    """Load sheet contents from the selected draft revision."""
    with _locked_draft(file_id, revision) as (_, state):
        workbook = load_workbook(state.source)
        with closing(workbook):
            return read_sheet(_workbook_sheet(workbook, sheet_name))


def draft_frame(file_id: str, sheet_name: str, revision: str) -> pd.DataFrame:
    """Build the AI input from the server-owned draft snapshot."""
    data = read_draft_sheet(file_id, sheet_name, revision)
    return pd.DataFrame(_sheet_values(data), columns=data.columns, dtype=object)


def sync_draft(file_id: str, revision: str, sheets, formatting) -> DraftVersion:
    """Persist manual grid changes without touching the saved file or DuckDB data."""
    with _locked_draft(file_id, revision) as (_, state):
        workbook = load_workbook(state.source)
        with closing(workbook):
            if not write_manual_changes(workbook, sheets, formatting):
                return state.version()
            return _write_draft(state, workbook.save)


def apply_draft(file_id: str, revision: str, sheet_name: str, operations) -> DraftVersion:
    """Apply one proposal only if the preview revision is still current."""
    with _locked_draft(file_id, revision) as (_, state):
        workbook = load_workbook(state.source)
        with closing(workbook):
            if not operations:
                raise EditorError(400, "There is no edit to apply.")
            sheet = _workbook_sheet(workbook, sheet_name)
            data = read_sheet(sheet)
            original = pd.DataFrame(_sheet_values(data), columns=data.columns, dtype=object)
            diff, updated = dry_run_mutation(original, operations)
            if (
                not diff
                and original.index.equals(updated.index)
                and original.columns.equals(updated.columns)
            ):
                return state.version()
            write_mutation(sheet, original, updated, diff)
            return _write_draft(state, workbook.save)


def save_draft(file_id: str, revision: str) -> DraftVersion:
    """Publish the working copy with exactly one history entry and atomic reimport."""
    with _locked_draft(file_id, revision) as (conn, state):
        if not state.exists:
            return state.version()
        base, _, version = state.path.stem.partition("-v")
        if base != f"draft-{state.base}":
            raise EditorError(
                409,
                "The saved workbook changed after this draft began. Download the draft before discarding it.",
            )
        before, after = _members(state.saved), _members(state.path)
        changed = before != after
        if changed:
            with closing(load_workbook(state.path, read_only=True)) as workbook:
                sheets = workbook.sheetnames
            edited_sheets = [
                name
                for index, name in enumerate(sheets, 1)
                if before.get(f"xl/worksheets/sheet{index}.xml")
                != after.get(f"xl/worksheets/sheet{index}.xml")
            ]
            _publish(
                conn,
                file_id,
                state.saved,
                lambda staged: shutil.copy2(state.path, staged),
                sheets=sheets
                if version
                or before.get("xl/sharedStrings.xml") != after.get("xl/sharedStrings.xml")
                else edited_sheets or sheets,
                restored_from=int(version) if version else None,
            )
        state.path.unlink(missing_ok=True)
        return DraftVersion(revision=f"saved-{_stamp(state.saved)}", hasDraft=False, saved=changed)


def discard_draft(file_id: str, revision: str) -> DraftVersion:
    """Discard the entire draft without changing the saved workbook."""
    with _locked_draft(file_id, revision) as (_, state):
        if state.exists:
            state.path.unlink(missing_ok=True)
        return DraftVersion(revision=f"saved-{state.base}", hasDraft=False)


def restore_draft(file_id: str, revision: str, history_id: str) -> DraftVersion:
    """Replace the draft with a saved historical revision without publishing it."""
    with _locked_draft(file_id, revision) as (conn, state):
        _, backup = get_file_version(conn, file_id, history_id)
        version = conn.execute(
            "SELECT version FROM source_versions WHERE excel_file_id = ? AND id = ?",
            [file_id, history_id],
        ).fetchone()[0]
        target = state.path.with_name(f"draft-{state.base}-v{version}.xlsx")
        replacement = Draft(state.filename, state.saved, state.base, target, False)
        result = _write_draft(replacement, lambda staged: shutil.copy2(backup, staged))
        if state.exists and target != state.path:
            state.path.unlink(missing_ok=True)
        return result


def get_draft_download(file_id: str) -> tuple[str, Path]:
    """Resolve a downloadable copy of the current unsaved draft."""
    with _locked_draft(file_id) as (_, state):
        if not state.exists:
            raise EditorError(404, "This workbook has no draft to download.")
        return f"{Path(state.filename).stem}-draft.xlsx", state.path
