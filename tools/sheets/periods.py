import calendar
from collections import Counter
from datetime import date, timedelta

from tools.sheets import layouts


def _start_in(year: int, month: int, day: int) -> date:
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def _shift(year: int, month: int, by: int) -> tuple[int, int]:
    index = year * 12 + month - 1 + by
    return index // 12, index % 12 + 1


def computed_period(day: date, start_day: int) -> tuple[date, date]:
    start = _start_in(day.year, day.month, start_day)
    if day < start:
        start = _start_in(*_shift(day.year, day.month, -1), start_day)
    following = _start_in(*_shift(start.year, start.month, 1), start_day)
    return start, following - timedelta(days=1)


def _holding(pairs: list[tuple[date, date]], day: date) -> tuple[date, date] | None:
    holding = [pair for pair in pairs if pair[0] <= day <= pair[1]]
    return max(holding) if holding else None


def move_late_records(records: list) -> int:
    pairs = sorted({(date.fromisoformat(r["period_start"]), date.fromisoformat(r["period_end"]))
                    for r in records if r.get("period_start") and r.get("period_end")})
    moved = 0
    for record in records:
        if not record.get("date") or not record.get("period_end"):
            continue
        day = date.fromisoformat(record["date"])
        if day <= date.fromisoformat(record["period_end"]):
            continue
        sheet_start = date.fromisoformat(record["period_start"])
        start, end = _holding(pairs, day) or computed_period(day, sheet_start.day)
        record["period_start"], record["period_end"] = start.isoformat(), end.isoformat()
        moved += 1
    return moved


def use_file_months(starts: dict[str, str | None], items: list[dict]) -> list[str]:
    """Moves the records of a workbook that copied another one's period start to the month of its file."""
    counts = Counter(starts.values())
    moved = []
    for file, text in starts.items():
        year, month, _ = layouts.chronological_key(file)
        if text is None or counts[text] < 2 or month > 12 or year == 9999:
            continue
        old = date.fromisoformat(text)
        if (old.year, old.month) == (year, month):
            continue
        start, end = computed_period(_start_in(year, month, old.day), old.day)
        _move(file, old, start, end, items)
        moved.append(file)
    return moved


def _move(file: str, old: date, start: date, end: date, items: list[dict]) -> None:
    own = [item for item in items if item["source"]["file"] == file and item["period_start"] == old.isoformat()]
    days = {date.fromisoformat(item["date"]) for item in own if item.get("date")}
    # Typed days are right by themselves; days counted from the copied start are as wrong as it is.
    follows = not any(start <= day <= end for day in days)
    for item in own:
        item["period_start"], item["period_end"] = start.isoformat(), end.isoformat()
        if follows and item.get("date"):
            item["date"] = (date.fromisoformat(item["date"]) + (start - old)).isoformat()


def file_months_line(files: list[str]) -> str:
    return f"workbooks with a copied period start, moved to the month of the file: {len(files)}"


def summary_line(count: int) -> str:
    return f"late records moved to their period: {count}"
