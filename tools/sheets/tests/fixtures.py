import re
import shutil
import tempfile
import zipfile
from pathlib import Path

from openpyxl import Workbook


def temp_dir(test_case) -> Path:
    path = Path(tempfile.mkdtemp(prefix="sheets-test-"))
    test_case.addCleanup(shutil.rmtree, path, ignore_errors=True)
    return path


def rewrite_zip_entry(path: Path, entry: str, transform) -> None:
    with zipfile.ZipFile(path) as source:
        items = [(info, source.read(info.filename)) for info in source.infolist()]
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as target:
        for info, content in items:
            if info.filename == entry:
                content = transform(content.decode("utf-8")).encode("utf-8")
            target.writestr(info, content)


def set_cached_value(path: Path, sheet_entry: str, coordinate: str, cached: str) -> None:
    # openpyxl writes formula cells without a cached value, so a test that needs one injects it.
    pattern = re.compile(rf'(<c r="{coordinate}"[^>]*>\s*<f>[^<]*</f>)\s*(<v\s*/>|<v>[^<]*</v>)?')

    def transform(xml: str) -> str:
        replaced, count = pattern.subn(rf"\1<v>{cached}</v>", xml)
        if count != 1:
            raise AssertionError(f"formula cell {coordinate} not found in {sheet_entry}")
        return replaced

    rewrite_zip_entry(path, sheet_entry, transform)


def add_raw_cell(path: Path, sheet_entry: str, row_xml: str) -> None:
    def transform(xml: str) -> str:
        return xml.replace("</sheetData>", f"{row_xml}</sheetData>", 1)

    rewrite_zip_entry(path, sheet_entry, transform)


def build_feature_workbook(path: Path) -> Path:
    workbook = Workbook()
    main = workbook.active
    main.title = "ZZ-main"
    main["A1"] = "ZZ-header"
    main["A2"] = 0.1
    main["B2"] = 2
    main["A3"] = "=SUM(A2:B2)"
    main.merge_cells("C1:D1")
    hidden = workbook.create_sheet("ZZ-hidden")
    hidden["A1"] = "ZZ-secret-label"
    hidden.sheet_state = "hidden"
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)
    set_cached_value(path, "xl/worksheets/sheet1.xml", "A3", "5")
    return path


def build_value_workbook(path: Path, value: float = 1.5) -> Path:
    workbook = Workbook()
    workbook.active["A1"] = value
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)
    return path


def build_month_workbook(path: Path, amounts: list[float], inserted_column: bool = False) -> Path:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "ZZ-month"
    offset = 1 if inserted_column else 0
    sheet["A1"] = "ZZ-item"
    if inserted_column:
        sheet["B1"] = "ZZ-note"
    amount_column = chr(ord("B") + offset)
    sheet[f"{amount_column}1"] = "ZZ-amount"
    for index, amount in enumerate(amounts, start=2):
        sheet[f"A{index}"] = f"ZZ-label-{index}"
        sheet[f"{amount_column}{index}"] = amount
    total_row = len(amounts) + 2
    sheet[f"A{total_row}"] = "ZZ-total"
    sheet[f"{amount_column}{total_row}"] = f"=SUM({amount_column}2:{amount_column}{total_row - 1})*12"
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)
    return path


def add_formula_cell(path: Path, coordinate: str, formula: str) -> Path:
    from openpyxl import load_workbook

    workbook = load_workbook(path)
    workbook.active[coordinate] = formula
    workbook.save(path)
    return path


def set_cell(path: Path, coordinate: str, value) -> Path:
    from openpyxl import load_workbook

    workbook = load_workbook(path)
    workbook.active[coordinate] = value
    workbook.save(path)
    return path


def set_sheet_cell(path: Path, sheet: str, coordinate: str, value) -> Path:
    from openpyxl import load_workbook

    workbook = load_workbook(path)
    workbook[sheet][coordinate] = value
    workbook.save(path)
    return path


