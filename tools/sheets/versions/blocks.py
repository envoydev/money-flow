from decimal import Decimal

from tools.sheets.extract import FileContext, Sheet, cell_range
from tools.sheets.list_flows import list_name

A, B, D, E = 1, 2, 4, 5
LOWER_HEADINGS = ("personal_heading", "subscriptions_heading", "apartment_heading", "pots_list_heading", "on_hand_heading", "debts_heading")
SPEND_BLOCKS = {"personal_heading": "personal", "subscriptions_heading": "subscriptions", "apartment_heading": "apartment"}
BALANCE_LABELS = ("on_hand_row", "balance_row", "usd_row", "eur_row")
# A headless list is a cash ledger when this many balances fit, and at most one in so many does not.
MIN_MATCHING_BALANCES = 3
MATCHES_PER_MISMATCH = 3
BALANCE_BLOCKS = {"pots_list_heading": "pot", "on_hand_heading": "on_hand", "debts_heading": "debt"}


def total_row(context: FileContext, sheet: Sheet, col: int, start: int) -> int | None:
    return next((row for row in range(start, sheet.max_row + 1) if context.labels.is_("total", sheet.text(col, row))), None)


def has_amount(sheet: Sheet, col: int, row: int) -> bool:
    found = sheet.cell(col, row)
    return found is not None and found["type"] != "f" and not (found["type"] == "s" and not any(ch.isdigit() for ch in found["value"]))


def income_block(context: FileContext, sheet: Sheet) -> int:
    end = total_row(context, sheet, A, 3) or 3
    context.mark(sheet, B, end, "total")
    for row in range(3, end):
        label = sheet.text(A, row)
        if context.labels.is_("carry_over", label):
            context.add_record(sheet, row, A, B, B, "carry_over", "carry_over", [], A)
            continue
        record = context.add_record(sheet, row, A, B, B, "income", "income", [], A)
        if record is not None and context.labels.is_("unaccounted_row", label):
            context.unknown(sheet, record["source"]["range"], "an unaccounted-money row in the income block", "income or a correction", record)
    return end


def funds_a_list(context: FileContext, label, pots: set[str]) -> bool:
    # per the user's answer: a savings-like bill is a transfer into savings
    kinds = ("funding", "savings_like")
    return isinstance(label, str) and list_name(label) in pots | {list_name(text) for kind in kinds for text in context.labels.sets.get(kind, ())}


def mandatory_row(context: FileContext, sheet: Sheet, row: int, transfer: bool) -> None:
    context.add_record(sheet, row, D, E, E, "transfer" if transfer else "spend", "mandatory", ["mandatory"], D)


class PotLedger:
    # per the user's answer: an old pot balance is the previous balance plus the signed items between them
    def __init__(self):
        self.entries: list[tuple[int, str, Decimal]] = []

    def add(self, row: int, kind: str, raw: str) -> None:
        self.entries.append((row, kind, Decimal(raw)))

    def check(self, context: FileContext, sheet: Sheet, label_col: int, amount_col: int) -> None:
        previous, movement = None, Decimal(0)
        for row, kind, value in sorted(self.entries):
            if kind == "item":
                movement += value
                continue
            if previous is not None and value != previous + movement:
                context.unknown(sheet, cell_range(label_col, amount_col, row),
                                "a pot balance that does not equal the previous balance plus the items", "a missing or mistyped item")
            previous, movement = value, Decimal(0)


def pot_item(context: FileContext, sheet: Sheet, row: int, label_col: int, amount_col: int, category: str, ledger,
             currency: str = "UAH"):
    found = sheet.cell(amount_col, row)
    negative = found is not None and found["type"] == "n" and found["raw"].startswith("-")
    direction = "spend" if ledger is None or negative else "transfer"
    record = context.add_record(sheet, row, label_col, amount_col, amount_col, direction, category, ["pot"], label_col,
                                currency=currency, signed=ledger is not None)
    if record is not None and ledger is not None:
        ledger.add(row, "item", record["amount"])
        _store_spend_as_positive(record)
    return record


def _store_spend_as_positive(record: dict) -> None:
    # a signed list writes a purchase with a minus; a minus on a spend means money back
    if record["direction"] == "spend":
        record["amount"] = record["amount"].removeprefix("-")


def pot_balance(context: FileContext, sheet: Sheet, row: int, label_col: int, amount_col: int, ledger,
                currency: str = "UAH") -> None:
    before = len(context.extraction.balances)
    context.add_balance(sheet, row, label_col, amount_col, amount_col, "pot", label_col, currency=currency)
    if ledger is not None and len(context.extraction.balances) > before:
        ledger.add(row, "balance", context.extraction.balances[-1]["amount"])


