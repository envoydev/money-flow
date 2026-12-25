import itertools
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

KYIV = ZoneInfo("Europe/Kyiv")
# ISO 4217 numbers of the currencies the app knows.
CURRENCIES = {980: "UAH", 840: "USD", 978: "EUR"}

SAME_DAY = "same day"
SAME_DAY_ROUNDED = "same day, rounded"
SEVERAL_PAYMENTS = "one record, several payments"
SEVERAL_RECORDS = "one payment, several records"
DAYS_BEFORE = "written 1-2 days before"
DAYS_BEFORE_ROUNDED = "written 1-2 days before, rounded"
NO_DAY = "record with no day"
PASSES = (
    SAME_DAY,
    SAME_DAY_ROUNDED,
    SEVERAL_PAYMENTS,
    SEVERAL_RECORDS,
    DAYS_BEFORE,
    DAYS_BEFORE_ROUNDED,
    NO_DAY,
)

ROUNDING = 100
MAX_PAYMENTS = 4
MAX_RECORDS = 5
MAX_PARTS_A_DAY = 22
OWN_MOVE_SECONDS = 120
REFUND_DAYS = 60
# The bank writes this before the shop when it gives the money back.
CANCELLED = "Скасування. "
# Merchant category codes of money taken out: a round sum in a period meets a record by chance.
CASH_CODES = frozenset({6010, 6011})
# monobank gives cash put in through a terminal the code of a transfer, so its name has to tell.
TERMINAL = re.compile(r"термінал|\bibox\b", re.IGNORECASE)
PAID_DIRECTIONS = ("spend", "transfer", "planned")


@dataclass(frozen=True)
class BankRow:
    id: str
    account: str
    time: int
    day: date
    description: str
    text: str
    mcc: int
    currency: str
    amount: int
    balance: int
    hold: bool
    values: frozenset[tuple[str, int]]
    # What a UKRSIBBANK statement says that the bank did; such a row has a day and no time.
    kind: str = ""
    is_fee: bool = False

    @property
    def paid(self) -> int:
        return abs(self.amount)

    @property
    def is_cash(self) -> bool:
        return self.mcc in CASH_CODES or (self.amount > 0 and TERMINAL.search(self.description) is not None)


@dataclass(frozen=True)
class BankBalance:
    """The user's own money on an account at the end of a day; below 0 for a debt."""

    account: str
    currency: str
    amount: int
    day: date


@dataclass(frozen=True)
class SheetRow:
    id: str
    file: str
    sheet: str
    day: date | None
    period_start: date | None
    period_end: date | None
    currency: str
    amount: int
    direction: str
    category: str | None
    label: str | None
    tags: tuple[str, ...]
    bank_labels: tuple[tuple[str, str], ...] = ()


@dataclass(frozen=True)
class Match:
    bank_ids: tuple[str, ...]
    record_ids: tuple[str, ...]
    how: str
    sure: bool


@dataclass(frozen=True)
class Result:
    matches: tuple[Match, ...]
    own_moves: tuple[str, ...]
    owner_named: tuple[str, ...]
    refunds: tuple[str, ...]
    left_rows: tuple[str, ...]
    left_records: tuple[str, ...]
    days_skipped: int


def bank_row(raw: dict, account: str, currency: str) -> BankRow:
    paid = abs(raw["amount"])
    foreign = CURRENCIES.get(raw["currencyCode"], str(raw["currencyCode"]))
    values = {(currency, paid), (currency, paid - raw.get("commissionRate", 0)), (foreign, abs(raw["operationAmount"]))}
    text = " ".join(raw[field] for field in ("description", "comment", "counterName") if raw.get(field))
    return BankRow(
        id=raw["id"],
        account=account,
        time=raw["time"],
        day=datetime.fromtimestamp(raw["time"], KYIV).date(),
        description=raw.get("description") or "",
        text=text,
        mcc=raw["mcc"],
        currency=currency,
        amount=raw["amount"],
        balance=raw["balance"],
        hold=raw["hold"],
        values=frozenset(value for value in values if value[1] > 0),
    )


