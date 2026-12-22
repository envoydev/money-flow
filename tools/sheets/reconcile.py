import json
import sys
from collections import Counter
from dataclasses import dataclass, field
from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation
from pathlib import Path

from openpyxl.utils.cell import column_index_from_string, coordinate_from_string

from tools.sheets import extract, inventory, layouts, versions, xlsx_raw
from tools.sheets.formula import Evaluator, Unsupported

SIGNIFICANT_DIGITS = 15
VALUE_CLASSES = {"parameter", "period", "copy", "balance", "template"}
TOTAL_FUNCTIONS = ("SUM(", "SUMIF(", "SUMIFS(", "SUMPRODUCT(")


class DuplicateRecordError(Exception):
    pass


@dataclass
class TotalResult:
    sheet: str
    cell: str
    status: str
    expected: Decimal | None = None
    cached: str | None = None
    rounded: Decimal | None = None
    difference: Decimal | None = None
    reason: str = ""
    excluded: int = 0


@dataclass
class FileResult:
    file: str
    status: str
    totals: list = field(default_factory=list)


@dataclass
class Reconciliation:
    files: dict = field(default_factory=dict)
    overlaps: list = field(default_factory=list)
    unmapped: list = field(default_factory=list)
    classified: int = 0
    without_kind: int = 0
    raw_cells: int = 0


def check_ids(records: list) -> None:
    counts = Counter(record["id"] for record in records)
    duplicated = [record_id for record_id, count in counts.items() if count > 1]
    if duplicated:
        raise DuplicateRecordError(f"{len(duplicated)} record ids occur more than once")


def round_cached(text: str) -> Decimal:
    value = Decimal(text)
    if value == 0:
        return Decimal(0)
    # a cached formula result is a binary double; 15 significant digits survive a round trip (C DBL_DIG)
    quantum = Decimal(1).scaleb(value.adjusted() - (SIGNIFICANT_DIGITS - 1))
    return value.quantize(quantum, rounding=ROUND_HALF_EVEN).normalize()


class FileValues:
    def __init__(self, relative: str, workbook: dict, extraction: extract.Extraction):
        self.relative = relative
        self.sheets = workbook["sheets"]
        self.classes = extraction.coverage.get(relative, {})
        self.records = extraction.amount_cells
        self.max_rows = {title: max((coordinate_from_string(c)[1] for c in sheet["cells"]), default=1) for title, sheet in self.sheets.items()}
        self.cache: dict = {}
        self.cached_counts: dict = {}
        self.active: set = set()
        self.excluded = 0
        self.stored = 0
        self.evaluator = Evaluator(self.value_of, lambda title: self.max_rows.get(title, 1))

    def value_of(self, title: str, coordinate: str):
        key = (title, coordinate)
        if key in self.cache:
            excluded, stored = self.cached_counts[key]
            self.excluded += excluded
            self.stored += stored
            return self.cache[key]
        cell = self.sheets.get(title, {}).get("cells", {}).get(coordinate)
        excluded, stored = self.excluded, self.stored
        value = self._value(title, coordinate, cell)
        if cell is not None and cell["type"] == "f":
            self.cache[key] = value
            self.cached_counts[key] = (self.excluded - excluded, self.stored - stored)
        return value

    def _value(self, title: str, coordinate: str, cell):
        if cell is None:
            return None
        kind = cell["type"]
        if kind == "f":
            return self.formula_value(title, coordinate, cell)
        if kind == "s":
            return cell["value"]
        if kind == "b":
            return cell["value"]
        if kind == "e":
            raise Unsupported(f"an error value in {title}!{coordinate}")
        if (self.relative, title, coordinate) in self.records or self.classes.get((title, coordinate)) in VALUE_CLASSES:
            return Decimal(cell["raw"])
        self.excluded += 1
        return None

    def formula_value(self, title: str, coordinate: str, cell):
        key = (title, coordinate)
        if key in self.active:
            raise Unsupported("a circular reference")
        self.active.add(key)
        try:
            return self.evaluator.evaluate(cell["formula"], title, coordinate)
        except Unsupported:
            self.stored += 1
            cached = cell.get("cached")
            try:
                return round_cached(cached) if cached not in (None, "") else None
            except InvalidOperation:
                return cached
        finally:
            self.active.discard(key)


