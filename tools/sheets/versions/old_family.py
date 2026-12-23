import re

from tools.sheets.extract import FileContext, Sheet, serial_to_date
from tools.sheets.list_flows import list_name
from tools.sheets.versions import blocks
from tools.sheets.versions.blocks import A, B, D, E

G, H, I, M, N, P = 7, 8, 9, 13, 14, 16
RATE_TERM = re.compile(r"\*INDIRECT\(ADDRESS\(ROW\(\)-1")
CURRENCIES = ("UAH", "USD", "EUR")


def extract_file(context: FileContext) -> None:
    month = context.sheets[0]
    context.read_period(month)
    pots = blocks.pot_names(context, ("pot_sheets_old",)) | _apartment_names(context, month)
    income_end = blocks.income_block(context, month)
    mandatory_end = _mandatory(context, month, pots)
    _daily(context, month)
    _right_block(context, month)
    _debts(context, month)
    blocks.lower_area(context, month, max(income_end, mandatory_end) + 1, ((A, B), (D, E)))
    blocks.cash_ledger(context, month, max(income_end, mandatory_end) + 1, ((A, B), (D, E)))
    blocks.lower_area(context, month, 2, blocks.labelled_columns(context, month, 12))
    for sheet in context.sheet_named("pot_sheets_old"):
        _pot_sheet(context, sheet)


def _apartment_names(context: FileContext, month: Sheet) -> set[str]:
    return {list_name(text.strip().rstrip(":")) for text in (month.text(A, row) for row in range(1, month.max_row + 1))
            if context.labels.is_("apartment_heading", text)}


def _mandatory(context: FileContext, month: Sheet, pots: set[str]) -> int:
    end = blocks.total_row(context, month, D, 3) or 3
    context.mark(month, E, end, "total")
    total = month.cell(E, end)
    rate_row = end - 1 if total and total["type"] == "f" and RATE_TERM.search(total["formula"].replace(" ", "")) else None
    for row in range(3, end):
        if row == rate_row:
            context.mark(month, E, row, "parameter")
            continue
        label = month.text(D, row)
        transfer = blocks.funds_a_list(context, label, pots)
        blocks.mandatory_row(context, month, row, transfer)
    return end


def _daily(context: FileContext, month: Sheet) -> None:
    if not context.labels.is_("daily_header", month.text(G, 1)):
        return
    end = blocks.total_row(context, month, G, 2) or month.max_row + 1
    context.mark(month, I, end, "total")
    for row in range(2, end):
        date_cell = month.cell(G, row)
        date = serial_to_date(date_cell.get("cached")) if date_cell and date_cell["type"] == "f" else None
        record = context.add_record(month, row, G, I, I, "spend", "daily", ["daily"], H, date=date)
        if record is not None and date is None:
            context.unknown(month, record["source"]["range"], "a daily row whose date cell has no cached date",
                            "the day of this spend; the record keeps only the period", record)


def _right_block(context: FileContext, month: Sheet) -> None:
    if not month.text(M, 1) and not month.text(M, 2):
        return
    block = None
    for row in range(2, month.max_row + 1):
        label = month.text(M, row)
        heading = context.labels.kind_of(label, ("personal_heading", "subscriptions_heading"))
        if heading and not blocks.has_amount(month, N, row):
            block = blocks.SPEND_BLOCKS[heading]
        elif context.labels.is_("total", label):
            context.mark(month, N, row, "total")
        elif block:
            context.add_record(month, row, M, N, N, "spend", block, [block], M)


def _debts(context: FileContext, month: Sheet) -> None:
    if not context.labels.is_("debts_heading", month.text(P, 1)):
        return
    header = {col: text.strip() for col, text in month.row_texts(2) if col > P and text.strip() in CURRENCIES}
    currency_cols = header or {P + 1: "UAH"}
    first_row = 3 if header else 2
    for row in range(first_row, month.max_row + 1):
        for col, currency in currency_cols.items():
            context.add_balance(month, row, P, col, col, "debt", P, currency)


def _pot_sheet(context: FileContext, sheet: Sheet) -> None:
    labels = context.labels
    for first, _, name in blocks.header_blocks(sheet):
        label_col, amount_col = first, first + 1
        category = f"pot:{name.strip()}"
        currency = name.strip() if labels.is_("savings_currency", name) else "UAH"
        budget_pot = any(labels.is_("budget_row", sheet.text(label_col, row)) for row in range(2, sheet.max_row + 1))
        ledger = None if budget_pot else blocks.PotLedger()
        for row in range(2, sheet.max_row + 1):
            if not blocks.has_amount(sheet, amount_col, row):
                continue
            label = sheet.text(label_col, row)
            if labels.is_("balance_row", label):
                blocks.pot_balance(context, sheet, row, label_col, amount_col, ledger, currency)
            elif labels.is_("budget_row", label):
                context.mark(sheet, amount_col, row, "copy")
            elif labels.is_("total", label):
                context.mark(sheet, amount_col, row, "total")
            elif labels.is_("carry_over", label):
                context.add_record(sheet, row, label_col, amount_col, amount_col, "carry_over", category, ["pot"], label_col,
                                   currency=currency)
            else:
                record = blocks.pot_item(context, sheet, row, label_col, amount_col, category, ledger, currency)
                if record is not None and labels.is_("exchange_row", label):
                    context.unknown(sheet, record["source"]["range"], "a currency-exchange row in a pot",
                                    "a spend under the pots answer, or a transfer into savings", record)
        if ledger is not None:
            ledger.check(context, sheet, label_col, amount_col)
