import datetime
import json
import os
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula

from tools.sheets import sources, xlsx_raw

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def private_root(environ) -> Path:
    folder = environ.get("MONEY_FLOW_PRIVATE")
    return Path(folder).expanduser() if folder else PROJECT_ROOT / "private"


PRIVATE_ROOT = private_root(os.environ)
SHEETS_ROOT = PRIVATE_ROOT / "sheets"
INVENTORY_DIR = PRIVATE_ROOT / "analysis" / "inventory"
WORKBOOKS_DIRNAME = "workbooks"
VISIBLE = "visible"


class InventoryError(Exception):
    def __init__(self, message: str, report: "InventoryReport"):
        super().__init__(message)
        self.report = report


class IncompleteInventoryError(InventoryError):
    pass


class SourceChangedError(InventoryError):
    pass


@dataclass
class InventoryReport:
    workbooks: dict = field(default_factory=dict)
    load_failures: list[tuple[str, str]] = field(default_factory=list)
    incomplete: list[tuple[str, str, int, int]] = field(default_factory=list)
    changed: list[str] = field(default_factory=list)
    duplicates: list[tuple[str, str]] = field(default_factory=list)
    counts: dict = field(default_factory=dict)


def _json_safe(value):
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, datetime.timedelta):
        return str(value)
    return value


def _load_workbooks(path: Path):
    return load_workbook(path, data_only=False), load_workbook(path, data_only=True)


def _openpyxl_cells(sheet) -> list:
    return [cell for row in sheet.iter_rows() for cell in row if cell.value is not None]


def _formula_fields(value) -> dict:
    if isinstance(value, ArrayFormula):
        return {"formula": value.text, "array_ref": value.ref}
    if isinstance(value, DataTableFormula):
        return {"formula": "data-table", "array_ref": value.ref}
    return {"formula": value, "array_ref": None}


def _cell_record(cell, cached_cell, raw_cell, counts: dict) -> dict:
    record = {
        "type": cell.data_type,
        "number_format": cell.number_format,
        "comment": cell.comment.text if cell.comment else None,
    }
    if cell.data_type == "f":
        cached_text = raw_cell.value_text if raw_cell else None
        record.update(_formula_fields(cell.value))
        record["cached"] = cached_text if cached_text not in (None, "") else None
        record["cached_value"] = _json_safe(cached_cell.value)
        counts["formulas"] += 1
        counts["missing_cache"] += record["cached"] is None
        return record
    record["value"] = _json_safe(cell.value)
    if isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool):
        raw_text = raw_cell.value_text if raw_cell else None
        record["raw"] = raw_text
        counts["float_raw_mismatch"] += repr(cell.value) != raw_text
    elif cell.is_date:
        record["raw"] = raw_cell.value_text if raw_cell else None
    return record


def _sheet_record(sheet, cached_sheet, raw_sheet, relative: str, report: InventoryReport, counts: dict) -> dict:
    cells = _openpyxl_cells(sheet)
    found = {cell.coordinate for cell in cells}
    raw_coordinates = set(raw_sheet.cells)
    if found != raw_coordinates or len(cells) != raw_sheet.non_empty_count:
        report.incomplete.append((relative, sheet.title, len(cells), raw_sheet.non_empty_count))
    else:
        counts["sheets_matching_raw"] += 1
    counts["sheets"] += 1
    counts["hidden_sheets"] += sheet.sheet_state != VISIBLE
    merged = sorted(str(merged_range) for merged_range in sheet.merged_cells.ranges)
    counts["merged_ranges"] += len(merged)
    return {
        "state": sheet.sheet_state,
        "dimensions": sheet.dimensions,
        "merged": merged,
        "hidden_rows": sorted(index for index, dimension in sheet.row_dimensions.items() if dimension.hidden),
        "hidden_columns": sorted(key for key, dimension in sheet.column_dimensions.items() if dimension.hidden),
        "cells": {
            cell.coordinate: _cell_record(
                cell, cached_sheet[cell.coordinate], raw_sheet.cells.get(cell.coordinate), counts
            )
            for cell in cells
        },
    }