def check_total(values: FileValues, title: str, coordinate: str, cell: dict) -> TotalResult:
    result = TotalResult(title, coordinate, "unverifiable", cached=cell.get("cached"))
    if result.cached in (None, ""):
        result.reason = "no cached value"
        return result
    try:
        result.rounded = round_cached(result.cached)
    except InvalidOperation:
        result.reason = "the cached value is an error or text"
        return result
    values.excluded = values.stored = 0
    try:
        expected = values.evaluator.evaluate(cell["formula"], title, coordinate)
    except Unsupported as error:
        result.reason = f"not evaluated: {error}"
        return result
    result.excluded = values.excluded
    if not isinstance(expected, Decimal):
        result.reason = "the formula does not give a number"
        return result
    result.expected = expected.normalize()
    result.difference = (result.rounded - result.expected).normalize()
    if result.difference != 0:
        result.status = "fail"
    elif values.stored:
        result.reason = f"equal, but {values.stored} formula(s) under it could not be evaluated, so their stored numbers were used"
    else:
        result.status = "pass"
    return result


def roll_up(relative: str, totals: list) -> FileResult:
    if not totals:
        return FileResult(relative, "no total")
    statuses = {total.status for total in totals}
    status = "fail" if "fail" in statuses else "unverifiable" if "unverifiable" in statuses else "pass"
    return FileResult(relative, status, totals)


def _order(coordinate: str) -> tuple[int, int]:
    col, row = coordinate_from_string(coordinate)
    return row, column_index_from_string(col)


def reconcile(inventory_dir: Path, sheets_root: Path, extraction: extract.Extraction) -> Reconciliation:
    check_ids(extraction.records)
    result = Reconciliation()
    files = sorted(extraction.coverage, key=layouts.chronological_key)
    for relative in files:
        workbook = json.loads(inventory.workbook_file(inventory_dir, relative).read_text(encoding="utf-8"))
        raw = xlsx_raw.read_raw_sheets(sheets_root / relative)
        values = FileValues(relative, workbook, extraction)
        totals = []
        for title, sheet in workbook["sheets"].items():
            raw_cells = raw[title].cells if title in raw else {}
            result.raw_cells += raw[title].non_empty_count if title in raw else 0
            for coordinate in sorted(set(raw_cells) - set(sheet["cells"]), key=_order):
                result.unmapped.append((relative, title, coordinate, "missing from the inventory"))
            for coordinate, cell in sorted(sheet["cells"].items(), key=lambda item: _order(item[0])):
                kind = values.classes.get((title, coordinate))
                if kind == "unknown":
                    result.unmapped.append((relative, title, coordinate, cell["type"]))
                elif coordinate in raw_cells:
                    result.classified += kind is not None
                    result.without_kind += kind is None
                if cell["type"] == "f" and any(name in cell["formula"].upper() for name in TOTAL_FUNCTIONS) and not versions.is_template(relative):
                    totals.append(check_total(values, title, coordinate, cell))
        file_result = roll_up(relative, totals)
        if versions.is_template(relative):
            file_result.status = "no total"
        result.files[relative] = file_result
    result.overlaps = _overlaps(extraction.records, files)
    return result


def _overlaps(records: list, files: list[str]) -> list[tuple[str, str]]:
    by_file: dict[str, Counter] = {relative: Counter() for relative in files}
    for record in records:
        by_file[record["source"]["file"]][(record["amount"], record["direction"], record["label"], record["category"])] += 1
    found = []
    for index, first in enumerate(files):
        for second in files[index + 1:]:
            if by_file[first] and by_file[first] == by_file[second]:
                found.append((first, second))
    return found


def _number(value: Decimal | None) -> str | None:
    return None if value is None else format(value.normalize(), "f")


def _total_entry(total: TotalResult) -> dict:
    return {"sheet": total.sheet, "cell": total.cell, "status": total.status,
            "cached": None if total.cached in (None, "") else _number(total.rounded) if total.rounded is not None else str(total.cached),
            "expected": _number(total.expected), "difference": _number(total.difference),
            "left_out": total.excluded, "reason": total.reason}


