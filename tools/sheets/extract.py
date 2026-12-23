import argparse
import datetime
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from openpyxl.utils.cell import column_index_from_string, coordinate_from_string, get_column_letter

from tools.sheets import bank_labels, daily_labels, inventory, layouts, list_flows, periods, sources, split_items, versions

ANALYSIS_DIR = inventory.ANALYSIS_DIR
LABELS_FILE = "block-labels.json"
RULE_FILES = (daily_labels.RULES_FILE, daily_labels.ANSWERS_FILE, list_flows.RULES_FILE)
TYPED_NUMBER = re.compile(r"=[-+*/().%\s]*\d[-+*/().%\s\d]*")
LITERAL_TYPES = {"n", "d", "b", "e"}
EXCEL_EPOCH = datetime.date(1899, 12, 30)
TYPE_NAMES = {"n": "a number", "d": "a date", "b": "a boolean", "e": "an error value", "s": "text"}
DECIMALS = re.compile(r"\.([0#]+)")


@dataclass
class Extraction:
    records: list = field(default_factory=list)
    balances: list = field(default_factory=list)
    unknowns: list = field(default_factory=list)
    coverage: dict = field(default_factory=dict)
    periods: dict = field(default_factory=dict)
    amount_cells: dict = field(default_factory=dict)


class BlockTexts:
    """The texts that mark a block, a heading or a total in the sheets, by kind."""

    def __init__(self, raw: dict):
        self.sets = {kind: {text.strip() for text in texts} for kind, texts in raw.items() if not kind.startswith("_")}
        self.prefixes = {kind: tuple(texts) for kind, texts in raw.items() if not kind.startswith("_")}

    def is_(self, kind: str, text) -> bool:
        return isinstance(text, str) and text.strip() in self.sets.get(kind, set())

    def starts(self, kind: str, text) -> bool:
        return isinstance(text, str) and text.startswith(self.prefixes.get(kind, ()))

    def kind_of(self, text, kinds: tuple[str, ...]):
        return next((kind for kind in kinds if self.is_(kind, text)), None)


class Sheet:
    def __init__(self, title: str, index: int, data: dict):
        self.title = title
        self.index = index
        self.cells = data["cells"]
        self.max_row = max((coordinate_from_string(c)[1] for c in self.cells), default=0)
        self.max_col = max((column_index_from_string(coordinate_from_string(c)[0]) for c in self.cells), default=0)

    def cell(self, col: int, row: int):
        return self.cells.get(f"{get_column_letter(col)}{row}")

    def text(self, col: int, row: int):
        found = self.cell(col, row)
        return found["value"] if found and found["type"] == "s" else None

    def row_texts(self, row: int) -> list[tuple[int, str]]:
        return sorted((column_index_from_string(coordinate_from_string(c)[0]), v["value"])
                      for c, v in self.cells.items() if coordinate_from_string(c)[1] == row and v["type"] == "s")


def serial_to_date(text) -> str | None:
    try:
        days = float(text)
    except (TypeError, ValueError):
        return None
    if days <= 0:
        return None
    return (EXCEL_EPOCH + datetime.timedelta(days=int(days))).isoformat()


def cell_range(first_col: int, last_col: int, row: int) -> str:
    first, last = f"{get_column_letter(first_col)}{row}", f"{get_column_letter(last_col)}{row}"
    return first if first == last else f"{first}:{last}"


def record_id(relative: str, title: str, span: str) -> str:
    return hashlib.sha256(f"{relative}|{title}|{span}".encode("utf-8")).hexdigest()[:16]


def shown_decimals(number_format: str):
    if not number_format or number_format == "General":
        return None
    match = DECIMALS.search(number_format.split(";")[0])
    return len(match.group(1)) if match else 0


