"""Test conversion, downloads, and version publication through the desktop API."""

import asyncio
import csv
import os
from contextlib import closing
from io import BytesIO, StringIO
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from openpyxl import Workbook, load_workbook

from main import app, lifespan
from services.duckdb_service import close_connection


class SourceLifecycleTests(IsolatedAsyncioTestCase):
    """Exercise source formats, profile boundaries, and duplicate requests."""

    async def asyncSetUp(self):
        root = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, SHEETMIND_DATA_DIR=root, SHEETMIND_API_TOKEN=""))
        self.addCleanup(close_connection, "default")
        await self.enterAsyncContext(lifespan(app))
        self.client = await self.enterAsyncContext(
            AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost:49152")
        )

    async def ready(self, key):
        """Wait for the real import worker to publish an in-memory upload."""
        async with asyncio.timeout(7):
            while True:
                files = (await self.client.get("/api/data-sources")).json()
                source = next(file for file in files if file["id"] == key)
                if source["status"] == "completed":
                    return source
                self.assertNotEqual(source["status"], "error", source["error_message"])
                await asyncio.sleep(0.025)

    async def upload(self, name, data):
        """Send an upload through multipart validation."""
        response = await self.client.post("/api/data-sources/upload", files={"file": (name, data)})
        response.raise_for_status()
        return await self.ready(response.json()["id"])

    async def test_csv_conversion_is_idempotent_and_preserves_lexical_values(self):
        """Keep formula text inert and leave the original CSV downloadable."""
        output = StringIO(newline="")
        writer = csv.writer(output)
        writer.writerow(["identifier", "big_id", "details", "empty", "when", "amount", "text"])
        writer.writerow(
            [
                "00017",
                "9876543210987654321",
                'Málaga, "西"\nSuite 3',
                "",
                "2025-01-02",
                "14.20",
                "=2+2",
            ]
        )
        content = output.getvalue().encode()
        original = await self.upload("Orders.csv", content)
        route = f"/api/data-sources/{original['id']}"
        preview = await self.client.get(f"{route}/preview")
        self.assertEqual(preview.json()["columns"][2], "details")
        self.assertEqual(preview.json()["rows"][0][:2], ["00017", "9876543210987654321"])
        replies = await asyncio.gather(*[self.client.post(f"{route}/convert") for _ in range(3)])
        for reply in replies:
            reply.raise_for_status()
        ids = {reply.json()["id"] for reply in replies}
        self.assertEqual(len(ids), 1)
        converted = await self.ready(ids.pop())
        self.assertNotEqual(original["id"], converted["id"])
        self.assertTrue(converted["original_filename"].endswith(".xlsx"))
        self.assertEqual(
            (await self.client.get(f"{route}/download", params={"format": "original"})).content,
            content,
        )
        formatted = await self.client.get(f"{route}/download", params={"format": "json"})
        self.assertEqual(
            formatted.json()["rows"][0][:4],
            ["00017", "9876543210987654321", 'Málaga, "西"\nSuite 3', None],
        )
        for item in [route, f"/api/data-sources/{converted['id']}"]:
            file_format = "xlsx" if item == route else "current"
            download = await self.client.get(f"{item}/download", params={"format": file_format})
            download.raise_for_status()
            with closing(load_workbook(BytesIO(download.content))) as book:
                sheet = book.active
                self.assertEqual(sheet["A2"].value, "00017")
                self.assertEqual(sheet["B2"].value, "9876543210987654321")
                self.assertEqual(sheet["D2"].value, None)
                self.assertEqual(sheet["E2"].value.isoformat(), "2025-01-02T00:00:00")
                self.assertEqual(sheet["F2"].value, 14.2)
                self.assertEqual((sheet["G2"].value, sheet["G2"].data_type), ("=2+2", "s"))
        history = await self.client.get(f"/api/excel-editor/history/{converted['id']}")
        self.assertEqual([row["version"] for row in history.json()["history"]], [1])
        self.assertEqual(len((await self.client.get("/api/data-sources")).json()), 2)

    async def test_multi_sheet_download_requires_selection_and_preserves_all_sheets(self):
        """Use the selected sheet for flat text and keep the complete workbook."""
        workbook = Workbook()
        workbook.active.title = "First"
        workbook.active.append(["key", "value"])
        workbook.active.append(["A", 42])
        other = workbook.create_sheet("Second")
        other.append(["key", "value"])
        other.append(["B", 57])
        contents = BytesIO()
        workbook.save(contents)
        source = await self.upload("Multi.xlsx", contents.getvalue())
        route = f"/api/data-sources/{source['id']}/download"
        self.assertEqual((await self.client.get(route, params={"format": "csv"})).status_code, 400)
        key = next(sheet["id"] for sheet in source["sheets"] if sheet["sheet_name"] == "Second")
        result = await self.client.get(route, params={"format": "csv", "sheet_id": key})
        self.assertEqual(list(csv.reader(StringIO(result.text))), [["key", "value"], ["B", "57"]])
        result = await self.client.get(route, params={"format": "json", "sheet_id": key})
        self.assertEqual(result.json(), {"columns": ["key", "value"], "rows": [["B", 57]]})
        result = await self.client.get(route, params={"format": "current"})
        self.assertEqual(result.content, contents.getvalue())
        result = await self.client.get(route, params={"format": "original"})
        self.assertEqual(result.content, contents.getvalue())
