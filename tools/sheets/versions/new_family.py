import re

from tools.sheets.extract import FileContext, Sheet, serial_to_date
from tools.sheets.versions import blocks
from tools.sheets.versions.blocks import A, B, D, E

DATED_BLOCKS = {"daily_block": "daily", "planned_block": "planned", "subscriptions_block": "subscriptions"}


def extract_file(context: FileContext) -> None:
    month = context.sheets[0]
    context.read_period(month)
    pots = blocks.pot_names(context, ("pots_sheet_new",))
    funded = _funded_rows(context, month)
    income_end = blocks.income_block(context, month)
    mandatory_end = blocks.total_row(context, month, D, 3) or 3
    context.mark(month, E, mandatory_end, "total")
    for row in range(3, mandatory_end):
        label = month.text(D, row)
        transfer = row in funded or blocks.funds_a_list(context, label, pots)
        blocks.mandatory_row(context, month, row, transfer)
    blocks.lower_area(context, month, max(income_end, mandatory_end) + 1, ((A, B), (D, E)))
    for sheet in context.sheet_named("planned_sheets"):
        _dated_sheet(context, sheet, planned=True)
    for sheet in context.sheet_named("pots_sheet_new"):
        _dated_sheet(context, sheet, planned=False)
    for sheet in context.sheet_named("savings_sheet"):
        _savings(context, sheet)
    for sheet in context.sheet_named("debts_sheet"):
        _debts(context, sheet)


def _funded_rows(context: FileContext, month: Sheet) -> set[int]:
    pattern = re.compile(rf"'?{re.escape(month.title)}'?!\$?E\$?(\d+)")
    return {int(row) for sheet in context.sheets[1:] for cell in sheet.cells.values()
            if cell["type"] == "f" for row in pattern.findall(cell["formula"])}


def _summary_row(context: FileContext, sheet: Sheet, row: int, label_col: int, amount_col: int, label) -> bool:
    if context.labels.is_("budget_row", label):
        context.mark(sheet, amount_col, row, "copy")
    elif context.labels.is_("total", label):
        context.mark(sheet, amount_col, row, "total")
    elif context.labels.is_("balance_row", label):
        context.add_balance(sheet, row, label_col, amount_col, amount_col, "pot", label_col)
    else:
        return False
    return True


def _dated_sheet(context: FileContext, sheet: Sheet, planned: bool) -> None:
    labels = context.labels
    for first, _, name in blocks.header_blocks(sheet):
        kind = labels.kind_of(name, tuple(DATED_BLOCKS)) if planned else None
        if planned and kind is None:
            continue
        date_col, label_col, amount_col = first, first + 1, first + 2
        done_col = first + 3 if labels.is_("done_header", sheet.text(first + 3, 2)) else None
        category = DATED_BLOCKS[kind] if planned else f"pot:{name.strip()}"
        tags = [category] if planned else ["pot"]
        for row in range(2, sheet.max_row + 1):
            if not blocks.has_amount(sheet, amount_col, row):
                if done_col:
                    context.mark(sheet, done_col, row, "flag")
                continue
            label = sheet.text(label_col, row)
            if _summary_row(context, sheet, row, label_col, amount_col, label):
                continue
            date_cell = sheet.cell(date_col, row)
            date = serial_to_date(date_cell["raw"]) if date_cell is not None and date_cell["type"] == "d" else None
            done = sheet.cell(done_col, row) if done_col else None
            direction = "spend"
            if kind in ("planned_block", "subscriptions_block"):
                direction = "spend" if done is not None and done["type"] == "b" and done["value"] is True else "planned"
            if labels.is_("carry_over", label):
                direction = "carry_over"
            last_col = done_col or amount_col
            record = context.add_record(sheet, row, date_col, last_col, amount_col, direction, category, tags, label_col,
                                        date=date, extra_cells=(date_col,) + ((done_col,) if done_col else ()))
            if record is None:
                continue
            if done_col and (done is None or done["type"] != "b"):
                context.unknown(sheet, record["source"]["range"], "a planned row with no done flag", "paid or planned; recorded as planned", record)
            if date is None:
                context.unknown(sheet, record["source"]["range"], "a dated-block row with no date", "the day; the record keeps only the period", record)
            if labels.is_("exchange_row", label):
                context.unknown(sheet, record["source"]["range"], "a currency-exchange row", "a spend or a transfer into savings", record)


def _savings(context: FileContext, sheet: Sheet) -> None:
    labels = context.labels
    for first, last, name in blocks.header_blocks(sheet):
        if labels.is_("holdings_block", name):
            _currency_columns_as_balances(context, sheet, first, last, "holdings")
            continue
        if not labels.is_("savings_currency", name):
            continue
        currency = name.strip()
        date_col, label_col, amount_col = first, first + 1, first + 2
        counted_col = next((col for col in range(first, last + 1) if labels.is_("counted_header", sheet.text(col, 2))), None)
        for row in range(2, sheet.max_row + 1):
            if counted_col:
                context.mark(sheet, counted_col, row, "flag")
            if not blocks.has_amount(sheet, amount_col, row):
                continue
            label = sheet.text(label_col, row)
            category = f"savings:{currency}"
            if labels.is_("carry_over", label):
                context.add_record(sheet, row, date_col, amount_col, amount_col, "carry_over", category, ["savings"], label_col,
                                   currency, extra_cells=(date_col,))
                continue
            if labels.is_("balance_row", label):
                context.add_balance(sheet, row, label_col, amount_col, amount_col, "savings", label_col, currency)
                continue
            if labels.is_("total", label):
                context.mark(sheet, amount_col, row, "total")
                continue
            date_cell = sheet.cell(date_col, row)
            date = serial_to_date(date_cell["raw"]) if date_cell is not None and date_cell["type"] == "d" else None
            counted = sheet.cell(counted_col, row) if counted_col else None
            tags = ["savings"] + (["not_counted"] if counted is not None and counted["type"] == "b" and counted["value"] is False else [])
            record = context.add_record(sheet, row, date_col, amount_col, amount_col, "transfer", category, tags, label_col,
                                        currency, date=date, extra_cells=(date_col,))
            if record is None:
                continue
            if date is None:
                context.unknown(sheet, record["source"]["range"], "a savings row with no date", "the day; the record keeps only the period", record)
            if labels.is_("exchange_row", label):
                context.unknown(sheet, record["source"]["range"], "a currency-exchange row in savings", "the matching amount in the other currency", record)


def _currency_columns_as_balances(context: FileContext, sheet: Sheet, first: int, last: int, kind: str) -> None:
    columns = {col: text.strip() for col, text in sheet.row_texts(2) if first <= col <= last and context.labels.is_("savings_currency", text)}
    if not columns:
        return
    for row in range(3, sheet.max_row + 1):
        for col, currency in columns.items():
            context.add_balance(sheet, row, first, col, col, kind, first, currency)


def _debts(context: FileContext, sheet: Sheet) -> None:
    for first, last, name in blocks.header_blocks(sheet):
        if context.labels.is_("debts_owe_block", name):
            _currency_columns_as_balances(context, sheet, first, last, "debt_i_owe")
        elif context.labels.is_("debts_owed_block", name):
            _currency_columns_as_balances(context, sheet, first, last, "debt_owed_to_me")