TEST_LABELS = {
    "income_heading": ["ZZ-income"],
    "mandatory_heading": ["ZZ-mandatory"],
    "total": ["ZZ-total"],
    "carry_over": ["ZZ-carry"],
    "funding": ["ZZ-funding"],
    "savings_like": ["ZZ-saved"],
    "personal_heading": ["ZZ-personal:"],
    "subscriptions_heading": ["ZZ-subs:"],
    "on_hand_heading": ["ZZ-onhand"],
    "pots_list_heading": ["ZZ-potslist:"],
    "debts_heading": ["ZZ-debts:"],
    "debt_row_prefix": ["ZZ-owes "],
    "usd_row": ["ZZ-dollars"],
    "eur_row": ["ZZ-euros"],
    "balance_row": ["ZZ-balance"],
    "budget_row": ["ZZ-budget"],
    "exchange_row": ["ZZ-exchange"],
    "unaccounted_row": ["ZZ-lost"],
    "daily_header": ["ZZ-date"],
    "daily_block": ["ZZ-daily"],
    "planned_block": ["ZZ-planned"],
    "subscriptions_block": ["ZZ-subscriptions"],
    "done_header": ["ZZ-done"],
    "savings_currency": ["UAH", "USD", "EUR"],
    "holdings_block": ["ZZ-holdings"],
    "debts_owe_block": ["ZZ-i-owe"],
    "debts_owed_block": ["ZZ-owed-me"],
    "counted_header": ["ZZ-count"],
    "pot_sheets_old": ["ZZ-pots"],
    "planned_sheets": ["ZZ-plan-sheet"],
    "pots_sheet_new": ["ZZ-pot-sheet"],
    "savings_sheet": ["ZZ-savings"],
    "debts_sheet": ["ZZ-debt-sheet"],
    "form_sheets": ["ZZ-form"],
    "on_hand_row": ["ZZ-wallet"],
    "apartment_heading": ["ZZ-apartment:"],
}

PERIOD_START = 43835
PERIOD_END = 43865


def _save(workbook, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)
    return path


def _period(sheet) -> None:
    import datetime

    sheet["A1"] = "ZZ-from"
    sheet["B1"] = datetime.date(2020, 1, 5)
    sheet["B1"].number_format = "yyyy-mm-dd"
    sheet["D1"] = "=(EOMONTH(B1,0) + DAY(B1) - 1)"


def build_old_family_workbook(path: Path) -> Path:
    workbook = Workbook()
    month = workbook.active
    month.title = "January"
    _period(month)
    month["A2"], month["A3"], month["B3"], month["A4"], month["B4"] = "ZZ-income", "ZZ-salary", 100, "ZZ-carry", 50
    month["A5"], month["B5"] = "ZZ-total", "=SUM(B3:B4)"
    month["D2"], month["D3"], month["E3"], month["D4"], month["E4"] = "ZZ-mandatory", "ZZ-funding", 30, "ZZ-rent", "12,5"
    month["D5"], month["E5"], month["D6"], month["E6"] = "ZZ-pot", 20, "ZZ-saved", 0.1
    month["E6"].number_format = "0%"
    month["D7"], month["E7"] = "ZZ-total", "=SUM(INDIRECT(ADDRESS(3,COLUMN())&\":\"&ADDRESS(ROW()-2,COLUMN()))) + B5 * INDIRECT(ADDRESS(ROW()-1, COLUMN()))"
    month["G1"], month["H1"], month["I1"] = "ZZ-date", "ZZ-desc", "ZZ-spent"
    month["G2"], month["H2"], month["I2"] = "=B1", "  ZZ-taxi ", 7
    month["G3"], month["H3"], month["I3"] = "=G2+1", "ZZ-shop", "#REF!"
    month["G4"], month["I4"] = "ZZ-total", "=SUM(I2:I3)"
    month["A8"], month["A9"], month["B9"], month["A10"], month["B10"] = "ZZ-personal:", "ZZ-coffee", 5, "ZZ-total", 5
    month["D8"], month["D9"], month["E9"] = "ZZ-onhand", "ZZ-card", 300
    month["Z50"] = 1
    pots = workbook.create_sheet("ZZ-pots")
    pots["A1"], pots["A2"], pots["B2"], pots["A4"], pots["B4"], pots["A5"], pots["B5"] = "ZZ-pot", "ZZ-balance", "6500(0)", "ZZ-water", 10, "ZZ-balance", 90
    pots["D1"], pots["D2"], pots["E2"], pots["D4"], pots["E4"] = "ZZ-potB", "ZZ-budget", 100, "ZZ-exchange", 40
    _save(workbook, path)
    set_cached_value(path, "xl/worksheets/sheet1.xml", "D1", str(PERIOD_END))
    set_cached_value(path, "xl/worksheets/sheet1.xml", "G2", str(PERIOD_START))
    set_cached_value(path, "xl/worksheets/sheet1.xml", "G3", str(PERIOD_START + 1))
    return path