def sheet_row(record: dict) -> SheetRow:
    return SheetRow(
        id=record["id"],
        file=record["source"]["file"],
        sheet=record["source"]["sheet"],
        day=_day(record["date"]),
        period_start=_day(record["period_start"]),
        period_end=_day(record["period_end"]),
        currency=record["currency"],
        amount=int(Decimal(record["amount"]) * 100),
        direction=record["direction"],
        category=record["category"],
        label=record["label"],
        tags=tuple(record["tags"]),
        bank_labels=tuple((mark["label"], mark["rule"]) for mark in record.get("bank_labels", ())),
    )


def _day(text: str | None) -> date | None:
    return None if text is None else date.fromisoformat(text)


def match(rows: list[BankRow], records: list[SheetRow], owner: str, moved: frozenset[str] = frozenset()) -> Result:
    """Pairs the rows with the records; `moved` are rows already known as moves between the user's accounts."""
    own_moves = moved | _own_moves([row for row in rows if row.id not in moved and not row.kind])
    refunds = _refunds([row for row in rows if row.id not in own_moves])
    compared = [row for row in rows if row.id not in own_moves | refunds]
    paid = _Side([row for row in compared if row.amount < 0], [record for record in records if _is_paid(record)])
    received = _Side([row for row in compared if row.amount > 0], [record for record in records if _is_received(record)])
    for side in (paid, received):
        side.run()
    left = [row for side in (paid, received) for row in side.rows.values()]
    names = set(owner.casefold().split())
    owner_named = {row.id for row in left if names and names <= set(row.text.casefold().split())}
    return Result(
        matches=tuple(paid.matches + received.matches),
        own_moves=tuple(sorted(own_moves)),
        owner_named=tuple(sorted(owner_named)),
        refunds=tuple(sorted(refunds)),
        left_rows=tuple(sorted(row.id for row in left if row.id not in owner_named)),
        left_records=tuple(sorted([*paid.records, *received.records])),
        days_skipped=len(paid.days_skipped | received.days_skipped),
    )


def _is_paid(record: SheetRow) -> bool:
    return record.direction in PAID_DIRECTIONS and record.amount > 0


def _is_received(record: SheetRow) -> bool:
    return (record.direction == "income" and record.amount > 0) or (record.direction == "spend" and record.amount < 0)


def _own_moves(rows: list[BankRow]) -> set[str]:
    found: set[str] = set()
    ordered = sorted(rows, key=lambda row: (row.time, row.id))
    for index, row in enumerate(ordered):
        if row.id in found:
            continue
        for other in itertools.takewhile(lambda o: o.time - row.time <= OWN_MOVE_SECONDS, ordered[index + 1 :]):
            opposite = row.amount * other.amount < 0 and row.account != other.account
            if opposite and other.id not in found and row.values & other.values:
                found |= {row.id, other.id}
                break
    return found


def _refunds(rows: list[BankRow]) -> set[str]:
    found: set[str] = set()
    payments = defaultdict(list)
    for row in sorted(rows, key=lambda row: (row.time, row.id)):
        earlier = payments[row.account, row.description.removeprefix(CANCELLED)]
        if row.amount < 0:
            earlier.append(row)
            continue
        oldest = row.day - timedelta(days=REFUND_DAYS)
        paid = next((p for p in reversed(earlier) if p.day >= oldest and p.values & row.values), None)
        if paid is not None:
            earlier.remove(paid)
            found |= {row.id, paid.id}
    return found


