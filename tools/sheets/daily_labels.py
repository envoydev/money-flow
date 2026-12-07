import json
import re
from dataclasses import dataclass
from pathlib import Path

RULES_FILE = "label-rules.json"
ANSWERS_FILE = "daily-unlabelled.md"
DAILY = "daily"
TEXT_COLUMN = "Text in the sheet"
SUGGESTED_COLUMN = "Suggested labels"
YOURS_COLUMN = "Your labels"
WHITESPACE = re.compile(r"\s+")


@dataclass(frozen=True)
class DailyLabelCount:
    daily: int
    labelled: int


def normalize(text: str | None) -> str | None:
    if text is None:
        return None
    return WHITESPACE.sub(" ", text).strip().casefold()


def load_rules(path: Path) -> dict[str, tuple[str, ...]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    rules = {}
    for label, patterns in raw.items():
        if not isinstance(patterns, list) or not all(isinstance(pattern, str) for pattern in patterns):
            raise ValueError(f"{RULES_FILE}: the patterns of {label} are not a list of strings")
        rules[label] = tuple(pattern.strip().casefold() for pattern in patterns if pattern.strip())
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
        answers.setdefault(normalize(cells[columns[TEXT_COLUMN]]), set()).update(labels)
    return {text: tuple(sorted(labels)) for text, labels in answers.items()}


def labels_for(text: str | None, rules: dict[str, tuple[str, ...]], answers: dict[str, tuple[str, ...]]) -> tuple[str, ...]:
    normalized = normalize(text)
    if normalized is None:
        return ()
    if normalized in answers:
        return answers[normalized]
    return tuple(sorted(label for label, patterns in rules.items() if any(pattern in normalized for pattern in patterns)))


def apply(records: list[dict], rules: dict[str, tuple[str, ...]], answers: dict[str, tuple[str, ...]]) -> DailyLabelCount:
    daily = labelled = 0
    for record in records:
        if record["category"] != DAILY:
            continue
        labels = labels_for(record["label"], rules, answers)
        # A block's records can share one tags list, so each record gets a new one.
        record["tags"] = [DAILY, *labels]
        daily += 1
        labelled += bool(labels)
    return DailyLabelCount(daily=daily, labelled=labelled)


def apply_files(records: list[dict], analysis_dir: Path) -> DailyLabelCount | None:
    rules_path, answers_path = analysis_dir / RULES_FILE, analysis_dir / ANSWERS_FILE
    if not rules_path.exists() or not answers_path.exists():
        return None
    return apply(records, load_rules(rules_path), load_answers(answers_path))


def summary_line(count: DailyLabelCount | None) -> str:
    if count is None:
        return f"daily labels: not applied - {RULES_FILE} or {ANSWERS_FILE} is missing"
    return f"daily labels: {count.labelled} of {count.daily} daily records labelled"