class FileContext:
    def __init__(self, relative: str, workbook: dict, labels: BlockTexts, extraction: Extraction):
        self.relative = relative
        self.labels = labels
        self.extraction = extraction
        self.sheets = [Sheet(title, index, data) for index, (title, data) in enumerate(workbook["sheets"].items())]
        self.classes: dict[tuple[str, str], str] = {}
        self.period_start = None
        self.period_end = None

    def sheet_named(self, kind: str) -> list[Sheet]:
        return [sheet for sheet in self.sheets if self.labels.is_(kind, sheet.title)]

    def classify(self, sheet: Sheet, col: int, row: int, kind: str) -> None:
        key = (sheet.title, f"{get_column_letter(col)}{row}")
        if key in self.classes:
            raise ValueError(f"{self.relative} sheet {sheet.index + 1}, {key[1]} classified twice: {self.classes[key]} and {kind}")
        self.classes[key] = kind

    def is_classified(self, sheet: Sheet, col: int, row: int) -> bool:
        return (sheet.title, f"{get_column_letter(col)}{row}") in self.classes

    def source(self, sheet: Sheet, span: str) -> dict:
        return {"file": self.relative, "sheet": sheet.title, "range": span}

    def unknown(self, sheet: Sheet, span: str, seen: str, unclear: str, record=None) -> None:
        entry = {"source": self.source(sheet, span), "seen": seen, "unclear": unclear}
        if record is not None:
            entry["record_id"] = record["id"]
        self.extraction.unknowns.append(entry)

    def amount_of(self, sheet: Sheet, col: int, row: int, span: str):
        found = sheet.cell(col, row)
        if found is None or found["type"] == "f":
            return None
        if found["type"] == "s" and not any(ch.isdigit() for ch in found["value"]):
            return None
        if found["type"] != "n":
            self.classify(sheet, col, row, "unknown")
            self.unknown(sheet, span, f"{TYPE_NAMES[found['type']]} in an amount cell", "not a number, so no record was made")
            return None
        return found

    def add_record(self, sheet: Sheet, row: int, first_col: int, last_col: int, amount_col: int, direction: str,
                   category: str, tags: list[str], label_col: int | None, currency: str = "UAH", date: str | None = None,
                   extra_cells: tuple[int, ...] = (), signed: bool = False):
        span = cell_range(first_col, last_col, row)
        found = self.amount_of(sheet, amount_col, row, span)
        if found is None:
            return None
        self.classify(sheet, amount_col, row, "record")
        for col in extra_cells:
            extra = sheet.cell(col, row)
            if extra is not None and extra["type"] in LITERAL_TYPES:
                self.classify(sheet, col, row, "record")
        label = sheet.cell(label_col, row) if label_col else None
        record = {
            "id": record_id(self.relative, sheet.title, span),
            "date": date,
            "period_start": self.period_start,
            "period_end": self.period_end,
            "amount": found["raw"],
            "currency": currency,
            "direction": direction,
            "label": label["value"] if label is not None and label["type"] == "s" else None,
            "category": category,
            "tags": tags,
            "source": self.source(sheet, span),
        }
        self.extraction.records.append(record)
        self.extraction.amount_cells[(self.relative, sheet.title, f"{get_column_letter(amount_col)}{row}")] = record["id"]
        decimals = shown_decimals(found.get("number_format"))
        fraction = found["raw"].split(".")[1] if "." in found["raw"] and "E" not in found["raw"].upper() else ""
        if decimals is not None and len(fraction) > decimals:
            self.unknown(sheet, span, "an amount with more decimals than its number format shows", "which value was meant", record)
        if found["raw"].startswith("-") and direction in ("income", "spend") and not signed:
            self.unknown(sheet, span, f"a negative amount in a {direction} block", "refund, correction or other reading", record)
        return record

    def add_balance(self, sheet: Sheet, row: int, first_col: int, last_col: int, amount_col: int, kind: str,
                    label_col: int | None, currency: str = "UAH") -> None:
        span = cell_range(first_col, last_col, row)
        found = self.amount_of(sheet, amount_col, row, span)
        if found is None:
            return
        self.classify(sheet, amount_col, row, "balance")
        label = sheet.cell(label_col, row) if label_col else None
        self.extraction.balances.append({
            "id": record_id(self.relative, sheet.title, span),
            "period_start": self.period_start,
            "period_end": self.period_end,
            "amount": found["raw"],
            "currency": currency,
            "kind": kind,
            "label": label["value"] if label is not None and label["type"] == "s" else None,
            "source": self.source(sheet, span),
        })

    def mark(self, sheet: Sheet, col: int, row: int, kind: str) -> None:
        found = sheet.cell(col, row)
        if found is not None and found["type"] in LITERAL_TYPES:
            self.classify(sheet, col, row, kind)

    def read_period(self, sheet: Sheet) -> None:
        start = sheet.cell(2, 1)
        if start is not None and start["type"] == "d":
            self.classify(sheet, 2, 1, "period")
            self.period_start = serial_to_date(start["raw"])
        else:
            self.unknown(sheet, "B1", "no period start date in B1", "the period of every no-day record in this file")
        end = sheet.cell(4, 1)
        if end is not None and end["type"] == "f":
            self.period_end = serial_to_date(end.get("cached"))
        elif end is not None and end["type"] == "d":
            self.classify(sheet, 4, 1, "period")
            self.period_end = serial_to_date(end["raw"])

    def sweep(self) -> None:
        for sheet in self.sheets:
            for coordinate, found in sorted(sheet.cells.items(), key=lambda item: _order(item[0])):
                if (sheet.title, coordinate) in self.classes:
                    continue
                if found["type"] in LITERAL_TYPES:
                    self.classes[(sheet.title, coordinate)] = "unknown"
                    self.unknown(sheet, coordinate, f"{TYPE_NAMES[found['type']]} outside every documented block", "what it records")
                elif found["type"] == "f" and TYPED_NUMBER.fullmatch(found["formula"]):
                    self.classes[(sheet.title, coordinate)] = "unknown"
                    self.unknown(sheet, coordinate, "a number typed as a formula", "what it records, so no record was made")


