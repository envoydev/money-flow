"""What came to the banks and what left them, beside what the sheets say, for each period and year in whole hryvnias."""

from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import date

from tools.bank import tables, ukrsib
from tools.bank.match import BankRow, Result, SheetRow
from tools.bank.missing import CASH, CASH_IN, FEE, MissingRow

CURRENCY = "UAH"
CAME, INCOME, LEFT, TAKEN, SPENT, PAID, NOT_PAID = "came", "income", "left", "cash", "spent", "paid", "not paid"
COLUMNS = (
    "Came to the banks", "Income in the sheets", "Difference", "Paid by card or transfer", "Cash taken out, less cash put in",
    "Spending in the sheets", "Of it with a payment", "Of it with no payment",
)
OPEN_COLUMNS = ("Name in the bank", "Kind", "Payments", "Total", "Years", "What is it")
MOST_NAMES = 30


def text(rows: list[BankRow], records: list[SheetRow], result: Result) -> str:
    periods = sorted({(r.period_start, r.period_end) for r in records if r.period_start and r.period_end})
    sums = _sums(rows, records, result, periods)
    years = defaultdict(Counter)
    for start, found in sums.items():
        years[start.year].update(found)
    lines = [
        "# The banks beside the sheets",
        "",
        "Money moved between your own accounts and money that a shop or a person gave back are left out. Only hryvnia accounts and records are counted.",
        "A record with no payment was paid in cash, or from an account that is not here.",
        "",
        "## By the year in which a period starts",
        "",
        *tables.table(("Year", *COLUMNS), [(year, *_cells(years[year])) for year in sorted(years)]),
        "",
        "## By period",
        "",
        *tables.table(("Period from", *COLUMNS), [(start, *_cells(sums[start])) for start in sorted(sums)]),
    ]
    return "\n".join(lines) + "\n"


def open_names(open_rows: list[MissingRow], before: list[dict[str, str]]) -> str:
    """The names with the largest sums that no record explains, with the answers of the earlier file."""
    answers = {(row["Name in the bank"], row["Kind"]): row["What is it"] for row in before if row["What is it"]}
    groups = defaultdict(list)
    for item in open_rows:
        if item.row.currency == CURRENCY and item.kind not in (CASH, CASH_IN, FEE):
            groups[tables.clean(ukrsib.NOTE.split(item.row.description)[0]), item.kind].append(item.row)
    largest = sorted(groups.items(), key=lambda group: (-sum(row.paid for row in group[1]), group[0]))
    shown = [group for number, group in enumerate(largest) if number < MOST_NAMES or group[0] in answers]
    lines = [
        "# The largest sums that no sheet record explains",
        "",
        "Write in 'What is it' what you know, for example 'my own card', 'dollars bought' or 'a loan given back'.",
        "",
        *tables.table(OPEN_COLUMNS, [_open_name(key, rows, answers) for key, rows in shown]),
    ]
    return "\n".join(lines) + "\n"


def _open_name(key: tuple[str, str], rows: list[BankRow], answers: dict[tuple[str, str], str]) -> tuple:
    years = ", ".join(str(year) for year in sorted({row.day.year for row in rows}))
    return (*key, len(rows), _whole(sum(row.paid for row in rows)), years, answers.get(key, ""))


def _sums(rows, records, result: Result, periods: list[tuple[date, date]]) -> dict[date, Counter]:
    aside = {*result.own_moves, *result.refunds}
    paid = {record_id for found in result.matches for record_id in found.record_ids}
    starts = [start for start, _ in periods]
    sums = {start: Counter() for start in starts}
    for row in rows:
        start = _start_of(row.day, periods, starts)
        if row.id in aside or row.currency != CURRENCY or start is None:
            continue
        if row.is_cash:
            sums[start][TAKEN] -= row.amount
        else:
            sums[start][CAME if row.amount > 0 else LEFT] += row.paid
    for record in records:
        if record.currency != CURRENCY or record.period_start not in sums:
            continue
        if record.direction == "income":
            sums[record.period_start][INCOME] += record.amount
        elif record.direction == "spend":
            sums[record.period_start][SPENT] += record.amount
            sums[record.period_start][PAID if record.id in paid else NOT_PAID] += record.amount
    return sums


def _start_of(day: date, periods: list[tuple[date, date]], starts: list[date]) -> date | None:
    index = bisect_right(starts, day) - 1
    return starts[index] if index >= 0 and day <= periods[index][1] else None


def _cells(found: Counter) -> tuple[int, ...]:
    values = (found[CAME], found[INCOME], found[CAME] - found[INCOME], found[LEFT], found[TAKEN], found[SPENT], found[PAID], found[NOT_PAID])
    return tuple(_whole(value) for value in values)


def _whole(value: int) -> int:
    """Whole hryvnias, half a one away from zero."""
    return (abs(value) + 50) // 100 * (1 if value >= 0 else -1)
