"""Convert or download source data without replacing the uploaded file."""

import csv
import json
import os
import re
from collections.abc import Iterator
from contextlib import closing
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile

from openpyxl import Workbook, load_workbook
from openpyxl.cell import WriteOnlyCell

from services.excel_editor_service import EditorError


def _csv_cell(sheet, value: str):
    if not value:
        return None
    if (
        re.fullmatch(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?", value)
        and len(value.lstrip("-").replace(".", "")) <= 15
    ):
        if "." in value:
            cell = WriteOnlyCell(sheet, value=float(value))
            cell.number_format = "0." + "0" * len(value.partition(".")[2])
            return cell
        return int(value)
    if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            parsed = date.fromisoformat(value)
        except ValueError:
            pass
        else:
            if parsed.year >= 1900:
                return parsed
    cell = WriteOnlyCell(sheet, value=value)
    cell.data_type = "s"
    return cell


def convert_csv(source: Path, target: Path) -> None:
    """Store unambiguous values and preserve lexical identifiers and formula-like text."""
    try:
        with source.open(encoding="utf-8-sig", newline="") as stream:
            for index, row in enumerate(csv.reader(stream, strict=True)):
                if index >= 1048576 or len(row) > 16384:
                    raise ValueError("CSV dimensions exceed Excel workbook limits.")
                if any(
                    len(value) > 32767 or re.search(r"[\x00-\x08\x0b-\x0c\x0e-\x1f]", value)
                    for value in row
                ):
                    raise ValueError("A CSV field exceeds Excel's text limits.")
            stream.seek(0)
            reader = csv.reader(stream, strict=True)
            headers = next(reader, None)
            if headers is None:
                raise ValueError("CSV file has no header.")
            workbook = Workbook(write_only=True)
            sheet = workbook.create_sheet("Sheet1")
            cells = [WriteOnlyCell(sheet, value=value) if value else None for value in headers]
            for cell in cells:
                if cell is not None:
                    cell.data_type = "s"
            sheet.append(cells)
            for row in reader:
                sheet.append([_csv_cell(sheet, value) for value in row])
        workbook.save(target)
    except (ValueError, csv.Error) as exc:
        raise EditorError(
            422, "Could not convert the CSV. It contains invalid values or exceeds Excel limits."
        ) from exc


def _worksheet_rows(path: Path, name: str) -> Iterator[tuple]:
    with closing(load_workbook(path, read_only=True, data_only=True)) as workbook:
        if name not in workbook.sheetnames:
            raise EditorError(404, "The selected sheet is unavailable.")
        yield from workbook[name].values


def _csv_rows(path: Path) -> Iterator[list[str]]:
    with path.open(encoding="utf-8-sig", newline="") as source:
        yield from csv.reader(source)


def format_download(source: Path, extension: str, sheet: str) -> Path:
    """Write a disposable export without creating a new source or file version."""
    with NamedTemporaryFile(delete=False, suffix=f".{extension}") as temp:
        path = Path(temp.name)
    try:
        if extension == "xlsx":
            convert_csv(source, path)
        else:
            rows = (
                _csv_rows(source)
                if source.suffix.lower() == ".csv"
                else _worksheet_rows(source, sheet)
            )
            with path.open("w", encoding="utf-8", newline="") as target:
                if extension == "csv":
                    csv.writer(target).writerows(rows)
                else:
                    columns = next(rows, ())
                    target.write('{"columns":')
                    json.dump(columns, target, ensure_ascii=False, default=str)
                    target.write(',"rows":[')
                    for index, row in enumerate(rows):
                        if index:
                            target.write(",")
                        json.dump(
                            [value if value != "" else None for value in row],
                            target,
                            ensure_ascii=False,
                            default=str,
                        )
                    target.write("]}")
        return path
    except Exception:
        os.unlink(path)
        raise