def write_reports(result: Reconciliation, out_dir: Path) -> None:
    counts = Counter(file.status for file in result.files.values())
    lines = [
        "# Reconciliation",
        "",
        "Written by `tools/sheets/reconcile.py`. Every SUM-type formula is evaluated exactly over the extracted records (and the balance,",
        "parameter, period and copy values it reads) and compared with its cached value, rounded to 15 significant digits.",
        "A non-record value inside a total's range is left out, so a total that needs it fails and shows the difference.",
        "",
        f"Files: pass {counts['pass']} / fail {counts['fail']} / unverifiable {counts['unverifiable']} / no total {counts['no total']}.",
        f"Non-empty cells classified: {result.classified}/{result.raw_cells} (raw XML); "
        f"texts and formulas with no kind: {result.without_kind}. Unmapped: {len(result.unmapped)} (unmapped-cells.md).",
        f"Files with equal record sets: {len(result.overlaps)}"
        + (" - " + "; ".join(f"{a} = {b}" for a, b in result.overlaps) if result.overlaps else "") + ".",
        "",
        "| File | Status | Totals pass / fail / unverifiable | Failing or unverifiable totals |",
        "|---|---|---|---|",
    ]
    for relative, file in result.files.items():
        per = Counter(total.status for total in file.totals)
        details = "; ".join(
            f"{t.sheet}!{t.cell} {t.status}" + (f" by {t.difference} (cached {t.cached}, rounded {t.rounded}, left out {t.excluded})" if t.status == "fail" else f" ({t.reason})")
            for t in file.totals if t.status != "pass")
        lines.append(f"| {relative} | {file.status} | {per['pass']} / {per['fail']} / {per['unverifiable']} | {details or '-'} |")
    (out_dir / "reconciliation.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    statuses = {"files": [
        {"file": relative, "status": file.status, "failing": [f"{t.sheet}!{t.cell}" for t in file.totals if t.status == "fail"],
         "totals": [_total_entry(t) for t in file.totals]}
        for relative, file in result.files.items()
    ]}
    (out_dir / "reconciliation.json").write_text(json.dumps(statuses, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    unmapped = ["# Unmapped cells", "", "Non-empty cells no documented block covers (kind only, no values). Each also has an unknowns.md row.", "",
                "| File | Sheet | Cell | Type |", "|---|---|---|---|"]
    unmapped += [f"| {f} | {s} | {c} | {t} |" for f, s, c, t in result.unmapped]
    (out_dir / "unmapped-cells.md").write_text("\n".join(unmapped) + "\n", encoding="utf-8")


def main() -> int:
    layout_data = json.loads((inventory.ANALYSIS_DIR / layouts.LAYOUTS_FILE).read_text(encoding="utf-8"))
    groups = {file: group["id"] for group in layout_data["groups"] for file in group["files"]}
    labels = json.loads((inventory.ANALYSIS_DIR / extract.LABELS_FILE).read_text(encoding="utf-8"))
    extraction = extract.extract(inventory.INVENTORY_DIR, groups, labels)
    try:
        result = reconcile(inventory.INVENTORY_DIR, inventory.SHEETS_ROOT, extraction)
    except DuplicateRecordError as error:
        print(f"duplicate ids: {error}")
        return 1
    write_reports(result, inventory.ANALYSIS_DIR)
    counts = Counter(file.status for file in result.files.values())
    print(f"files: pass {counts['pass']} / fail {counts['fail']} / unverifiable {counts['unverifiable']} / no total {counts['no total']}")
    totals = Counter(total.status for file in result.files.values() for total in file.totals)
    print(f"totals: pass {totals['pass']} / fail {totals['fail']} / unverifiable {totals['unverifiable']}")
    print(f"non-empty cells classified: {result.classified}/{result.raw_cells} (raw XML)")
    print(f"texts and formulas with no kind: {result.without_kind}")
    print(f"unmapped: {len(result.unmapped)}")
    print(f"files with equal record sets: {len(result.overlaps)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
