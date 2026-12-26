import json
import re
from dataclasses import dataclass, replace
from pathlib import Path

from tools.sheets.split_items import AMOUNT, BLOCKS

RULES_FILE = "label-rules.json"
ANSWERS_FILE = "daily-unlabelled.md"
TEXT_COLUMN = "Text in the sheet"
SUGGESTED_COLUMN = "Suggested labels"
YOURS_COLUMN = "Your labels"
WHITESPACE = re.compile(r"\s+")
WORD_START = "^"


# The app's English names of the sheet blocks (client/src/app/core/core.messages.ts, sheetTitles).
BLOCK_NAMES = {
    "income": "Income",
    "carry_over": "Left from last period",
    "mandatory": "Fixed bills",
    "planned": "Planned buys",
    "subscriptions": "Subscriptions",
    "daily": "Everyday",
    "personal": "Personal",
    "apartment": "Apartment",
    "cash_ledger": "Old cash book",
    "pot": "Set aside",
}
CATEGORY_PREFIXES = ("pot:", "savings:")
SAVED_MONEY = "Saved money"
RULED_DIRECTIONS = ("spend", "planned")
# The app hides these labels (server/src/MoneyFlow.Server/Periods/CategoryKinds.cs, Flags).
HIDDEN_LABELS = ("pot", "savings", "not_counted")


@dataclass(frozen=True)
class RestLabelCount:
    ruled: int
    general: int
    from_rule: int = 0


@dataclass(frozen=True)
class DailyLabelCount:
    records: int
    labelled: int
    rest: RestLabelCount = RestLabelCount(ruled=0, general=0)
    from_rule: int = 0
    unused_answers: int = 0


def normalize(text: str | None) -> str | None:
    if text is None:
        return None
    return WHITESPACE.sub(" ", text).strip().casefold()


def answer_key(text: str | None) -> str | None:
    return None if text is None else normalize(AMOUNT.sub("", text))


def load_rules(path: Path) -> dict[str, tuple[str, ...]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    rules = {}
    for position, (label, patterns) in enumerate(raw.items(), start=1):
        if not isinstance(patterns, list) or not all(isinstance(pattern, str) for pattern in patterns):
            raise ValueError(f"{RULES_FILE}: the patterns of entry {position} are not a list of strings")
        rules[label] = tuple(pattern.strip().casefold() for pattern in patterns
                             if pattern.strip().removeprefix(WORD_START).strip())
    return rules


def _cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().removeprefix("|").removesuffix("|").split("|")]


def _parts(cell: str) -> list[str]:
    return [part.strip() for part in cell.split(",") if part.strip()]


def load_answers(path: Path) -> dict[str, tuple[str, ...]]:
    lines = path.read_text(encoding="utf-8").splitlines()
    start = next((index for index, line in enumerate(lines) if line.startswith("|")), None)
    if start is None:
        raise ValueError(f"{ANSWERS_FILE}: no table")
    header = _cells(lines[start])
    columns = {}
    for name in (TEXT_COLUMN, SUGGESTED_COLUMN, YOURS_COLUMN):
        if name not in header:
            raise ValueError(f"{ANSWERS_FILE}: the table has no '{name}' column")
        columns[name] = header.index(name)
    answers: dict[str, set[str]] = {}
    for number, line in enumerate(lines[start + 2:], start=start + 3):
        if line.startswith("## "):
            break
        if not line.startswith("|"):
            continue
        cells = _cells(line)
        if len(cells) > len(header):
            raise ValueError(f"{ANSWERS_FILE} line {number}: more cells than the header - a '|' inside a cell?")
        cells += [""] * (len(header) - len(cells))
        labels = _parts(cells[columns[YOURS_COLUMN]]) or _parts(cells[columns[SUGGESTED_COLUMN]])
        answers.setdefault(answer_key(cells[columns[TEXT_COLUMN]]), set()).update(labels)
    return {text: tuple(sorted(labels)) for text, labels in answers.items()}


def _matches(pattern: str, text: str) -> bool:
    if pattern.startswith(WORD_START):
        return re.search(r"(?<!\w)" + re.escape(pattern.removeprefix(WORD_START).strip()), text) is not None
    return pattern in text


def _rule_labels(text: str | None, rules: dict[str, tuple[str, ...]]) -> tuple[str, ...]:
    normalized = normalize(text)
    if normalized is None:
        return ()
    return tuple(sorted(label for label, patterns in rules.items() if any(_matches(pattern, normalized) for pattern in patterns)))