def _workbook_record(source: sources.Source, report: InventoryReport, counts: dict) -> dict:
    formulas, cached = _load_workbooks(source.path)
    raw_sheets = xlsx_raw.read_raw_sheets(source.path)
    return {
        "file": source.relative,
        "sha256": source.sha256,
        "sheets": {
            sheet.title: _sheet_record(
                sheet, cached[sheet.title], raw_sheets[sheet.title], source.relative, report, counts
            )
            for sheet in formulas.worksheets
        },
    }


def _write_outputs(report: InventoryReport, found: list[sources.Source], out_dir: Path) -> None:
    workbooks_dir = out_dir / WORKBOOKS_DIRNAME
    shutil.rmtree(workbooks_dir, ignore_errors=True)
    workbooks_dir.mkdir(parents=True)
    for relative, workbook in report.workbooks.items():
        target = workbooks_dir / (relative.replace("/", "__") + ".json")
        target.write_text(json.dumps(workbook, ensure_ascii=False, indent=1), encoding="utf-8")
    manifest = {
        "files": [
            {
                "file": source.relative,
                "sha256": source.sha256,
                "sheets": list(report.workbooks.get(source.relative, {}).get("sheets", {})),
            }
            for source in found
        ],
        "duplicates": report.duplicates,
        "load_failures": report.load_failures,
        "incomplete": report.incomplete,
        "counts": report.counts,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")


def build_inventory(sheets_root: Path, out_dir: Path) -> InventoryReport:
    found = sources.list_sources(sheets_root)
    report = InventoryReport(duplicates=sources.find_duplicate_hashes(found))
    counts = dict.fromkeys(
        ("sheets", "hidden_sheets", "merged_ranges", "formulas", "missing_cache", "float_raw_mismatch", "sheets_matching_raw"),
        0,
    )
    for source in found:
        try:
            report.workbooks[source.relative] = _workbook_record(source, report, counts)
        except Exception as error:  # every workbook is tried; the run fails after all of them
            report.load_failures.append((source.relative, type(error).__name__))
    report.changed = [source.relative for source in found if sources.sha256_of(source.path) != source.sha256]
    counts["files"] = len(found)
    report.counts = counts
    _write_outputs(report, found, out_dir)
    if report.changed:
        raise SourceChangedError(f"source files changed during the run: {report.changed}", report)
    if report.incomplete:
        raise IncompleteInventoryError(f"sheets whose cells differ from the raw XML: {len(report.incomplete)}", report)
    return report


def _print_summary(report: InventoryReport) -> None:
    counts = report.counts
    print(f"files: {counts['files']}")
    print(f"sheets: {counts['sheets']} (hidden: {counts['hidden_sheets']})")
    print(f"merged ranges: {counts['merged_ranges']}")
    print(f"formulas: {counts['formulas']} (missing cache: {counts['missing_cache']})")
    print(f"float/raw mismatches: {counts['float_raw_mismatch']}")
    print(f"cell count matches raw XML: {counts['sheets_matching_raw']}/{counts['sheets']}")
    print(f"load failures: {len(report.load_failures)}")
    print(f"identical file hashes: {len(report.duplicates)}")
    for first, second in report.duplicates:
        print(f"  {first} == {second}")
    unchanged = counts["files"] - len(report.changed)
    print(f"sources unchanged: {unchanged}/{counts['files']}")


def main() -> int:
    failed = False
    try:
        report = build_inventory(SHEETS_ROOT, INVENTORY_DIR)
    except InventoryError as error:
        print(f"inventory failed: {error}", file=sys.stderr)
        report = error.report
        failed = True
    for relative, error_name in report.load_failures:
        print(f"load failed: {relative} - {error_name}", file=sys.stderr)
    for relative, sheet, found, raw in report.incomplete:
        print(f"cell count differs: {relative} [{sheet}] openpyxl {found} / raw XML {raw}", file=sys.stderr)
    _print_summary(report)
    return 1 if failed or report.load_failures else 0


if __name__ == "__main__":
    sys.exit(main())
