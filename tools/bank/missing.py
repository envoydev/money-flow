"""The bank rows that no sheet record holds, and which of them can be added without counting money twice."""

import itertools
from bisect import bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, timedelta

from tools.bank.labels import TRANSFER_CODES, Rules, own_labels, purchase_labels
from tools.bank.match import MAX_PARTS_A_DAY, MAX_RECORDS, ROUNDING, BankRow, Result, SheetRow, paid_in
from tools.sheets import daily_labels

PURCHASE, TRANSFER, CASH, MONEY_IN, OWN_NAME, ON_HOLD = "purchase", "transfer", "cash", "money in", "own name", "on hold"
FEE, CASH_IN = "bank fee", "cash put in"
KINDS = (PURCHASE, TRANSFER, CASH, MONEY_IN, CASH_IN, OWN_NAME, ON_HOLD, FEE)
YES = "yes"
WINDOW = timedelta(days=3)
NEAR_PERCENT = 10
MOST_PERCENT = 90
# The bank leaves the mark on many payments for years, so an old one says nothing.
HOLD_ENDS = timedelta(days=30)


@dataclass(frozen=True)
class MissingRow:
    row: BankRow
    kind: str
    labels: tuple[str, ...]
    is_general: bool
    add: str
    why: str
    holder: SheetRow | None


def missing_rows(rows: list[BankRow], records: list[SheetRow], result: Result, rules: Rules) -> list[MissingRow]:
    named = set(result.owner_named)
    left = named | set(result.left_rows)
    newest = max((row.day for row in rows), default=date.min)
    kinds = {row.id: _kind(row, row.id in named, newest) for row in rows if row.id in left}
    sheets = _Sheets(rows, records, result, rules)
    found = []
    for row in rows:
        if row.id not in left:
            continue
        kind = kinds[row.id]
        proven = purchase_labels(row, rules) if row.amount < 0 else ()
        labels = proven or (daily_labels.category_label({"category": "daily" if row.amount < 0 else "income", "tags": []}),)
        why, holder = sheets.reason_to_wait(row, proven) if kind == PURCHASE else ("", None)
        add = YES if kind == PURCHASE and not why else ""
        found.append(MissingRow(row, kind, labels, not proven, add, why, holder))
    return sorted(found, key=lambda item: (KINDS.index(item.kind), -item.row.time, item.row.id))


def _kind(row: BankRow, is_owner_named: bool, newest: date) -> str:
    if row.hold and newest - row.day <= HOLD_ENDS:
        return ON_HOLD
    if is_owner_named:
        return OWN_NAME
    if row.amount > 0:
        return CASH_IN if row.is_cash else MONEY_IN
    if row.is_fee:
        return FEE
    if row.is_cash:
        return CASH
    return TRANSFER if row.mcc in TRANSFER_CODES else PURCHASE


@dataclass(frozen=True)
class _OpenRecord:
    record: SheetRow
    labels: frozenset[str]


class _Sheets:
    """What the sheets hold around a day, as far as no sure match explains it."""

    def __init__(self, rows: list[BankRow], records: list[SheetRow], result: Result, rules: Rules) -> None:
        self.last_day = max((record.day for record in records if record.day), default=date.min)
        self.periods = sorted({(r.period_start, r.period_end) for r in records if r.period_start and r.period_end})
        self.starts = [start for start, _ in self.periods]
        explained = {record_id for found in result.matches if found.sure for record_id in found.record_ids}
        self.by_day, self.undated = defaultdict(list), []
        for record in records:
            if record.id not in explained and record.direction in ("spend", "planned") and record.amount > 0:
                item = _OpenRecord(record, own_labels(record) - rules.context)
                (self.undated if record.day is None else self.by_day[record.day]).append(item)
        self.matched_share = self._matched_share(rows, result)

    def _matched_share(self, rows: list[BankRow], result: Result) -> dict[tuple[date, date], tuple[int, int]]:
        matched = {bank_id for found in result.matches for bank_id in found.bank_ids}
        aside = {*result.own_moves, *result.refunds, *result.owner_named}
        newest = max((row.day for row in rows), default=date.min)
        all_of, matched_of = Counter(), Counter()
        for row in rows:
            if row.id not in aside and row.amount < 0 and _kind(row, False, newest) == PURCHASE:
                period = self._period(row.day)
                all_of[period] += 1
                matched_of[period] += row.id in matched
        return {period: (matched_of[period], count) for period, count in all_of.items()}

    def _period(self, day: date) -> tuple[date, date] | None:
        for start, end in reversed(self.periods[: bisect_right(self.starts, day)]):
            if day <= end:
                return start, end
        return None

    def reason_to_wait(self, row: BankRow, labels: tuple[str, ...]) -> tuple[str, SheetRow | None]:
        """Why the purchase may already be in the sheets, with the record that may hold it; no reason when it can be added."""
        if row.day > self.last_day:
            return "after the last day of the sheets", None
        period = self._period(row.day)
        if period is None:
            return "in no period of the sheets", None
        matched, count = self.matched_share[period]
        if matched * 2 < count:
            return "most purchases of this period are not in the sheets", None
        return self._holder(row, frozenset(labels))

    def _holder(self, row: BankRow, labels: frozenset[str]) -> tuple[str, SheetRow | None]:
        days = [row.day + timedelta(days=step) for step in range(-WINDOW.days, WINDOW.days + 1)]
        around = [item for day in days for item in self.by_day.get(day, ())]
        around += [i for i in self.undated if i.record.period_start and i.record.period_start <= row.day <= i.record.period_end]
        foreign = next((item.record for item in around if paid_in(row, item.record.currency) is None), None)
        if foreign and row.currency != "UAH":
            return "an open record in another currency is near", foreign
        sized = [(item, paid) for item in around if (paid := paid_in(row, item.record.currency)) is not None]
        near = [item.record for item, paid in sized if abs(item.record.amount - paid) * 100 <= NEAR_PERCENT * paid]
        if near:
            return "an open record of a near amount can hold it", min(near, key=lambda r: abs(r.amount - row.paid))
        same = [(item.record, paid) for item, paid in sized if not item.labels or item.labels & labels]
        larger = [r for r, paid in (same if labels else ((i.record, p) for i, p in sized)) if r.amount > paid]
        if larger:
            return "a larger open record can hold it", min(larger, key=lambda r: r.amount)
        if sum(r.amount for r, _ in same) * 100 >= MOST_PERCENT * row.paid:
            return "smaller open records together can hold it", None
        if any(self._adds_up(row, self.by_day.get(day, ())) for day in days):
            return "open records of one day add up to it", None
        return "", None

    def _adds_up(self, row: BankRow, items) -> bool:
        paid = row.paid
        amounts = [i.record.amount for i in items if i.record.currency == row.currency and i.record.amount < paid + ROUNDING]
        if len(amounts) > MAX_PARTS_A_DAY:
            return True
        return any(
            abs(sum(chosen) - paid) <= ROUNDING
            for size in range(2, MAX_RECORDS + 1)
            for chosen in itertools.combinations(amounts, size)
        )