def lower_area(context: FileContext, sheet: Sheet, start: int, columns: tuple[tuple[int, int], ...]) -> None:
    labels = context.labels
    for label_col, amount_col in columns:
        block, pot_name, ledger = None, None, PotLedger()
        for row in range(start, sheet.max_row + 1):
            label = sheet.text(label_col, row)
            if not has_amount(sheet, amount_col, row):
                heading = labels.kind_of(label, LOWER_HEADINGS)
                if heading:
                    block, pot_name = heading, None
                elif isinstance(label, str) and label.strip() and block in (None, "inline_pot") and not labels.is_("total", label):
                    ledger.check(context, sheet, label_col, amount_col)
                    pot_name, ledger = label.strip(), PotLedger()
                continue
            if context.is_classified(sheet, amount_col, row):
                continue
            if labels.is_("total", label):
                context.mark(sheet, amount_col, row, "total")
                block = None if block in SPEND_BLOCKS else block
            elif labels.starts("debt_row_prefix", label):
                context.add_balance(sheet, row, label_col, amount_col, amount_col, "debt", label_col)
            elif labels.is_("usd_row", label):
                context.add_balance(sheet, row, label_col, amount_col, amount_col, "on_hand", label_col, "USD")
            elif labels.is_("eur_row", label):
                context.add_balance(sheet, row, label_col, amount_col, amount_col, "on_hand", label_col, "EUR")
            elif labels.is_("on_hand_row", label):
                context.add_balance(sheet, row, label_col, amount_col, amount_col, "on_hand", label_col)
            elif labels.is_("balance_row", label):
                if block is None:
                    block = "inline_pot"
                pot_balance(context, sheet, row, label_col, amount_col, ledger if block == "inline_pot" else None)
            elif block == "inline_pot" and isinstance(label, str) and label.strip():
                pot_item(context, sheet, row, label_col, amount_col, f"pot:{pot_name}" if pot_name else "pot", ledger)
            elif block in SPEND_BLOCKS:
                name = SPEND_BLOCKS[block]
                context.add_record(sheet, row, label_col, amount_col, amount_col, "spend", name, [name], label_col)
            elif block in BALANCE_BLOCKS:
                context.add_balance(sheet, row, label_col, amount_col, amount_col, BALANCE_BLOCKS[block], label_col)
        ledger.check(context, sheet, label_col, amount_col)


def labelled_columns(context: FileContext, sheet: Sheet, first_col: int) -> tuple[tuple[int, int], ...]:
    found = {col for col in range(first_col, sheet.max_col) for row in range(1, sheet.max_row + 1)
             if context.labels.kind_of(sheet.text(col, row), BALANCE_LABELS)}
    return tuple((col, col + 1) for col in sorted(found))


def header_blocks(sheet: Sheet, row: int = 1) -> list[tuple[int, int, str]]:
    starts = [(col, text) for col, text in sheet.row_texts(row) if text.strip()]
    blocks = []
    for index, (col, text) in enumerate(starts):
        end = starts[index + 1][0] - 1 if index + 1 < len(starts) else sheet.max_col
        blocks.append((col, end, text))
    return blocks


def pot_names(context: FileContext, kinds: tuple[str, ...]) -> set[str]:
    return {list_name(text) for kind in kinds for sheet in context.sheet_named(kind) for _, _, text in header_blocks(sheet)}


def cash_ledger(context: FileContext, sheet: Sheet, start: int, columns: tuple[tuple[int, int], ...]) -> None:
    # per the user's answer: a headless list whose unlabelled rows are running balances of the labelled movements
    for label_col, amount_col in columns:
        rows = [row for row in range(start, sheet.max_row + 1)
                if not context.is_classified(sheet, amount_col, row) and (sheet.cell(amount_col, row) or {}).get("type") == "n"]
        labelled = {row for row in rows if isinstance(sheet.text(label_col, row), str) and sheet.text(label_col, row).strip()}
        balances = [row for row in rows if row not in labelled]
        value = {row: Decimal(sheet.cell(amount_col, row)["raw"]) for row in rows}
        mismatched, matches = set(), 0
        for previous, current in zip(balances, balances[1:]):
            movement = sum((value[row] for row in labelled if previous < row < current), Decimal(0))
            if value[current] == value[previous] + movement:
                matches += 1
            else:
                mismatched.add(current)
        if matches < MIN_MATCHING_BALANCES or len(mismatched) > matches // MATCHES_PER_MISMATCH:
            continue
        for row in rows:
            if row in labelled:
                direction = "spend" if value[row] < 0 else "income"
                record = context.add_record(sheet, row, label_col, amount_col, amount_col, direction, "cash_ledger", ["cash_ledger"], label_col, signed=True)
                _store_spend_as_positive(record)
            else:
                context.add_balance(sheet, row, label_col, amount_col, amount_col, "ledger", label_col)
                if row in mismatched:
                    context.unknown(sheet, cell_range(label_col, amount_col, row),
                                    "a ledger balance that does not equal the previous balance plus the movements", "a missing or mistyped movement")