def build_new_family_workbook(path: Path) -> Path:
    import datetime

    day = datetime.date(2020, 1, 7)
    workbook = Workbook()
    month = workbook.active
    month.title = "January"
    _period(month)
    month["A2"], month["A3"], month["B3"], month["A4"], month["B4"] = "ZZ-income", "ZZ-gig", 1000, "ZZ-carry", 10
    month["A5"], month["B5"] = "ZZ-total", "=SUM(B3:B4)"
    month["D2"], month["D3"], month["E3"] = "ZZ-mandatory", "ZZ-funding", "='ZZ-plan-sheet'!G2"
    month["D4"], month["E4"], month["D5"], month["E5"] = "ZZ-flat", 200, "ZZ-gym", 15
    month["D6"], month["E6"] = "ZZ-total", "=SUM(E3:E5)"
    month["D19"], month["D20"], month["E20"] = "ZZ-onhand", "ZZ-card", 55
    plan = workbook.create_sheet("ZZ-plan-sheet")
    plan["A1"], plan["B2"], plan["C2"] = "ZZ-daily", "ZZ-budget", "=January!E3"
    plan["A5"], plan["B5"], plan["C5"] = day, "ZZ-taxi", 7
    plan["E1"], plan["F2"], plan["H2"] = "ZZ-planned", "ZZ-budget", "ZZ-done"
    plan["E5"], plan["F5"], plan["G5"], plan["H5"] = day, "ZZ-gym2", 15, True
    plan["E6"], plan["F6"], plan["G6"], plan["H6"] = day, "ZZ-later", 20, False
    plan["H7"] = False
    plan["J1"], plan["M2"] = "ZZ-subscriptions", "ZZ-done"
    plan["J5"], plan["K5"], plan["L5"], plan["M5"] = day, "ZZ-app", 3, True
    pots = workbook.create_sheet("ZZ-pot-sheet")
    pots["A1"], pots["B2"], pots["C2"] = "ZZ-flat", "ZZ-budget", "=January!E4"
    pots["A5"], pots["B5"], pots["C5"] = day, "ZZ-repair", 50
    savings = workbook.create_sheet("ZZ-savings")
    savings["A1"], savings["A4"], savings["B4"], savings["C4"] = "UAH", day, "ZZ-deposit", 100
    savings["G1"], savings["G4"], savings["H4"], savings["I4"] = "USD", day, "ZZ-sold", -5
    debts = workbook.create_sheet("ZZ-debt-sheet")
    debts["A1"], debts["A2"], debts["B2"], debts["C2"], debts["D2"] = "ZZ-i-owe", "ZZ-whom", "USD", "EUR", "UAH"
    debts["A3"], debts["B3"] = "ZZ-friend", 10
    for row in range(5, 8):
        for column in "ACEGJ":
            cell = f"{column}{row}"
            if plan[cell].value is not None and isinstance(plan[cell].value, datetime.date):
                plan[cell].number_format = "dd-mm-yyyy"
    return _save(workbook, path)


def build_month_sheet_blocks_workbook(path: Path) -> Path:
    workbook = Workbook()
    month = workbook.active
    month.title = "January"
    _period(month)
    month["A2"], month["A3"], month["B3"], month["A4"], month["B4"] = "ZZ-income", "ZZ-salary", 100, "ZZ-total", "=SUM(B3:B3)"
    month["D2"], month["D3"], month["E3"], month["D4"], month["E4"] = "ZZ-mandatory", "ZZ-apartment", 9, "ZZ-total", "=SUM(E3:E3)"
    month["A20"], month["A21"], month["B21"], month["A22"], month["B22"] = "ZZ-apartment:", "ZZ-fix", 4, "ZZ-total", 4
    month["D20"], month["E20"], month["D21"], month["E21"] = "ZZ-dollars", 5, "ZZ-balance", "6(0)"
    month["D23"], month["E23"], month["D24"], month["E24"] = "ZZ-item", 3, "ZZ-balance", 7
    month["D25"], month["E25"], month["D26"], month["E26"] = "ZZ-item2", -2, "ZZ-balance", 4
    month["D27"], month["E27"], month["D28"], month["E28"] = "ZZ-item3", -1, "ZZ-balance", 3
    month["L2"], month["M2"] = "ZZ-wallet", 11
    return _save(workbook, path)


