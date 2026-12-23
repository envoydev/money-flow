from collections import Counter, defaultdict
from dataclasses import dataclass, field

from tools.bank import tables
from tools.bank.match import CASH_CODES, BankRow, Match, SheetRow
from tools.sheets import daily_labels

SHOP, CODE = "shop", "code"
# Merchant category codes of money sent, topped up or taken out: they do not say what was bought.
TRANSFER_CODES = frozenset({4829, 6012, 6051, 6536, 6538})
# UKRSIBBANK statements have no merchant category code.
NO_CODE = 0

MIN_CONTEXT_CODES = 8
MAX_CONTEXT_PERCENT = 30
MIN_SHOP_MATCHES = 2
MIN_CODE_MATCHES = 5
MIN_RIGHT_PERCENT = 90


@dataclass(frozen=True)
class Tally:
    """How many sure matches of one shop or code carry a label that says what was bought, and which ones."""

    total: int = 0
    labels: Counter = field(default_factory=Counter)

    def without(self, labels: frozenset[str]) -> "Tally":
        return Tally(self.total - 1, self.labels - Counter(labels)) if labels else self

    def proven(self, kind: str) -> tuple[str, ...]:
        least, percent = (MIN_SHOP_MATCHES, 100) if kind == SHOP else (MIN_CODE_MATCHES, MIN_RIGHT_PERCENT)
        if self.total < least:
            return ()
        return tuple(sorted(label for label, count in self.labels.items() if count * 100 >= percent * self.total))


@dataclass(frozen=True)
class Precision:
    right: int = 0
    wrong: int = 0

    @property
    def is_weak(self) -> bool:
        return self.right * 100 < MIN_RIGHT_PERCENT * (self.right + self.wrong)


@dataclass(frozen=True)
class Rules:
    shops: dict[str, Tally]
    codes: dict[int, Tally]
    context: frozenset[str]
    precision: dict[str, Precision]
    rejected: frozenset[tuple[str, str]] = frozenset()

    def proven(self, row: BankRow, own: frozenset[str] = frozenset()) -> tuple[tuple[str, str], ...]:
        """The labels proven for a bank row, each with its rule; `own` are the labels of its record, left out of the proof."""
        if row.mcc in TRANSFER_CODES | CASH_CODES:
            return ()
        for kind, tally in ((SHOP, self.shops.get(shop_of(row))), (CODE, self.codes.get(row.mcc))):
            if tally is None or (kind == CODE and row.mcc == NO_CODE) or self.precision[kind].is_weak:
                continue
            rule = rule_name(kind, row)
            labels = [label for label in tally.without(own).proven(kind) if (rule, label) not in self.rejected]
            if labels:
                return tuple((label, rule) for label in labels)
        return ()


@dataclass(frozen=True)
class Conflict:
    record_id: str
    bank_id: str
    labels: tuple[str, ...]


@dataclass(frozen=True)
class LabelResult:
    additions: dict[str, tuple[tuple[str, str], ...]]
    kept: int
    conflicts: tuple[Conflict, ...]
    agreed: int


def shop_of(row: BankRow) -> str:
    return daily_labels.normalize(tables.clean(row.description)) or ""


def rule_name(kind: str, row: BankRow) -> str:
    return f"{kind}: {shop_of(row) if kind == SHOP else row.mcc}"


def own_labels(record: SheetRow) -> frozenset[str]:
    """The labels the user sees on the record, without those an earlier run added and the name of its list."""
    added = {label.casefold() for label, _ in record.bank_labels}
    list_name = daily_labels.category_label({"category": record.category, "tags": record.tags}) if record.category else None
    return frozenset(
        tag
        for tag in record.tags
        if tag.casefold() not in added and tag.casefold() not in daily_labels.HIDDEN_LABELS and tag != list_name
    )


def learn(
    matches: list[Match], rows: list[BankRow], records: list[SheetRow], rejected: frozenset[tuple[str, str]] = frozenset()
) -> Rules:
    pairs = [(row, own_labels(record)) for row, record in _sure_purchases(matches, rows, records)]
    context = _context_labels(pairs)
    named = [(row, labels - context) for row, labels in pairs if labels - context]
    shops = _tally((shop_of(row), labels) for row, labels in named)
    codes = _tally((row.mcc, labels) for row, labels in named if row.mcc != NO_CODE)
    precision = {
        SHOP: _precision(SHOP, ((shops[shop_of(row)], labels) for row, labels in named)),
        CODE: _precision(CODE, ((codes[row.mcc], labels) for row, labels in named if row.mcc != NO_CODE)),
    }
    return Rules(shops, codes, context, precision, rejected)