def _order(coordinate: str) -> tuple[int, int]:
    col, row = coordinate_from_string(coordinate)
    return row, column_index_from_string(col)


def _source_order(item: dict, file_order: dict, sheet_order: dict) -> tuple:
    source = item["source"]
    first = source["range"].split(":")[0]
    return (file_order[source["file"]], sheet_order[(source["file"], source["sheet"])], *_order(first))


def extract(inventory_dir: Path, groups: dict[str, str], labels: dict) -> Extraction:
    from tools.sheets.versions import new_family, old_family

    extraction = Extraction()
    parsed = BlockTexts(labels)
    files = sorted(groups, key=layouts.chronological_key)
    sheet_order: dict[tuple[str, str], int] = {}
    for relative in files:
        workbook = json.loads(inventory.workbook_file(inventory_dir, relative).read_text(encoding="utf-8"))
        context = FileContext(relative, workbook, parsed, extraction)
        for sheet in context.sheets:
            sheet_order[(relative, sheet.title)] = sheet.index
        if versions.is_template(relative):
            context.classes = {(s.title, c): "template" for s in context.sheets for c, v in s.cells.items() if v["type"] in LITERAL_TYPES}
        else:
            family = versions.family_of(relative, groups[relative])
            (old_family if family == "old" else new_family).extract_file(context)
            context.sweep()
            extraction.periods[relative] = (context.period_start, context.sheets[0].title)
        extraction.coverage[relative] = context.classes
    _flag_shared_periods(extraction, files)
    file_order = {relative: index for index, relative in enumerate(files)}
    for items in (extraction.records, extraction.balances, extraction.unknowns):
        items.sort(key=lambda item: _source_order(item, file_order, sheet_order))
    return extraction


def _flag_shared_periods(extraction: Extraction, files: list[str]) -> None:
    by_start = defaultdict(list)
    for relative, (start, _) in extraction.periods.items():
        if start is not None:
            by_start[start].append(relative)
    for relative in files:
        if relative not in extraction.periods:
            continue
        start, title = extraction.periods[relative]
        sharing = [other for other in by_start.get(start, []) if other != relative]
        if sharing:
            extraction.unknowns.append({
                "source": {"file": relative, "sheet": title, "range": "B1"},
                "seen": f"the period start in B1 equals the one in {', '.join(sharing)}",
                "unclear": "which file's period is right; the file whose month differs from it takes the month of its name",
            })


def _write_jsonl(path: Path, items: list) -> None:
    path.write_text("".join(json.dumps(item, ensure_ascii=False, sort_keys=True) + "\n" for item in items), encoding="utf-8")


