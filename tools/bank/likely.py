"""The account that probably paid a record which no sure payment proves: found among the payments that nothing holds."""

import re
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta

from tools.bank.labels import shop_of
from tools.bank.match import NO_DAY, ROUNDING, SAME_DAY, SAME_DAY_ROUNDED, SEVERAL_PAYMENTS, SEVERAL_RECORDS, BankRow, Result, SheetRow, paid_in

HELD = frozenset({SAME_DAY, SAME_DAY_ROUNDED, SEVERAL_PAYMENTS, NO_DAY})
DAYS_AFTER = 2
# Measured with the bank days moved: below these sums most of the fits are by chance.
MIN_FIT, MIN_TWO_RECORDS, MIN_ANY_SHOP = 100_00, 500_00, 1000_00
MIN_SHOP_PAIRS, MIN_WORD_PAIRS = 3, 2
MIN_WORD_PERCENT, MIN_TIMES_USUAL = 30, 5
NEAR_BEFORE, NEAR_AFTER = timedelta(days=2), timedelta(days=5)
WORD = re.compile(r"[^\W\d_]{3,}")


@dataclass(frozen=True)
class Likely:
    accounts: dict[str, str]
    # Records whose pair is most likely a chance: the shops of that sum sell something else.
    by_chance: frozenset[str]
    payments: tuple[BankRow, ...]
    records: dict[str, SheetRow]

    def can_pay(self, account: str, record_id: str) -> bool:
        """Whether an open payment of the account near the record is large enough to hold it."""
        record = self.records[record_id]
        first = record.day - NEAR_BEFORE if record.day else record.period_start
        last = record.day + NEAR_AFTER if record.day else record.period_end
        if first is None or last is None:
            return False
        return any(
            row.account == account and first <= row.day <= last and (paid_in(row, record.currency) or 0) + ROUNDING >= record.amount
            for row in self.payments
        )


def find(rows: list[BankRow], records: list[SheetRow], result: Result) -> Likely:
    row_of, record_of = {row.id: row for row in rows}, {record.id: record for record in records}
    held = {record_id for found in result.matches if found.how in HELD for record_id in found.record_ids}
    spends = {r.id: r for r in records if r.direction == "spend" and r.amount > 0 and r.id not in held}
    weak = [found for found in result.matches if found.how not in HELD and spends.keys() >= set(found.record_ids)]
    ids = {*result.left_rows, *(row_id for found in weak for row_id in found.bank_ids)}
    payments = {i: row_of[i] for i in sorted(ids) if row_of[i].amount < 0 and not row_of[i].is_cash and not row_of[i].is_fee}
    accounts = {}
    taken = set()
    for found in weak:
        row = payments.get(found.bank_ids[0])
        parts = [spends[record_id] for record_id in found.record_ids]
        if found.how == SEVERAL_RECORDS and row and _is_two_records(row, parts):
            taken.add(row.id)
            accounts |= {part.id: row.account for part in parts}
    shops = _Shops(result, row_of, record_of)
    near = _by_amount(spends.values())
    fits = sorted(fit for row in payments.values() for record in near(row) if (fit := _fit(row, record, shops)))
    for *_, row_id, record_id in fits:
        if row_id not in taken and record_id not in accounts:
            taken.add(row_id)
            accounts[record_id] = payments[row_id].account
    return Likely(accounts, _by_chance(result, payments, row_of, record_of, shops), tuple(payments.values()), record_of)


def _by_chance(result: Result, payments, row_of, record_of, shops: "_Shops") -> frozenset[str]:
    """The small records with no day whose sum only shops that sell something else were paid in the period."""
    pairs = [(row_of[found.bank_ids[0]], record_of[found.record_ids[0]]) for found in result.matches if found.how == NO_DAY]
    paid = defaultdict(list)
    for row in [*payments.values(), *(row for row, _ in pairs)]:
        for value in row.values:
            paid[value].append(row)
    chance = set()
    for _, record in pairs:
        rows = [row for row in paid[record.currency, record.amount] if record.period_start <= row.day <= record.period_end]
        is_known = any(shops.knows(row) for row in rows)
        if record.amount < MIN_ANY_SHOP and is_known and not any(shops.sells(row, record) for row in rows):
            chance.add(record.id)
    return frozenset(chance)


