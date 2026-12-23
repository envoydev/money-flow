"""Proves that two extractions differ only in the labels that came from the bank."""

import json
import sys
from collections import Counter
from pathlib import Path

from tools.sheets import inventory

FIELDS = {"amounts": ("amount", "currency"), "days": ("date",), "categories": ("category",)}
SEEN_ELSEWHERE = {"tags", "bank_labels", *(field for fields in FIELDS.values() for field in fields)}


def run(before_dir: Path, after_dir: Path) -> int:
    before, after = _records(before_dir), _records(after_dir)
    counts = Counter({"records missing": len(before.keys() - after.keys()), "records new": len(after.keys() - before.keys())})
    for record_id in before.keys() & after.keys():
        old, new = before[record_id], after[record_id]
        for name, fields in FIELDS.items():
            counts[f"{name} changed"] += any(old.get(field) != new.get(field) for field in fields)
        rest = (old.keys() | new.keys()) - SEEN_ELSEWHERE
        counts["other fields changed"] += any(old.get(field) != new.get(field) for field in rest)
        (old_own, old_bank), (new_own, new_bank) = _labels(old), _labels(new)
        counts["own labels removed"] += (old_own - new_own).total()
        counts["own labels added"] += (new_own - old_own).total()
        counts["bank labels added"] += (new_bank - old_bank).total()
        counts["bank labels dropped"] += (old_bank - new_bank).total()
    print(", ".join(f"{name} {count}" for name, count in counts.items()))
    return 1 if any(count for name, count in counts.items() if not name.startswith("bank labels")) else 0


def _records(folder: Path) -> dict[str, dict]:
    lines = (folder / "records.jsonl").read_text(encoding="utf-8").splitlines()
    return {record["id"]: record for record in map(json.loads, lines)}


def _labels(record: dict) -> tuple[Counter, Counter]:
    bank = Counter(mark["label"] for mark in record.get("bank_labels", ()))
    return Counter(record["tags"]) - bank, bank


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m tools.bank.verify <folder of the earlier extraction>")
    sys.exit(run(Path(sys.argv[1]), inventory.ANALYSIS_DIR))
