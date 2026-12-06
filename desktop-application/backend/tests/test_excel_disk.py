"""Exercise workbook saves and restores against disposable storage."""

import os
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Font

from schemas.excel_editor_schemas import SheetData
from schemas.excel_operations import ConstantValue, SetValue
from services.background_tasks import process_excel_file_sync
from services.duckdb_service import close_connection, get_connection
from services.excel_draft_service import (
    apply_draft,
    open_draft,
    restore_draft,
    save_draft,
    sync_draft,
)
from services.excel_editor_service import (
    get_available_files,
    get_file_version,
    get_file_versions,
    get_workbook_download,
    open_excel_file,
)
from services.storage_service import get_versions_dir


class ExcelDiskTests(TestCase):
    """Build a styled workbook with charts-free, synthetic sheet values."""

    def setUp(self):
        temp = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=temp))
        self.addCleanup(close_connection, "default")
        self.path = Path(temp) / "styled.xlsx"
        workbook = Workbook()
        sheet = workbook.active
        sheet.append(["label", "amount", "notes"])
        sheet.append(["keep", 2, "merged"])
        sheet.append(["next", 3])
        sheet["A3"].font = Font(bold=True)
        sheet["B3"] = "=B2+1"
        sheet.merge_cells("C2:C3")
        sheet.column_dimensions["B"].width = 27
        sheet.conditional_formatting.add("B2:B3", CellIsRule(operator="greaterThan", formula=["1"]))
        workbook.save(self.path)
        self.conn = get_connection()
        self.register_file("synthetic", self.path)
        process_excel_file_sync("default", "synthetic", str(self.path))

    def register_file(self, file_id, path):
        """Add minimal file metadata."""
        self.conn.execute(
            "INSERT INTO excel_files (id, original_filename, stored_path, uploaded_at, status) "
            "VALUES (?, ?, ?, ?, 'pending')",
            [file_id, path.name, str(path), datetime.now(UTC)],
        )

    def test_apply_reads_disk_and_keeps_workbook_features(self):
        """Ignore client cell values when applying operations."""
        operation = SetValue(type="value_fill", column="amount", value=ConstantValue(const=3))
        draft = apply_draft("synthetic", open_draft("synthetic").revision, "Sheet", [operation])
        save_draft("synthetic", draft.revision)
        sheet = load_workbook(self.path).active
        self.assertEqual(sheet["A2"].value, "keep")
        self.assertEqual(sheet["B2"].value, 2)
        self.assertEqual(sheet["B3"].value, "=B2+1")
        self.assertTrue(sheet["A3"].font.bold)
        self.assertEqual(sheet.column_dimensions["B"].width, 27)
        self.assertIn("C2:C3", sheet.merged_cells)
        self.assertEqual(len(sheet.conditional_formatting), 1)

    def test_reject_stale_draft_revision(self):
        """A second editor cannot publish the first editor's stale revision."""
        original = open_draft("synthetic")
        operation = SetValue(type="value_update", column="label", value=ConstantValue(const="new"))
        draft = apply_draft("synthetic", original.revision, "Sheet", [operation])
        saved = save_draft("synthetic", draft.revision)
        with self.assertRaisesRegex(ValueError, "draft changed") as error:
            save_draft("synthetic", draft.revision)
        self.assertEqual(error.exception.status_code, 409)
        self.assertTrue(saved.saved)
        self.assertEqual([entry.version for entry in get_file_versions("synthetic")], [2, 1])

    def test_manual_save_updates_only_changed_cells(self):
        """Retain original formatting and only replace changed cell values."""
        data = SheetData(
            sheetName="Sheet",
            columns=["label", "amount", "notes"],
            rows=[["changed", 2, "merged"], ["next", "=B2+1", None]],
            rowCount=2,
            colCount=3,
        )
        draft = sync_draft("synthetic", open_draft("synthetic").revision, [data], {})
        save_draft("synthetic", draft.revision)
        sheet = load_workbook(self.path).active
        self.assertEqual(sheet["A2"].value, "changed")
        self.assertEqual(sheet["B2"].value, 2)
        self.assertTrue(sheet["A3"].font.bold)
        self.assertIn("C2:C3", sheet.merged_cells)
        self.assertEqual(len(sheet.conditional_formatting), 1)

    def test_download_contains_saved_edits(self):
        """Downloads return the edited workbook while keeping its original filename."""
        data = SheetData(
            sheetName="Sheet",
            columns=["label", "amount", "notes"],
            rows=[["saved", 9, "merged"], ["next", "=B2+1", None]],
            rowCount=2,
            colCount=3,
        )
        draft = sync_draft("synthetic", open_draft("synthetic").revision, [data], {})
        save_draft("synthetic", draft.revision)
        filename, path = get_workbook_download("synthetic")
        self.assertEqual(filename, "styled.xlsx")
        self.assertEqual(load_workbook(path).active["B2"].value, 9)

    def test_old_versions_remain_available_after_many_publications(self):
        """Keep Version 1 and publish an explicitly restored state as a new version."""
        for index in range(22):
            operation = SetValue(
                type="value_update", column="label", value=ConstantValue(const=f"change {index}")
            )
            draft = apply_draft("synthetic", open_draft("synthetic").revision, "Sheet", [operation])
            save_draft("synthetic", draft.revision)
        history = get_file_versions("synthetic")
        self.assertEqual([entry.version for entry in history], list(range(23, 0, -1)))
        self.assertEqual(len(list(get_versions_dir().glob("*.xlsx"))), 23)
        draft = restore_draft("synthetic", open_draft("synthetic").revision, history[-1].id)
        save_draft("synthetic", draft.revision)
        latest = get_file_versions("synthetic")[0]
        self.assertEqual((latest.version, latest.restoredFrom), (24, 1))

    def test_restore_rejects_version_outside_directory(self):
        """Refuse a stored version whose path leaves the version root."""
        self.conn.execute(
            "INSERT INTO source_versions VALUES ('external', 'synthetic', 2, 'save', now(), ?, 'digest', NULL)",
            [str(self.path)],
        )
        with self.assertRaisesRegex(ValueError, "outside"):
            get_file_version(self.conn, "synthetic", "external")

    def test_only_xlsx_is_editable(self):
        """List CSV and legacy spreadsheets as read-only."""
        for suffix in (".csv", ".xls", ".ods"):
            self.register_file(suffix, self.path.with_suffix(suffix))
            with self.assertRaisesRegex(ValueError, "Only .xlsx") as error:
                open_excel_file(suffix)
            self.assertEqual(error.exception.status_code, 400)
        self.assertEqual([item.fileId for item in get_available_files()], ["synthetic"])

    def test_failed_atomic_write_preserves_original(self):
        """Leave the live workbook and no partial file after a replace error."""
        original = self.path.read_bytes()
        operation = SetValue(type="value_update", column="label", value=ConstantValue(const="new"))
        draft = apply_draft("synthetic", open_draft("synthetic").revision, "Sheet", [operation])
        with (
            patch("services.excel_editor_service.os.replace", side_effect=OSError("test failure")),
            self.assertRaisesRegex(OSError, "test failure"),
        ):
            save_draft("synthetic", draft.revision)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(list(self.path.parent.glob("*.xlsx")), [self.path])