def write_outputs(extraction: Extraction, out_dir: Path) -> None:
    _write_jsonl(out_dir / "records.jsonl", extraction.records)
    _write_jsonl(out_dir / "balances.jsonl", extraction.balances)
    _write_jsonl(out_dir / "unknowns.jsonl", extraction.unknowns)
    coverage = {relative: dict(Counter(classes.values())) for relative, classes in extraction.coverage.items()}
    (out_dir / "coverage.json").write_text(json.dumps(coverage, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
    lines = [
        "# Unknowns",
        "",
        "Written by `tools/sheets/extract.py`. One row per file, sheet and kind of item the documentation does not settle; no values are shown.",
        "'With records' counts the cells that still have a record in records.jsonl under the documented reading; the rest have none.",
        "Every single item, with its record id, is in unknowns.jsonl.",
        "",
        "| # | File | Sheet | Seen | Unclear | Cells | Ranges | With records |",
        "|---|---|---|---|---|---|---|---|",
    ]
    grouped: dict[tuple, list] = {}
    for item in extraction.unknowns:
        source = item["source"]
        grouped.setdefault((source["file"], source["sheet"], item["seen"], item["unclear"]), []).append(item)
    for index, ((file, sheet, seen, unclear), items) in enumerate(grouped.items(), start=1):
        ranges = ", ".join(item["source"]["range"] for item in items)
        with_records = sum(1 for item in items if "record_id" in item)
        lines.append(f"| {index} | {file} | {sheet} | {seen} | {unclear} | {len(items)} | {ranges} | {with_records} |")
    (out_dir / "unknowns.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def _report(extraction: Extraction) -> None:
    per_year = Counter(record["source"]["file"].split("/")[0] for record in extraction.records)
    print(f"records: {len(extraction.records)}")
    for year, count in sorted(per_year.items()):
        print(f"  {year}: {count}")
    digits = defaultdict(int)
    for record in extraction.records:
        fraction = record["amount"].split(".")[1] if "." in record["amount"] else ""
        digits[record["currency"]] = max(digits[record["currency"]], len(fraction))
    print("max fractional digits: " + ", ".join(f"{currency} {count}" for currency, count in sorted(digits.items())))
    print(f"directions: {dict(Counter(r['direction'] for r in extraction.records))}")
    print(f"balances: {len(extraction.balances)}")
    print(f"unknowns: {len(extraction.unknowns)} (with a record: {sum(1 for u in extraction.unknowns if 'record_id' in u)})")
    classes = Counter(kind for classes in extraction.coverage.values() for kind in classes.values())
    print(f"literal cells classified: {sum(classes.values())} {dict(classes)}")


def outdated_workbooks(sheets_root: Path, inventory_dir: Path, grouped: dict[str, str]) -> list[str]:
    """The workbooks that the inventory or the layout step has not read as they are now."""
    now = {source.relative: source.sha256 for source in sources.list_sources(sheets_root)}
    manifest = inventory_dir / "manifest.json"
    files = json.loads(manifest.read_text(encoding="utf-8"))["files"] if manifest.exists() else []
    read = {entry["file"]: entry["sha256"] for entry in files}
    return sorted(name for name in now.keys() | read.keys() if not now.get(name) == read.get(name) == grouped.get(name))


def main(arguments: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m tools.sheets.extract")
    parser.add_argument("--without-rules", action="store_true", help="extract also when a rule file is missing")
    options = parser.parse_args(arguments)
    layout_data = json.loads((ANALYSIS_DIR / layouts.LAYOUTS_FILE).read_text(encoding="utf-8"))
    groups = {file: group["id"] for group in layout_data["groups"] for file in group["files"]}
    outdated = outdated_workbooks(inventory.SHEETS_ROOT, inventory.INVENTORY_DIR, layout_data.get("workbooks", {}))
    if outdated:
        print(f"{len(outdated)} workbook(s) are new or changed since the last inventory - nothing written; "
              "run -m tools.sheets.inventory, then -m tools.sheets.layouts:", *outdated, sep="\n  ", file=sys.stderr)
        return 1
    missing = [name for name in RULE_FILES if not (ANALYSIS_DIR / name).exists()]
    if missing and not options.without_rules:
        print(f"{len(missing)} rule file(s) are missing - nothing written; put them back in {ANALYSIS_DIR}, "
              "or run with --without-rules:", *missing, sep="\n  ", file=sys.stderr)
        return 1
    labels = json.loads((ANALYSIS_DIR / LABELS_FILE).read_text(encoding="utf-8"))
    extraction = extract(inventory.INVENTORY_DIR, groups, labels)
    starts = {file: start for file, (start, _) in extraction.periods.items()}
    copied = periods.use_file_months(starts, extraction.records + extraction.balances)
    split = split_items.split_rows(extraction.records, extraction.unknowns, record_id)
    extraction.records, extraction.unknowns = split.records, split.unknowns
    moved = periods.move_late_records(extraction.records)
    labelled = daily_labels.apply_files(extraction.records, ANALYSIS_DIR)
    flows = list_flows.apply_file(extraction.records, ANALYSIS_DIR)
    # Last, because the rules above read the labels.
    from_bank = bank_labels.apply_file(extraction.records, ANALYSIS_DIR)
    write_outputs(extraction, ANALYSIS_DIR)
    _report(extraction)
    print(split_items.summary_line(split.count))
    print(periods.file_months_line(copied))
    print(periods.summary_line(moved))
    print(daily_labels.summary_line(labelled))
    print(list_flows.summary_line(flows))
    print(bank_labels.summary_line(from_bank))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
