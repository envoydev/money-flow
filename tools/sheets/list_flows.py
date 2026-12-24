import json
import sys
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path

from tools.sheets import inventory
from tools.sheets.daily_labels import HIDDEN_LABELS, answer_key

RULES_FILE = "list-flows.json"
CELL_RULES = ("wrong_sign", "put_aside_cells", "moved_cells", "spent_cells")
LIST = "pot"
BILL_BLOCKS = ("daily", "mandatory", "personal")
SAVINGS_PREFIX = "savings:"

Cell = tuple[str, str, str]


@dataclass(frozen=True)
class Rules:
    put_aside: frozenset[str]
    move_labels: frozenset[str]
    paying_lists: frozenset[str]
    spending_texts: frozenset[str]
    wrong_sign: frozenset[Cell]
    put_aside_cells: frozenset[Cell] = frozenset()
    moved_cells: frozenset[Cell] = frozenset()
    spent_cells: frozenset[Cell] = frozenset()


@dataclass(frozen=True)
class FlowCount:
    purchases: int
    moves: int
    put_aside: int
    from_savings: int = 0


def list_name(text: str) -> str:
    """The name in lower case, without the trailing '+' that marks a bill as paid."""
    return text.strip().rstrip("+ ").casefold()


def plain_name(text: str | None) -> str:
    """The list name of a text that can also hold its amount, such as 'Name(300)+'."""
    return list_name(answer_key(text) or "")


def _cell(record: dict) -> Cell:
    source = record["source"]
    return source["file"], source["sheet"], source["range"]


def _record_pot(record: dict) -> str | None:
    block, _, name = (record["category"] or "").partition(":")
    return plain_name(name) if block == LIST else None


def _is_move(record: dict, rules: Rules) -> bool:
    labels = {tag.casefold() for tag in record["tags"]} - set(HIDDEN_LABELS)
    return (bool(labels) and labels <= rules.move_labels and _record_pot(record) not in rules.paying_lists
            and plain_name(record["label"]) not in rules.spending_texts)


def _turned(amount: str) -> str:
    return amount[1:] if amount.startswith("-") else f"-{amount}"


def apply(records: list[dict], rules: Rules) -> FlowCount:
    """Money put aside, and money that only changes its form, is a transfer: plus into a list, minus out of it.

    A named cell of a saving that takes money out is a payment, so it becomes a spend with a plus."""
    purchases = moves = put_aside = from_savings = 0
    for record in records:
        category, amount = record["category"] or "", record["amount"]
        if record["direction"] == "transfer" and not amount.startswith("-") and _cell(record) in rules.wrong_sign:
            record["direction"] = "spend"
            purchases += not _is_move(record, rules)
        if (record["direction"] == "transfer" and amount.startswith("-") and category.startswith(SAVINGS_PREFIX)
                and _cell(record) in rules.spent_cells):
            record["direction"], record["amount"] = "spend", _turned(amount)
            from_savings += 1
        if record["direction"] != "spend" or category.startswith(SAVINGS_PREFIX) or Decimal(amount) == 0:
            continue
        if _cell(record) in rules.put_aside_cells or (category in BILL_BLOCKS and plain_name(record["label"]) in rules.put_aside):
            record["direction"] = "transfer"
            put_aside += 1
        elif _cell(record) in rules.moved_cells or _is_move(record, rules):
            record["direction"], record["amount"] = "transfer", _turned(amount)
            moves += 1
    return FlowCount(purchases=purchases, moves=moves, put_aside=put_aside, from_savings=from_savings)


def _cells(raw: list[list[str]]) -> frozenset[Cell]:
    return frozenset((file, sheet, span) for file, sheet, span, *_ in raw)


def _amounts(records: list[dict]) -> dict[Cell, Decimal]:
    """What each cell holds without its sign, because a rule turns the sign."""
    found: dict[Cell, Decimal] = defaultdict(Decimal)
    for record in records:
        found[_cell(record)] += abs(Decimal(record["amount"]))
    return found


def _check_cells(raw: dict, records: list[dict]) -> None:
    """A cell rule names a place; its amount shows that the same purchase still stands there."""
    rules = [entry for kind in CELL_RULES for entry in raw[kind]]
    found = _amounts(records)
    unknown = sum(tuple(entry[:3]) not in found for entry in rules)
    if unknown:
        raise ValueError(f"{RULES_FILE}: {unknown} cell(s) have no record")
    without = sum(len(entry) == 3 for entry in rules)
    if without:
        raise ValueError(f"{RULES_FILE}: {without} cell rule(s) have no amount - run -m tools.sheets.list_flows to add it")
    moved = [f"{file} {span}" for file, sheet, span, amount in rules if found[(file, sheet, span)] != Decimal(amount)]
    if moved:
        raise ValueError(f"{RULES_FILE}: {len(moved)} cell(s) now hold another amount: {', '.join(moved)}")


def _rules(raw: dict) -> Rules:
    return Rules(
        put_aside=frozenset(map(plain_name, raw["put_aside"])),
        move_labels=frozenset(label.casefold() for label in raw["move_labels"]),
        paying_lists=frozenset(map(plain_name, raw["paying_lists"])),
        spending_texts=frozenset(map(plain_name, raw["spending_texts"])),
        wrong_sign=_cells(raw["wrong_sign"]),
        put_aside_cells=_cells(raw["put_aside_cells"]),
        moved_cells=_cells(raw["moved_cells"]),
        spent_cells=_cells(raw["spent_cells"]),
    )


def apply_file(records: list[dict], analysis_dir: Path) -> FlowCount | None:
    path = analysis_dir / RULES_FILE
    if not path.exists():
        return None
    raw = json.loads(path.read_text(encoding="utf-8"))
    _check_cells(raw, records)
    return apply(records, _rules(raw))


def add_amounts(analysis_dir: Path, records: list[dict]) -> int:
    """Gives each cell rule with no amount the one its cell holds now."""
    path = analysis_dir / RULES_FILE
    raw = json.loads(path.read_text(encoding="utf-8"))
    found = _amounts(records)
    added = 0
    for entry in (entry for kind in CELL_RULES for entry in raw[kind]):
        if len(entry) == 3 and tuple(entry) in found:
            entry.append(f"{found[tuple(entry)]:f}")
            added += 1
    path.write_text(json.dumps(raw, ensure_ascii=False, indent=1), encoding="utf-8")
    return added


def summary_line(count: FlowCount | None) -> str:
    if count is None:
        return f"list flows: not applied - {RULES_FILE} is missing"
    return (f"list flows: {count.purchases} purchases with the wrong sign, {count.moves} moves out of a list, "
            f"{count.put_aside} rows that put money aside, {count.from_savings} payments from savings")


def main() -> int:
    lines = (inventory.ANALYSIS_DIR / "records.jsonl").read_text(encoding="utf-8").splitlines()
    print(f"amounts added to {add_amounts(inventory.ANALYSIS_DIR, [json.loads(line) for line in lines])} cell rules")
    return 0


if __name__ == "__main__":
    sys.exit(main())