def build_cash_ledger_workbook(path: Path) -> Path:
    workbook = Workbook()
    month = workbook.active
    month.title = "January"
    _period(month)
    month["A2"], month["A3"], month["B3"], month["A4"], month["B4"] = "ZZ-income", "ZZ-salary", 100, "ZZ-total", "=SUM(B3:B3)"
    month["D2"], month["D3"], month["D4"], month["E4"] = "ZZ-mandatory", "ZZ-none", "ZZ-total", "=SUM(E3:E3)"
    rows = [("ZZ-gift", 10), (None, 10), ("ZZ-taxi", -3), (None, 7), ("ZZ-x", -1), (None, 6), ("ZZ-y", 2), (None, 9), ("ZZ-z", -2), (None, 7)]
    for offset, (label, amount) in enumerate(rows):
        if label:
            month[f"A{20 + offset}"] = label
        month[f"B{20 + offset}"] = amount
    return _save(workbook, path)


def build_total_workbook(path: Path, amounts: list, cached: str | None, second: tuple | None = None, stray: bool = False) -> Path:
    workbook = Workbook()
    month = workbook.active
    month.title = "Sheet1"
    _period(month)
    month["A2"] = "ZZ-income"
    for offset, amount in enumerate(amounts):
        month[f"A{3 + offset}"], month[f"B{3 + offset}"] = f"ZZ-in-{offset}", amount
    total_row = 3 + len(amounts)
    month[f"A{total_row}"] = "ZZ-total"
    if cached is not False:
        month[f"B{total_row}"] = f"=SUM(B3:B{total_row - 1})"
    month["D2"], month["D3"] = "ZZ-mandatory", "ZZ-rent"
    month["D4"] = "ZZ-total"
    if second is not None:
        month["E3"], month["E4"] = second[0], "=SUM(E3:E3)"
    if stray:
        month["F9"] = 1
    _save(workbook, path)
    if cached:
        set_cached_value(path, "xl/worksheets/sheet1.xml", f"B{total_row}", cached)
    if second is not None and second[1] is not None:
        set_cached_value(path, "xl/worksheets/sheet1.xml", "E4", second[1])
    return path


SCHEMA_FILE = Path(__file__).resolve().parents[3] / "docs" / "db" / "schema.sql"


def open_schema_database(path=":memory:"):
    import sqlite3

    connection = sqlite3.connect(path, isolation_level=None)
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    connection.execute("PRAGMA synchronous = NORMAL")
    connection.executescript(SCHEMA_FILE.read_text(encoding="utf-8"))
    return connection


def seed_schema_rows(connection) -> dict:
    run = connection.execute
    run("INSERT INTO users (id, name) VALUES (1, 'ZZ-one'), (2, 'ZZ-two')")
    run("INSERT INTO categories (id, user_id, name) VALUES (10, 1, 'ZZ-food'), (20, 2, 'ZZ-rent')")
    run("INSERT INTO tags (id, user_id, name) VALUES (100, 1, 'ZZ-tag'), (200, 2, 'ZZ-other')")
    run("INSERT INTO source_files (id, path, sha256, layout_group) VALUES (1, 'ZZ/01.xlsx', 'ZZ-hash', 'L01')")
    run("INSERT INTO source_cells (id, source_file_id, sheet, cell_range, extract_id, kind) VALUES (1, 1, 'ZZ-sheet', 'A3:B3', 'ZZ-1', 'record'), (2, 1, 'ZZ-sheet', 'A4:B4', 'ZZ-2', 'balance')")
    return {"user": 1, "category": 10, "tag": 100, "cell": 1}


RECORD_SQL = ("INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, category_id) "
              "VALUES (?, ?, NULL, '2020-01-05', '2020-02-04', ?, 'UAH', 'spend', 'ZZ-taxi', ?)")