def cell_key(source: dict | None) -> str | None:
    if not source:
        return None
    return answer_key(f"cell {source['file']} {source['sheet']} {source['range']}")


def _record_key(record: dict) -> str | None:
    return answer_key(record.get("label")) or cell_key(record.get("source"))


def record_answer(record: dict, answers: dict[str, tuple[str, ...]]) -> tuple[str, ...] | None:
    """The answer row for the record's text, or for its sheet cell when the text gives no key; None when no row."""
    key = _record_key(record)
    return answers.get(key) if key else None


def _row_answer(record: dict, answers: dict[str, tuple[str, ...]]) -> tuple[str, ...]:
    # A row answer with several labels does not say which label is this item's.
    row_labels = answers.get(answer_key(record.get("row_label")), ())
    return row_labels if len(row_labels) == 1 else ()


def apply(records: list[dict], rules: dict[str, tuple[str, ...]], answers: dict[str, tuple[str, ...]]) -> DailyLabelCount:
    considered = labelled = from_rule = 0
    for record in records:
        if record["category"] not in BLOCKS:
            continue
        answer = record_answer(record, answers)
        ruled = () if answer is not None else _rule_labels(record["label"], rules)
        labels = answer or ruled or _row_answer(record, answers)
        # A block's records can share one tags list, so each record gets a new one.
        record["tags"] = [record["category"], *labels]
        considered += 1
        labelled += bool(labels)
        from_rule += bool(ruled)
    return DailyLabelCount(records=considered, labelled=labelled, from_rule=from_rule)


def _is_visible(label: str) -> bool:
    return label.casefold() not in HIDDEN_LABELS


def category_label(record: dict) -> str:
    category = record["category"]
    name = BLOCK_NAMES.get(category, category)
    for prefix in CATEGORY_PREFIXES:
        name = name.removeprefix(prefix)
    is_saving = category in BLOCK_NAMES and any(tag.casefold() == "savings" for tag in record["tags"])
    return SAVED_MONEY if is_saving or not _is_visible(name) else name


def label_rest(records: list[dict], rules: dict[str, tuple[str, ...]], answers: dict[str, tuple[str, ...]]) -> RestLabelCount:
    """Drops the block's own mark, then labels each record that shows none: by its answer row, by a rule for a spend,
    else by its category."""
    ruled = general = from_rule = 0
    for record in records:
        if record["category"] in BLOCK_NAMES:
            record["tags"] = [tag for tag in record["tags"] if tag != record["category"]]
        if any(_is_visible(tag) for tag in record["tags"]):
            continue
        answer = record_answer(record, answers)
        by_rule = answer is None and record["direction"] in RULED_DIRECTIONS
        found = _rule_labels(record["label"], rules) if by_rule else answer or ()
        labels = [label for label in found if _is_visible(label)]
        ruled += bool(labels)
        general += not labels
        from_rule += by_rule and bool(labels)
        record["tags"] = [*record["tags"], *(labels or [category_label(record)])]
    return RestLabelCount(ruled=ruled, general=general, from_rule=from_rule)


def _unused_answers(records: list[dict], answers: dict[str, tuple[str, ...]]) -> int:
    asked = {key for record in records for key in (_record_key(record), answer_key(record.get("row_label")))}
    return len(answers.keys() - asked)


def apply_files(records: list[dict], analysis_dir: Path) -> DailyLabelCount | None:
    rules_path, answers_path = analysis_dir / RULES_FILE, analysis_dir / ANSWERS_FILE
    if not rules_path.exists() or not answers_path.exists():
        return None
    rules, answers = load_rules(rules_path), load_answers(answers_path)
    count = apply(records, rules, answers)
    rest = label_rest(records, rules, answers)
    return replace(count, rest=rest, from_rule=count.from_rule + rest.from_rule, unused_answers=_unused_answers(records, answers))


def summary_line(count: DailyLabelCount | None) -> str:
    if count is None:
        return f"labels: not applied - {RULES_FILE} or {ANSWERS_FILE} is missing"
    return (f"labels: {count.labelled} of {count.records} daily and mandatory records labelled; "
            f"{count.rest.ruled} more by an answer row or a rule, {count.rest.general} with the name of their category; "
            f"{count.from_rule} from a word rule; {count.unused_answers} answer rows fit no record")
