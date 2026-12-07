import re
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal

BLOCKS = ("daily", "mandatory")
AMOUNT = re.compile(r"\(\s*(-?\d+(?:[.,]\d+)?)\s*\)")
SEPARATORS = ",;\n"
KEPT_WHOLE = "a many-item row whose items do not add up to its amount"
KEPT_WHOLE_UNCLEAR = "which item amounts are right; the row stays one record"


@dataclass(frozen=True)
class SplitCount:
    rows: int
    items: int
    kept_whole: int


@dataclass(frozen=True)
class SplitResult:
    records: list
    unknowns: list
    count: SplitCount


def _parts(text: str) -> list[str]:
    parts, current, depth = [], [], 0
    for char in text:
        if char == "(":
            depth += 1
        elif char == ")":
            depth = max(depth - 1, 0)
        if char in SEPARATORS and depth == 0:
            parts.append("".join(current))
            current = []
        else:
            current.append(char)
    parts.append("".join(current))
    return [part.strip() for part in parts if part.strip()]


def _amount(part: str) -> Decimal | None:
    found = AMOUNT.findall(part)
    return Decimal(found[0].replace(",", ".")) if len(found) == 1 else None


def _items(record: dict) -> list[tuple[str, Decimal]] | None:
    parts = _parts(record["label"])
    amounts = [_amount(part) for part in parts]
    if len(parts) < 2 or None in amounts or sum(amounts) != Decimal(record["amount"]):
        return None
    return list(zip(parts, amounts))


def _is_many_item(record: dict) -> bool:
    return record["category"] in BLOCKS and record["label"] is not None and len(AMOUNT.findall(record["label"])) >= 2


def _item_record(record: dict, number: int, text: str, amount: Decimal,
                 make_id: Callable[[str, str, str], str]) -> dict:
    source = {**record["source"], "item": number}
    item_id = make_id(source["file"], source["sheet"], f"{source['range']}#{number}")
    return {**record, "id": item_id, "amount": format(amount, "f"), "label": text, "row_label": record["label"],
            "tags": list(record["tags"]), "source": source}


def split_rows(records: list, unknowns: list, make_id: Callable[[str, str, str], str]) -> SplitResult:
    new_records, items_of, kept = [], {}, []
    for record in records:
        if not _is_many_item(record):
            new_records.append(record)
            continue
        items = _items(record)
        if items is None:
            new_records.append(record)
            kept.append(record)
            continue
        made = [_item_record(record, number, text, amount, make_id)
                for number, (text, amount) in enumerate(items, start=1)]
        items_of[record["id"]] = made
        new_records.extend(made)
    new_unknowns = []
    for unknown in unknowns:
        made = items_of.get(unknown.get("record_id"))
        if made is None:
            new_unknowns.append(unknown)
        else:
            new_unknowns.extend({**unknown, "source": item["source"], "record_id": item["id"]} for item in made)
    new_unknowns.extend({"source": record["source"], "seen": KEPT_WHOLE, "unclear": KEPT_WHOLE_UNCLEAR,
                         "record_id": record["id"]} for record in kept)
    count = SplitCount(rows=len(items_of), items=sum(len(made) for made in items_of.values()), kept_whole=len(kept))
    return SplitResult(new_records, new_unknowns, count)


def summary_line(count: SplitCount) -> str:
    return (f"split items: {count.rows} rows into {count.items} records; "
            f"{count.kept_whole} many-item rows kept whole (items do not add up)")