class _Side:
    """The rows and records of one direction of money, and what is still open of them."""

    def __init__(self, rows: list[BankRow], records: list[SheetRow]) -> None:
        self.rows = {row.id: row for row in rows}
        self.records = {record.id: record for record in records}
        self.matches: list[Match] = []
        self.days_skipped: set[date] = set()

    def run(self) -> None:
        self._single(SAME_DAY, days=(0,), tolerance=0)
        self._single(SAME_DAY_ROUNDED, days=(0,), tolerance=ROUNDING)
        self._sums(SEVERAL_PAYMENTS)
        self._sums(SEVERAL_RECORDS)
        self._single(DAYS_BEFORE, days=(1, 2), tolerance=0)
        self._single(DAYS_BEFORE_ROUNDED, days=(1, 2), tolerance=ROUNDING)
        self._no_day()

    def _single(self, how: str, days: tuple[int, ...], tolerance: int) -> None:
        by_day = defaultdict(list)
        for record in self.records.values():
            if record.day is not None:
                by_day[record.day].append(record)
        pairs = []
        for row in self.rows.values():
            for before in days:
                for record in by_day[row.day - timedelta(days=before)]:
                    difference = _difference(row, record)
                    # One hryvnia of rounding is most of a small fee, so a fee has to be exact.
                    if difference is not None and difference <= (0 if row.is_fee else tolerance):
                        pairs.append((before, difference, row.id, record.id))
        self._take_pairs(how, pairs, can_be_sure=days == (0,))

    def _no_day(self) -> None:
        undated = [r for r in self.records.values() if r.day is None and r.period_start and r.period_end]
        pairs = [
            (0, 0, row.id, record.id)
            for record in undated
            for row in self.rows.values()
            if not row.is_cash and record.period_start <= row.day <= record.period_end and _difference(row, record) == 0
        ]
        self._take_pairs(NO_DAY, pairs, can_be_sure=False)

    def _take_pairs(self, how: str, pairs: list[tuple[int, int, str, str]], can_be_sure: bool) -> None:
        of_row, of_record = defaultdict(int), defaultdict(int)
        for _, _, row_id, record_id in pairs:
            of_row[row_id] += 1
            of_record[record_id] += 1
        for _, _, row_id, record_id in sorted(pairs):
            if row_id in self.rows and record_id in self.records:
                alone = of_row[row_id] == 1 and of_record[record_id] == 1
                self._take((row_id,), (record_id,), how, can_be_sure and alone)

    def _take(self, row_ids: tuple[str, ...], record_ids: tuple[str, ...], how: str, sure: bool) -> None:
        for row_id in row_ids:
            del self.rows[row_id]
        for record_id in record_ids:
            del self.records[record_id]
        self.matches.append(Match(row_ids, record_ids, how, sure))

    def _sums(self, how: str) -> None:
        rows_of, records_of = defaultdict(list), defaultdict(list)
        for row in self.rows.values():
            rows_of[row.day].append(row)
        for record in self.records.values():
            if record.day is not None:
                records_of[record.day].append(record)
        for day in sorted(rows_of.keys() & records_of.keys()):
            wholes, parts = rows_of[day], records_of[day]
            if how == SEVERAL_PAYMENTS:
                wholes, parts = parts, wholes
            if len(parts) > MAX_PARTS_A_DAY:
                self.days_skipped.add(day)
            elif len(parts) > 1:
                self._take_sums(how, _fits(wholes, parts, MAX_PAYMENTS if how == SEVERAL_PAYMENTS else MAX_RECORDS))

    def _take_sums(self, how: str, fits: list[tuple[int, int, str, tuple[str, ...], bool]]) -> None:
        ways = defaultdict(int)
        wholes_of = defaultdict(set)
        for _, _, whole, parts, _ in fits:
            ways[whole] += 1
            for part in parts:
                wholes_of[part].add(whole)
        for difference, _, whole, parts, round_total in sorted(fits):
            row_ids, record_ids = (parts, (whole,)) if how == SEVERAL_PAYMENTS else ((whole,), parts)
            if self.rows.keys() >= set(row_ids) and self.records.keys() >= set(record_ids):
                alone = ways[whole] == 1 and all(len(wholes_of[part]) == 1 for part in parts)
                self._take(row_ids, record_ids, how, alone and difference == 0 and not round_total)


def _difference(row: BankRow, record: SheetRow) -> int | None:
    return min((abs(paid - abs(record.amount)) for currency, paid in row.values if currency == record.currency), default=None)


def _fits(wholes, parts, most: int) -> list[tuple[int, int, str, tuple[str, ...], bool]]:
    fits = []
    for whole in wholes:
        total = paid_in(whole, whole.currency)
        usable = [(part.id, paid) for part in parts if (paid := paid_in(part, whole.currency)) and paid < total + ROUNDING]
        for size in range(2, most + 1):
            for chosen in itertools.combinations(sorted(usable), size):
                difference = abs(sum(paid for _, paid in chosen) - total)
                if difference <= ROUNDING:
                    ids = tuple(part_id for part_id, _ in chosen)
                    fits.append((difference, size, whole.id, ids, total % 100 == 0))
    return fits


def paid_in(item: BankRow | SheetRow, currency: str) -> int | None:
    """The amount in minor units, or nothing when the item is in another currency."""
    if item.currency == currency:
        return abs(item.amount)
    if isinstance(item, BankRow):
        return next((paid for value_currency, paid in item.values if value_currency == currency), None)
    return None
