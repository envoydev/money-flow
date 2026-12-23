import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

LABELS_FILE = "bank-labels.json"


@dataclass(frozen=True)
class BankLabelCount:
    labels: int
    records: int
    unfit: int


def apply_file(records: list[dict], analysis_dir: Path) -> BankLabelCount | None:
    """Adds the labels that tools.bank.compare proved, each to the one record that still has the same place and values."""
    path = analysis_dir / LABELS_FILE
    if not path.exists():
        return None
    # A row added above a record gives the record a new id, so it is found by its values and never by its id.
    by_values = defaultdict(list)
    for record in records:
        source = record["source"]
        by_values[source["file"], source["sheet"], record["date"], record["amount"], record["label"]].append(record)
    added = changed = unfit = 0
    for entry in json.loads(path.read_text(encoding="utf-8")).values():
        found = by_values[entry["file"], entry["sheet"], entry["day"], entry["amount"], entry["note"]]
        if len(found) != 1:
            unfit += 1
            continue
        count = _add(found[0], entry["labels"])
        added += count
        changed += count > 0
    return BankLabelCount(labels=added, records=changed, unfit=unfit)


def _add(record: dict, marks: list[dict]) -> int:
    present = {tag.casefold() for tag in record["tags"]}
    new = [mark for mark in marks if mark["label"].casefold() not in present]
    if new:
        record["tags"] = [*record["tags"], *(mark["label"] for mark in new)]
        record["bank_labels"] = new
    return len(new)


def summary_line(count: BankLabelCount | None) -> str:
    if count is None:
        return f"bank labels: not applied - {LABELS_FILE} is missing"
    line = f"bank labels: {count.labels} added to {count.records} records"
    return f"{line}; {count.unfit} fit no record - run tools.bank.compare, then extract again" if count.unfit else line