def _sure_purchases(matches, rows, records) -> list[tuple[BankRow, SheetRow]]:
    row_of, record_of = {row.id: row for row in rows}, {record.id: record for record in records}
    pairs = [
        (row_of[found.bank_ids[0]], record_of[found.record_ids[0]])
        for found in matches
        if found.sure and len(found.bank_ids) == len(found.record_ids) == 1
    ]
    return [(row, record) for row, record in pairs if _is_purchase(row, record)]


def _is_purchase(row: BankRow, record: SheetRow) -> bool:
    return record.direction == "spend" and row.amount < 0 and row.mcc not in TRANSFER_CODES | CASH_CODES


def _context_labels(pairs: list[tuple[BankRow, frozenset[str]]]) -> frozenset[str]:
    codes_of = defaultdict(Counter)
    for row, labels in pairs:
        for label in labels:
            codes_of[label][row.mcc] += 1
    return frozenset(
        label
        for label, codes in codes_of.items()
        if len(codes) >= MIN_CONTEXT_CODES and max(codes.values()) * 100 <= MAX_CONTEXT_PERCENT * codes.total()
    )


def _tally(keyed) -> dict:
    totals, labels_of = Counter(), defaultdict(Counter)
    for key, labels in keyed:
        totals[key] += 1
        labels_of[key].update(labels)
    return {key: Tally(total, labels_of[key]) for key, total in totals.items()}


def _precision(kind: str, tallied) -> Precision:
    right = wrong = 0
    for tally, labels in tallied:
        predicted = tally.without(labels).proven(kind)
        if predicted:
            is_right = labels.issuperset(predicted)
            right += is_right
            wrong += not is_right
    return Precision(right, wrong)


def label_changes(matches: list[Match], rows: list[BankRow], records: list[SheetRow], rules: Rules) -> LabelResult:
    kept = {
        record.id: tuple((label, rule) for label, rule in record.bank_labels if (rule, label) not in rules.rejected)
        for record in records
    }
    additions = defaultdict(tuple, {record_id: labels for record_id, labels in kept.items() if labels})
    kept_count = sum(len(labels) for labels in additions.values())
    conflicts, agreed = [], 0
    for row, record in _sure_purchases(matches, rows, records):
        own = own_labels(record) - rules.context
        proven = rules.proven(row, own)
        labels = tuple(label for label, _ in proven)
        if own and own.issuperset(labels):
            agreed += bool(labels)
        elif own:
            conflicts.append(Conflict(record.id, row.id, labels))
        else:
            additions[record.id] = _joined(record, additions[record.id], proven)
    for row, record in _several_payments(matches, rows, records):
        additions[record.id] = _joined(record, additions[record.id], rules.proven(row))
    return LabelResult(
        {record_id: labels for record_id, labels in additions.items() if labels}, kept_count, tuple(conflicts), agreed
    )


def _several_payments(matches, rows, records) -> list[tuple[BankRow, SheetRow]]:
    row_of, record_of = {row.id: row for row in rows}, {record.id: record for record in records}
    pairs = [
        (row_of[bank_id], record_of[found.record_ids[0]])
        for found in matches
        if found.sure and len(found.bank_ids) > 1
        for bank_id in found.bank_ids
    ]
    return [(row, record) for row, record in pairs if _is_purchase(row, record)]


def _joined(record: SheetRow, added: tuple[tuple[str, str], ...], proven) -> tuple[tuple[str, str], ...]:
    earlier = {label.casefold() for label, _ in record.bank_labels}
    seen = {label.casefold() for label, _ in added} | {tag.casefold() for tag in record.tags if tag.casefold() not in earlier}
    return added + tuple((label, rule) for label, rule in proven if label.casefold() not in seen)


def purchase_labels(row: BankRow, rules: Rules) -> tuple[str, ...]:
    return tuple(label for label, _ in rules.proven(row))