def _is_two_records(row: BankRow, parts: list[SheetRow]) -> bool:
    paid = [paid_in(part, row.currency) for part in parts]
    return len(paid) == 2 and None not in paid and sum(paid) == row.paid >= MIN_TWO_RECORDS


def _by_amount(records) -> Callable[[BankRow], list[SheetRow]]:
    """Finds the records whose amount is near one of a payment's, so that not every pair is tried."""
    steps = defaultdict(list)
    for record in records:
        steps[record.currency, record.amount // ROUNDING].append(record)

    def near(row: BankRow) -> list[SheetRow]:
        keys = {(currency, paid // ROUNDING + step) for currency, paid in row.values for step in (-1, 0, 1)}
        return [record for key in keys for record in steps.get(key, ())]

    return near


def _fit(row: BankRow, record: SheetRow, shops: "_Shops") -> tuple[bool, int, int, str, str] | None:
    """How well the payment fits the record, the best first in order; nothing when it does not."""
    paid = paid_in(row, record.currency)
    if record.amount < MIN_FIT or paid is None or abs(paid - record.amount) > ROUNDING:
        return None
    if record.day:
        days = (row.day - record.day).days
        is_near = 0 <= days <= DAYS_AFTER
    else:
        days = 0
        is_near = bool(record.period_start and record.period_end) and record.period_start <= row.day <= record.period_end
    if not is_near:
        return None
    is_known = shops.sells(row, record)
    if not is_known and not (record.day and record.amount >= MIN_ANY_SHOP):
        return None
    return not is_known, days, abs(paid - record.amount), row.id, record.id


class _Shops:
    """What the records of the sure payments say about each shop and each merchant code."""

    def __init__(self, result: Result, row_of: dict[str, BankRow], record_of: dict[str, SheetRow]) -> None:
        self.pairs, self.usual, self.said = Counter(), Counter(), defaultdict(Counter)
        self.total = 0
        for found in result.matches:
            row, record = row_of[found.bank_ids[0]], record_of[found.record_ids[0]]
            if not found.sure or found.how not in (SAME_DAY, SAME_DAY_ROUNDED) or row.amount > 0 or record.direction != "spend":
                continue
            words = _words(record)
            self.total += 1
            self.usual.update(words)
            for key in _keys(row):
                self.pairs[key] += 1
                self.said[key].update(words)

    def knows(self, row: BankRow) -> bool:
        return any(self.pairs[key] >= MIN_SHOP_PAIRS for key in _keys(row))

    def sells(self, row: BankRow, record: SheetRow) -> bool:
        return any(self._is_usual(key, word) for key in _keys(row) for word in _words(record))

    def _is_usual(self, key: str | int, word: tuple[str, str]) -> bool:
        pairs, said = self.pairs[key], self.said[key][word]
        return (
            pairs >= MIN_SHOP_PAIRS
            and said >= MIN_WORD_PAIRS
            and said * 100 >= MIN_WORD_PERCENT * pairs
            and said * self.total >= MIN_TIMES_USUAL * self.usual[word] * pairs
        )


def _keys(row: BankRow) -> tuple[str | int, ...]:
    return (shop_of(row), row.mcc) if row.mcc else (shop_of(row),)


def _words(record: SheetRow) -> set[tuple[str, str]]:
    words = {("word", word) for word in WORD.findall((record.label or "").casefold())}
    words |= {("label", tag.casefold()) for tag in record.tags}
    return words | ({("list", record.category)} if record.category else set())
