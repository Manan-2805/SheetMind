"""Exercise recoverable workbook drafts against real workbook files and DuckDB tables."""

import json
import os
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from pydantic import TypeAdapter

from models.data_source_models import delete
from models.settings_models import delete_all_files_db
from schemas.excel_operations import MutationOperation
from services.duckdb_service import close_connection, get_connection
from services.excel_draft_service import (
    apply_draft,
    discard_draft,
    draft_frame,
    open_draft,
    read_draft_sheet,
    restore_draft,
    save_draft,
    sync_draft,
)
from services.excel_editor_service import (
    EditorError,
    get_file_versions,
    open_excel_sheet,
    recover_pending_workbook_saves,
    refresh_duckdb_sheet,
)
from services.file_versions import copy_snapshot, fingerprint
from services.storage_service import get_user_dir, get_versions_dir, workbook_draft_dir


class ExcelDraftTests(TestCase):
    """Create a private workbook with independently imported sheets."""

    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=folder))
        self.addCleanup(close_connection, "default")
        self.saved = Path(folder) / "Synthetic.xlsx"
        workbook = Workbook()
        sales = workbook.active
        sales.title = "Sales"
        sales.append(["product", "price"])
        sales.append(["Notebook", 10])
        sales["A1"].font = Font(bold=True)
        labels = workbook.create_sheet("Labels")
        labels.append(["label"])
        labels.append(["Office"])
        workbook.save(self.saved)
        workbook.close()
        with get_connection() as conn:
            conn.execute(
                "INSERT INTO excel_files (id, original_filename, stored_path, uploaded_at) VALUES ('test', 'Synthetic.xlsx', ?, now())",
                [str(self.saved)],
            )
            original = get_versions_dir() / "initial.xlsx"
            copy_snapshot(self.saved, original)
            conn.execute(
                "INSERT INTO source_versions VALUES ('initial', 'test', 1, 'import', now(), ?, ?, NULL)",
                [str(original), fingerprint(original)],
            )
            for title in ["Sales", "Labels"]:
                table = f"file_{title.lower()}"
                conn.execute(
                    "INSERT INTO excel_sheets (id, excel_file_id, sheet_name, table_name, imported_at) VALUES (?, 'test', ?, ?, now())",
                    [title, title, table],
                )
                refresh_duckdb_sheet(conn, "test", title, self.saved)
        self.ops = TypeAdapter(list[MutationOperation]).validate_python(
            [
                {
                    "type": "value_update",
                    "column": "price",
                    "value": {"op": "add", "args": [{"col": "price"}, {"const": 2}]},
                }
            ]
        )

    def test_manual_and_ai_edits_publish_together_and_restore_as_draft(self):
        """Autosave both sheets, recover after reconnect, then publish one version."""
        initial = open_draft("test")
        self.assertFalse(initial.hasDraft)
        first = read_draft_sheet("test", "Sales", initial.revision)
        first.rows[0][1] = 13
        manual = sync_draft("test", initial.revision, [first], {})
        self.assertEqual(draft_frame("test", "Sales", manual.revision).iloc[0, 1], 13)
        with self.assertRaises(EditorError) as stale:
            apply_draft("test", initial.revision, "Sales", self.ops)
        self.assertEqual(stale.exception.status_code, 409)
        ai = apply_draft("test", manual.revision, "Sales", self.ops)
        ai = apply_draft("test", ai.revision, "Sales", self.ops)
        labels = read_draft_sheet("test", "Labels")
        labels.rows[0][0] = "Draft label"
        sync_draft("test", ai.revision, [labels], {})
        before = open_excel_sheet("test", "Sales")
        self.assertEqual(before.rows[0][1], 10)
        self.assertEqual([entry.version for entry in get_file_versions("test")], [1])
        with get_connection() as conn:
            self.assertEqual(conn.execute("SELECT price FROM file_sales").fetchone(), (10,))
        close_connection("default")
        recovered = open_draft("test")
        self.assertEqual(read_draft_sheet("test", "Sales", recovered.revision).rows[0][1], 17)
        self.assertEqual(read_draft_sheet("test", "Labels").rows[0][0], "Draft label")
        saved = save_draft("test", recovered.revision)
        self.assertTrue(saved.saved)
        self.assertFalse(save_draft("test", saved.revision).saved)
        saved_version, history = get_file_versions("test")
        self.assertEqual(saved_version.version, 2)
        with get_connection() as conn:
            self.assertEqual(conn.execute("SELECT price FROM file_sales").fetchone(), (17,))
            self.assertEqual(
                conn.execute("SELECT label FROM file_labels").fetchone(), ("Draft label",)
            )
        workbook = load_workbook(self.saved)
        self.assertTrue(workbook["Sales"]["A1"].font.bold)
        workbook.close()
        restored = restore_draft("test", saved.revision, history.id)
        self.assertEqual(read_draft_sheet("test", "Sales").rows[0][1], 10)
        self.assertEqual(open_excel_sheet("test", "Sales").rows[0][1], 17)
        self.assertFalse(discard_draft("test", restored.revision).hasDraft)
        self.assertEqual(len(get_file_versions("test")), 2)

    def test_parallel_publish_creates_only_one_version(self):
        """Two simultaneous workers publishing one revision see one success and one conflict."""
        draft = apply_draft("test", open_draft("test").revision, "Sales", self.ops)

        def publish():
            try:
                return save_draft("test", draft.revision).saved
            except EditorError as error:
                return error.status_code

        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = list(workers.map(lambda _: publish(), range(2)))
        self.assertCountEqual(outcomes, [True, 409])
        self.assertEqual([item.version for item in get_file_versions("test")], [2, 1])
        with get_connection() as conn:
            self.assertEqual(conn.execute("SELECT price FROM file_sales").fetchone(), (12,))

    def test_failed_publish_preserves_draft_workbook_and_database(self):
        """A failed reimport keeps both the old saved workbook and unpublished edits."""
        draft = apply_draft("test", open_draft("test").revision, "Sales", self.ops)
        with (
            patch(
                "services.excel_editor_service.refresh_duckdb_sheet",
                side_effect=RuntimeError("fixture failure"),
            ),
            self.assertRaises(RuntimeError),
        ):
            save_draft("test", draft.revision)
        self.assertEqual(open_draft("test").revision, draft.revision)
        self.assertEqual(open_excel_sheet("test", "Sales").rows[0][1], 10)
        self.assertEqual([entry.version for entry in get_file_versions("test")], [1])
        with get_connection() as conn:
            self.assertEqual(conn.execute("SELECT price FROM file_sales").fetchone(), (10,))

    def test_recover_interrupted_workbook_publish(self):
        """Restore the previous workbook when the process stopped before its DB commit."""
        backup = get_versions_dir() / "interrupted.xlsx"
        shutil.copy2(self.saved, backup)
        workbook = load_workbook(self.saved)
        workbook["Sales"]["B2"] = 999
        workbook.save(self.saved)
        workbook.close()
        folder = get_user_dir() / "workbook-publishes"
        folder.mkdir()
        marker = folder / "interrupted.json"
        marker.write_text(
            json.dumps(
                {
                    "file_id": "test",
                    "version_id": "uncommitted",
                    "previous": str(backup),
                    "snapshot": str(get_versions_dir() / "partial.xlsx"),
                }
            ),
            encoding="utf-8",
        )
        recover_pending_workbook_saves()
        self.assertFalse(marker.exists())
        self.assertEqual(open_excel_sheet("test", "Sales").rows[0][1], 10)

    def test_deleting_sources_removes_their_unpublished_copies(self):
        """Preserve unrelated drafts for a single delete and clear them on Delete All Files."""
        apply_draft("test", open_draft("test").revision, "Sales", self.ops)
        other_draft = workbook_draft_dir("other")
        other_draft.mkdir()
        delete("test")
        self.assertFalse(workbook_draft_dir("test").exists())
        self.assertTrue(other_draft.exists())
        delete_all_files_db()
        self.assertFalse(workbook_draft_dir().exists())
