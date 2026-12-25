import io
import json
import stat
import unittest
from contextlib import redirect_stdout
from datetime import date, datetime
from unittest import mock

from tools.bank import compare, ukrsib
from tools.bank.match import KYIV
from tools.sheets.tests import fixtures

FOOD, FUEL = "ZZ-Food", "ZZ-Fuel"
FILLERS = 24


def moment(day, clock="12:00:00"):
    return int(datetime.fromisoformat(f"{day}T{clock}").replace(tzinfo=KYIV).timestamp())


class Folder:
    """A private folder with one hryvnia card and enough sure matches for the chance check."""

    def __init__(self, test_case):
        self.path = fixtures.temp_dir(test_case)
        self.bank, self.analysis = self.path / "bank", self.path / "analysis"
        (self.bank / "monobank").mkdir(parents=True)
        self.analysis.mkdir()
        self.accounts = {"zz-980": 980}
        self.payments = {"zz-980": []}
        self.records = []
        self.counts = []
        self.log = None
        for number in range(FILLERS):
            day = f"2025-03-{number + 1:02}"
            self.pay(f"f{number}", day, -(10_000 + number * 700 + 37), description=f"ZZ-filler {number}")
            self.write_down(f"rf{number}", day, f"{100 + number * 7}.37", tags=[FOOD])

    def pay(self, row_id, day, amount, account="zz-980", **fields):
        self.payments[account].append(
            {
                "id": row_id,
                "time": moment(day),
                "description": "ZZ-new shop",
                "mcc": 5999,
                "amount": amount,
                "operationAmount": amount,
                "currencyCode": self.accounts[account],
                "commissionRate": 0,
                "hold": False,
            }
            | fields
        )

    def write_down(self, record_id, day, amount, **fields):
        self.records.append(
            {
                "id": record_id,
                "date": day,
                "period_start": "2025-03-01",
                "period_end": "2025-03-31",
                "amount": amount,
                "currency": "UAH",
                "direction": "spend",
                "category": "daily",
                "label": f"ZZ-text {record_id}",
                "tags": [FOOD],
                "source": {"file": "zz.xlsx", "sheet": "ZZ", "range": record_id},
            }
            | fields
        )

    def count_cash(self, label, period_end, amount):
        self.counts.append(
            {"kind": "on_hand", "label": label, "currency": "UAH", "amount": amount, "period_end": period_end}
        )

    def save(self, broken_balances=0, broken_by=100, skip_month=None, balance_off=0):
        accounts = [{"id": name, "type": name.split("-")[0], "currencyCode": code} for name, code in self.accounts.items()]
        folder = self.bank / "monobank"
        done = [line for name in self.accounts for line in (f"{name} 2017-12 refused 400", f"{name} done")]
        (folder / "fetch.log").write_text(self.log or "\n".join([*done, "ALL DONE"]), encoding="utf-8")
        balances = {}
        for name, rows in self.payments.items():
            balance, months = 1_000_000, {}
            for index, row in enumerate(sorted(rows, key=lambda row: row["time"])):
                balance += row["amount"] + (broken_by if index < broken_balances else 0)
                row["balance"] = balance
                months.setdefault(datetime.fromtimestamp(row["time"], KYIV).strftime("%Y-%m"), []).append(row)
            for month, month_rows in months.items():
                if month != skip_month:
                    newest_first = sorted(reversed(month_rows), key=lambda row: row["time"])
                    (folder / f"{name}_{month}.json").write_text(json.dumps(newest_first), encoding="utf-8")
            balances[name] = balance + balance_off
        for account in accounts:
            account |= {"balance": balances[account["id"]], "creditLimit": 0}
        info = {"name": "ZZ-Me ZZ-Owner", "accounts": accounts, "jars": []}
        (folder / "client-info.json").write_text(json.dumps(info), encoding="utf-8")
        lines = [json.dumps(record) for record in self.records]
        (self.analysis / "records.jsonl").write_text("\n".join(lines), encoding="utf-8")
        (self.analysis / "balances.jsonl").write_text("\n".join(map(json.dumps, self.counts)), encoding="utf-8")

    def run(self, **options):
        self.save(**options)
        out = io.StringIO()
        with redirect_stdout(out):
            code = compare.run(self.bank, self.analysis)
        return code, out.getvalue()

    def read(self, name):
        return (self.bank / name).read_text(encoding="utf-8")

    def missing(self):
        rows = [line for line in self.read("missing.md").splitlines() if line.startswith("| ")]
        header = [cell.strip() for cell in rows[0].strip("|").split("|")]
        table = [dict(zip(header, (cell.strip() for cell in row.strip("|").split("|")), strict=True)) for row in rows]
        return {row["Bank id"]: row for row in table if row["Bank id"] not in ("Bank id", "---")}

    def edit(self, row_id, column, value):
        lines = self.read("missing.md").splitlines()
        header = next(line for line in lines if line.startswith("| Bank id"))
        position = [cell.strip() for cell in header.split("|")].index(column)
        for index, line in enumerate(lines):
            if line.startswith(f"| {row_id} "):
                cells = line.split("|")
                cells[position] = f" {value} "
                lines[index] = "|".join(cells)
        (self.bank / "missing.md").write_text("\n".join(lines), encoding="utf-8")

    def to_add(self):
        return {row["bankRef"]: row for row in json.loads(self.read("to-add.json"))}

    def bank_labels(self):
        return json.loads((self.analysis / "bank-labels.json").read_text(encoding="utf-8"))

    def paid_from(self):
        return json.loads((self.analysis / "paid-from.json").read_text(encoding="utf-8"))

    def apply_labels(self):
        for record_id, entry in self.bank_labels().items():
            record = next(record for record in self.records if record["id"] == record_id)
            earlier = {mark["label"] for mark in record.get("bank_labels", [])}
            record["tags"] = [t for t in record["tags"] if t not in earlier] + [mark["label"] for mark in entry["labels"]]
            record["bank_labels"] = entry["labels"]


SENT = "Переказ коштів на картку іншого банку в UKRSIB online"
CASH = r"Отримання готівки в банкоматі банку\ZZATM001\UA\X\ZZBANK"
FEE = "Комісія за переказ коштів"


def statement_row(row_id, day, amount, text):
    when = date.fromisoformat(day)
    return ukrsib.bank_row(ukrsib.Operation(row_id, "ukrsib-1111", "", when, when, "", text, "UAH", amount, amount, 0))


class TwoBankTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)
        (self.folder.bank / "ukrsibbank").mkdir()

    def run_with(self, *rows, problems=()):
        with mock.patch.object(ukrsib, "load", return_value=(list(rows), list(problems))):
            return self.folder.run()

    def test_a_transfer_between_the_banks_is_no_income_and_no_missing_payment(self):
        self.folder.pay("in", "2025-03-10", 50_000, mcc=4829)
        code, out = self.run_with(statement_row("u-sent", "2025-03-10", -50_000, SENT))
        self.assertEqual(code, 0)
        self.assertEqual(self.folder.missing(), {})
        self.assertIn("set aside: 2 rows of own moves", out)

    def test_a_record_is_paid_from_the_second_bank(self):
        self.folder.write_down("rent", "2025-03-10", "777.77")
        self.run_with(statement_row("u-rent", "2025-03-10", -77_777, SENT))
        section = self.folder.read("review.md").split("## Sheet records with no payment")[1].split("## ")[0]
        self.assertNotIn("777.77", section)
        self.assertEqual(self.folder.missing(), {})

    def test_a_fee_is_listed_apart_and_never_marked(self):
        self.run_with(statement_row("u-fee", "2025-03-10", -500, FEE))
        self.assertEqual((self.folder.missing()["u-fee"]["Kind"], self.folder.missing()["u-fee"]["Add"]), ("bank fee", ""))

    def test_a_fee_pays_no_record_that_is_only_near_it(self):
        self.folder.write_down("near", "2025-03-10", "5.60")
        self.run_with(statement_row("u-fee", "2025-03-10", -500, FEE))
        self.assertIn("u-fee", self.folder.missing())

    def test_a_statement_that_does_not_add_up_stops_the_run(self):
        code, out = self.run_with(problems=["ukrsib-1111: the printed money in differs"])
        self.assertEqual(code, 1)
        self.assertIn("nothing is written", out)
        self.assertFalse((self.folder.bank / "missing.md").exists())

    def test_a_record_equal_to_a_move_is_shown_to_the_user(self):
        self.folder.pay("in", "2025-03-10", 50_000, mcc=4829)
        self.folder.write_down("moved", "2025-03-10", "500.00")
        self.run_with(statement_row("u-sent", "2025-03-10", -50_000, SENT))
        section = self.folder.read("review.md").split("## Records equal to a move")[1].split("## ")[0]
        self.assertIn("ZZ-text moved", section)

    def test_the_texts_of_the_statements_are_kept_for_the_privacy_check(self):
        self.run_with(statement_row("u-cash", "2025-03-28", -30_000, CASH))
        self.assertEqual(json.loads(self.folder.read("ukrsibbank/texts.json")), ["ZZATM001", "ZZBANK"])

    def test_payments_that_differ_only_in_their_note_are_one_open_name(self):
        text = "Поповнення рахунку безготівковим перерахуванням ____________ ZZ-note"
        self.run_with(statement_row("a", "2025-03-28", 30_000, f"{text} 1"), statement_row("b", "2025-03-29", 40_000, f"{text} 2"))
        self.assertIn("| Поповнення рахунку безготівковим перерахуванням | money in | 2 | 700 | 2025 |  |", self.folder.read("open-names.md"))

    def test_the_overview_sets_the_banks_against_the_sheets_for_each_period(self):
        self.folder.pay("back", "2025-03-28", 10_000, mcc=4829, description="Термінал ZZ")
        self.folder.write_down("salary", None, "900.00", direction="income")
        self.folder.write_down("market", "2025-03-30", "150.00")
        self.run_with(
            statement_row("u-in", "2025-03-02", 100_000, "Поповнення рахунку безготівковим перерахуванням"),
            statement_row("u-cash", "2025-03-28", -30_000, CASH),
        )
        rows = [line for line in self.folder.read("overview.md").splitlines() if line.startswith("| 2025-03-01")]
        self.assertEqual(rows, ["| 2025-03-01 | 1000 | 900 | 100 | 4341 | 200 | 4491 | 4341 | 150 |"])
        self.assertEqual(stat.S_IMODE((self.folder.bank / "overview.md").stat().st_mode), 0o600)


    def test_cash_put_in_through_a_terminal_is_no_income(self):
        self.folder.pay("back", "2025-03-10", 90_000, mcc=4829, description="Термінал ZZ")
        self.folder.write_down("salary", None, "900.00", direction="income")
        self.run_with()
        self.assertEqual(self.folder.missing()["back"]["Kind"], "cash put in")

    def test_the_largest_sums_that_no_record_explains_are_listed_and_keep_the_answers(self):
        for day in ("2025-03-10", "2025-03-12"):
            self.folder.pay(f"p{day}", day, -500_000, mcc=4829, description="ZZ-payee")
        self.folder.pay("in", "2025-03-14", 700_000, mcc=4829, description="ZZ-source")
        self.run_with()
        text = self.folder.read("open-names.md")
        self.assertIn("| ZZ-payee | transfer | 2 | 10000 | 2025 |  |", text)
        self.assertIn("| ZZ-source | money in | 1 | 7000 | 2025 |  |", text)
        answered = text.replace("| ZZ-source | money in | 1 | 7000 | 2025 |  |", "| ZZ-source | money in | 1 | 7000 | 2025 | ZZ-loan |")
        (self.folder.bank / "open-names.md").write_text(answered, encoding="utf-8")
        self.run_with()
        self.assertEqual(self.folder.read("open-names.md"), answered)


class CameBackTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)
        self.folder.pay("lent", "2025-03-10", -500_000, mcc=4829, description="Zenon Q.")
        self.folder.pay("back", "2025-03-20", 500_000, mcc=4829, description="Від: Quarz Zenon")

    def test_money_that_came_back_is_neither_missing_nor_in_the_overview(self):
        self.folder.run()
        before = self.folder.read("overview.md")
        self.assertEqual(self.folder.missing(), {})
        self.assertNotIn("ZZ-text", self.folder.read("review.md").split("## Money that came back")[1].split("## ")[0])
        for name in ("lent", "back"):
            self.folder.payments["zz-980"] = [row for row in self.folder.payments["zz-980"] if row["id"] != name]
        self.folder.run()
        self.assertEqual(self.folder.read("overview.md"), before)

    def test_a_sheet_record_of_one_side_is_shown_to_the_user(self):
        self.folder.write_down("loan", "2025-03-10", "5000.00")
        self.folder.run()
        section = self.folder.read("review.md").split("## Money that came back")[1].split("## ")[0]
        self.assertIn("ZZ-text loan", section)

    def test_what_the_user_told_is_set_aside_but_not_a_payment_with_a_record(self):
        self.folder.pay("known", "2025-03-11", -70_000, mcc=4829, description="Zorro Exchange")
        self.folder.pay("noted", "2025-03-12", -81_234, mcc=4829, description="Zorro Exchange")
        self.folder.write_down("noted", "2025-03-12", "812.34")
        self.folder.run()
        self.assertEqual(list(self.folder.missing()), ["known"])
        (self.folder.bank / "told.json").write_text('{"moved_names": ["Zorro Exchange"]}', encoding="utf-8")
        _, out = self.folder.run()
        self.assertEqual(self.folder.missing(), {})
        self.assertIn("told by you: 1 rows set aside", out)


class OutputTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)

    def test_the_terminal_gets_counts_and_no_text_of_the_user(self):
        self.folder.pay("n1", "2025-03-10", -4321)
        code, out = self.folder.run()
        self.assertEqual(code, 0)
        self.assertIn("same day: 24 sure", out)
        self.assertNotIn("ZZ", out)
        self.assertNotIn("43.21", out)

    def test_a_missing_purchase_is_marked_and_reaches_the_file_to_add(self):
        self.folder.pay("n1", "2025-03-10", -4321, mcc=5411)
        _, out = self.folder.run()
        self.assertEqual(self.folder.missing()["n1"]["Add"], "yes")
        self.assertEqual(
            self.folder.to_add()["n1"],
            {
                "bankRef": "n1",
                "day": "2025-03-10",
                "amountMinor": 4321,
                "currency": "UAH",
                "direction": "spend",
                "note": "ZZ-new shop",
                "labels": ["Everyday"],
            },
        )
        self.assertIn("with a general label: 1", out)

    def test_every_spend_gets_the_account_that_paid_it(self):
        self.folder.write_down("cash", "2025-03-10", "43.21")
        _, out = self.folder.run()
        paid = {entry["id"]: (entry["account"], entry["basis"]) for entry in self.folder.paid_from()["records"]}
        self.assertEqual((paid["rf0"], paid["cash"]), (("zz-980", "bank"), ("cash", "guess")))
        self.assertEqual(len(paid), FILLERS + 1)
        self.assertIn(f"paid from: {FILLERS} proven, 0 probably a card, 1 probably cash", out)
        self.assertIn("balances: 1 accounts", out)

    def test_a_large_spend_written_the_day_before_its_payment_was_probably_paid_by_card(self):
        self.folder.write_down("lamp", "2025-03-09", "1500.00")
        self.folder.pay("n1", "2025-03-10", -150_000, mcc=5411)
        _, out = self.folder.run()
        paid = {entry["id"]: (entry["account"], entry["basis"]) for entry in self.folder.paid_from()["records"]}
        self.assertEqual(paid["lamp"], ("zz-980", "guess"))
        self.assertIn("1 probably a card, 0 probably cash", out)

    def test_a_payment_marked_for_the_app_names_its_account(self):
        self.folder.pay("n1", "2025-03-10", -4321, mcc=5411)
        self.folder.run()
        self.assertEqual(self.folder.paid_from()["bankRows"], [{"bankRef": "n1", "account": "zz-980", "basis": "bank"}])

    def test_an_answer_that_nobody_knows_stops_the_run_before_it_writes(self):
        (self.folder.bank / "told.json").write_text('{"unsure": "maybe"}', encoding="utf-8")
        code, out = self.folder.run()
        self.assertEqual(code, 1)
        self.assertIn("stopped: told.json", out)
        self.assertFalse((self.folder.bank / "to-add.json").exists())
        self.assertFalse((self.folder.analysis / "paid-from.json").exists())

    def test_the_cash_count_that_the_user_named_gives_the_wallet_its_balance(self):
        self.folder.count_cash("ZZ-notes", "2025-02-28", "120.50")
        (self.folder.bank / "told.json").write_text('{"cash_count": "ZZ-notes"}', encoding="utf-8")
        self.folder.pay("n1", "2025-03-10", -5_000, mcc=6011)
        _, out = self.folder.run()
        balances = {account["key"]: account["balance"] for account in self.folder.paid_from()["accounts"]}
        self.assertEqual((balances["cash"]["amountMinor"], balances["cash"]["asOf"]), (17_050, "2025-02-28"))
        self.assertIn("balances: 2 accounts", out)

    def test_a_cash_count_that_no_sheet_has_stops_the_run_before_it_writes(self):
        (self.folder.bank / "told.json").write_text('{"cash_count": "ZZ-typo"}', encoding="utf-8")
        code, out = self.folder.run()
        self.assertEqual(code, 1)
        self.assertIn("stopped: told.json", out)
        self.assertNotIn("ZZ-typo", out)
        self.assertFalse((self.folder.bank / "to-add.json").exists())

    def test_every_written_file_is_for_the_user_alone(self):
        self.folder.run()
        files = [self.folder.bank / name for name in ("missing.md", "missing-defaults.json", "to-add.json", "review.md", "rules.md")]
        modes = {stat.S_IMODE(path.stat().st_mode) for path in [*files, *self.folder.analysis.glob("*-*.json")]}
        self.assertEqual(modes, {0o600})

    def test_a_bar_or_a_line_break_in_a_note_keeps_the_row_whole(self):
        self.folder.pay("n1", "2025-03-10", -4321, description="ZZ-a | b\nc")
        self.folder.run()
        self.assertEqual(self.folder.missing()["n1"]["Note"], "ZZ-a / b c")

    def test_other_kinds_of_rows_are_listed_and_not_marked(self):
        self.folder.pay("in", "2025-03-10", 4300)
        self.folder.pay("sent", "2025-03-10", -4400, mcc=4829)
        self.folder.pay("cash", "2025-03-10", -4500, mcc=6011)
        self.folder.pay("held", "2025-03-10", -4600, hold=True)
        self.folder.pay("mine", "2025-03-10", -4700, mcc=4829, description="ZZ-Me ZZ-Owner")
        self.folder.run()
        found = {row_id: (row["Kind"], row["Add"]) for row_id, row in self.folder.missing().items()}
        self.assertEqual(
            found,
            {
                "in": ("money in", ""),
                "sent": ("transfer", ""),
                "cash": ("cash", ""),
                "held": ("on hold", ""),
                "mine": ("own name", ""),
            },
        )
        self.assertEqual(self.folder.missing()["in"]["Labels"], "Income")

    def test_a_payment_that_the_bank_still_calls_held_after_a_month_is_a_purchase(self):
        self.folder.pay("held", "2025-03-10", -4600, hold=True)
        self.folder.pay("later", "2025-04-15", 100)
        self.folder.run()
        found = self.folder.missing()["held"]
        self.assertEqual((found["Kind"], found["Add"]), ("purchase", "yes"))

    def test_a_transfer_that_the_user_marks_is_added_as_a_spend(self):
        self.folder.pay("sent", "2025-03-10", -4400, mcc=4829)
        self.folder.run()
        self.folder.edit("sent", "Add", "yes")
        self.folder.run()
        added = self.folder.to_add()["sent"]
        self.assertEqual((added["direction"], added["labels"]), ("spend", ["Everyday"]))


class MarkTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)

    def why(self, amount, *records, **fields):
        self.folder.pay("n1", "2025-03-10", -amount, **fields)
        for number, (day, value, extra) in enumerate(records):
            self.folder.write_down(f"open{number}", day, value, **extra)
        self.folder.run()
        row = self.folder.missing()["n1"]
        self.assertEqual(row["Add"] == "", row["Why"] != "")
        return row["Why"]

    def test_a_purchase_after_the_last_day_of_the_sheet_is_not_marked(self):
        self.folder.pay("n1", "2025-03-28", -4321)
        self.folder.run()
        self.assertEqual(self.folder.missing()["n1"]["Why"], "after the last day of the sheets")

    def test_a_period_where_most_purchases_are_not_in_the_sheet_is_not_marked(self):
        for number in range(FILLERS + 1):
            self.folder.pay(f"n{number}", "2025-03-10", -(400_000 + 13 * number))
        self.folder.run()
        self.assertEqual(self.folder.missing()["n1"]["Why"], "most purchases of this period are not in the sheets")

    def test_a_near_amount_of_the_same_day_blocks_under_any_label(self):
        self.assertIn("near", self.why(50_500, ("2025-03-10", "500", {"tags": [FUEL]})))

    def test_a_planned_record_blocks(self):
        self.assertIn("near", self.why(20_000, ("2025-03-10", "210", {"direction": "planned", "tags": [FUEL]})))

    def test_a_larger_record_of_the_period_with_no_day_blocks(self):
        self.assertIn("larger", self.why(4_321, (None, "3000", {})))

    def test_smaller_records_that_add_up_to_most_of_it_block(self):
        self.assertIn("smaller", self.why(30_000, ("2025-03-09", "180", {"tags": []}), ("2025-03-11", "115", {"tags": []})))

    def test_two_records_of_the_day_before_that_add_up_block_under_other_labels(self):
        records = [("2025-03-09", "600", {"tags": [FUEL]}), ("2025-03-09", "400", {"tags": ["ZZ-Home"]})]
        self.assertIn("add up", self.why(100_000, *records, mcc=5411))

    def test_the_reason_names_the_nearest_record_and_the_terminal_does_not(self):
        self.folder.pay("n1", "2025-03-10", -5_000)
        self.folder.write_down("far", "2025-03-10", "900", tags=[])
        self.folder.write_down("close", "2025-03-11", "70", tags=[])
        _, out = self.folder.run()
        why = self.folder.missing()["n1"]["Why"]
        self.assertIn("a larger open record can hold it: 2025-03-11 70.00 UAH ZZ-text close", why)
        self.assertIn("a larger open record can hold it: 1", out)
        self.assertNotIn("ZZ", out)

    def test_the_newest_purchases_come_first(self):
        self.folder.pay("old", "2025-03-05", -4_321)
        self.folder.pay("new", "2025-03-15", -8_765)
        self.folder.run()
        self.assertEqual(list(self.folder.missing()), ["new", "old"])

    def test_a_far_record_does_not_block(self):
        self.assertEqual(self.why(50_500, ("2025-03-20", "500", {"tags": [FUEL]})), "")

    def test_a_dollar_purchase_waits_while_an_open_hryvnia_record_is_near(self):
        self.folder.accounts["zz-840"], self.folder.payments["zz-840"] = 840, []
        self.assertIn("another currency", self.why(500, ("2025-03-09", "210", {}), account="zz-840"))


class DownloadTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)

    def assert_partial(self, **options):
        code, out = self.folder.run(**options)
        self.assertEqual(code, 1)
        self.assertIn("partial", out)
        self.assertFalse((self.folder.bank / "to-add.json").exists())
        self.assertFalse((self.folder.analysis / "bank-labels.json").exists())
        self.assertFalse((self.folder.analysis / "paid-from.json").exists())

    def test_a_missing_month_stops_the_run(self):
        self.folder.pay("n1", "2025-04-10", -4321)
        self.folder.pay("n2", "2025-05-10", -4321)
        self.assert_partial(skip_month="2025-04")

    def test_an_account_that_is_not_done_stops_the_run(self):
        self.folder.log = "zz-980 2017-12 refused 400\nALL DONE"
        self.assert_partial()

    def test_a_download_that_did_not_end_stops_the_run(self):
        self.folder.log = "zz-980 2017-12 refused 400\nzz-980 done"
        self.assert_partial()

    def test_a_month_that_the_bank_refused_stops_the_run(self):
        self.folder.log = "zz-980 2017-12 refused 400\nzz-980 2025-04 refused 403\nzz-980 done\nALL DONE"
        self.assert_partial()

    def test_a_refused_month_before_the_first_payment_does_not(self):
        self.folder.log = "zz-980 2025-02 refused 400\nzz-980 done\nALL DONE"
        self.assertEqual(self.folder.run()[0], 0)

    def test_a_history_that_was_not_followed_to_its_start_stops_the_run(self):
        self.folder.log = "zz-980 done\nALL DONE"
        self.assert_partial()

    def test_breaks_below_one_whole_unit_are_listed_and_do_not_stop_the_run(self):
        code, out = self.folder.run(broken_balances=6, broken_by=99)
        self.assertEqual(code, 0)
        self.assertIn("breaks in the balance: 5", out)

    def test_a_file_of_exactly_one_full_page_stops_the_run(self):
        for number in range(500):
            self.folder.pay(f"n{number}", "2025-04-10", -4321)
        self.assert_partial()

    def test_many_breaks_in_the_balance_stop_the_run_and_one_does_not(self):
        self.assertEqual(self.folder.run(broken_balances=2)[0], 0)
        self.assertIn("## Breaks in the balance", self.folder.read("review.md"))
        again = Folder(self)
        self.folder = again
        self.assert_partial(broken_balances=6)

    def test_a_last_payment_that_does_not_fit_the_balance_writes_nothing(self):
        self.assert_partial(balance_off=100)

    def test_matches_that_are_as_many_by_chance_stop_the_run(self):
        self.folder.records, self.folder.payments["zz-980"] = [], []
        for number in range(1, 31):
            self.folder.pay(f"n{number}", f"2025-03-{number:02}", -5000)
            self.folder.write_down(f"r{number}", f"2025-03-{number:02}", "50")
        code, out = self.folder.run()
        self.assertEqual(code, 1)
        self.assertIn("by chance", out)
        self.assertFalse((self.folder.bank / "to-add.json").exists())


class LaterRunTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)

    def test_the_users_mark_stays_and_an_automatic_one_follows_the_sheets(self):
        self.folder.pay("mine", "2025-03-10", -4321)
        self.folder.pay("auto", "2025-03-15", -8765)
        self.folder.run()
        self.folder.edit("mine", "Add", "no")
        self.folder.write_down("open", "2025-03-15", "85")
        self.folder.run()
        self.folder.run()
        rows = self.folder.missing()
        self.assertEqual((rows["mine"]["Add"], rows["auto"]["Add"]), ("no", ""))
        self.assertEqual(self.folder.to_add(), {})

    def test_a_table_without_its_defaults_stops_the_run(self):
        self.folder.pay("n1", "2025-03-10", -4321)
        self.folder.run()
        (self.folder.bank / "missing-defaults.json").unlink()
        code, out = self.folder.run()
        self.assertEqual(code, 1)
        self.assertIn("missing-defaults.json", out)

    def test_a_marked_purchase_that_is_later_in_the_sheet_is_named_on_every_run(self):
        self.folder.pay("n1", "2025-03-10", -4321)
        self.folder.run()
        self.folder.write_down("typed", "2025-03-10", "43.21")
        for _ in range(2):
            _, out = self.folder.run()
            self.assertIn("now also in the sheets: 1", out)
            self.assertIn("n1", self.folder.read("review.md").split("## ")[1])

    def label_one(self):
        self.folder.pay("target", "2025-03-10", -4321, mcc=5411)
        for row in self.folder.payments["zz-980"]:
            row["mcc"] = 5411
        self.folder.write_down("plain", "2025-03-10", "43.21", tags=["Everyday"])
        self.folder.run()

    def test_an_added_label_stays_in_the_file_when_the_records_hold_it(self):
        self.label_one()
        first = self.folder.bank_labels()
        self.assertEqual(first["plain"]["labels"], [{"label": FOOD, "rule": "code: 5411"}])
        self.assertEqual((first["plain"]["amount"], first["plain"]["day"]), ("43.21", "2025-03-10"))
        self.folder.apply_labels()
        self.folder.run()
        self.assertEqual(self.folder.bank_labels(), first)

    def test_a_rule_that_the_user_turns_off_stays_off_and_takes_its_labels_back(self):
        self.label_one()
        self.folder.apply_labels()
        rules = self.folder.read("rules.md").splitlines()
        rules = [line.replace("| yes |", "| no |") if line.startswith("| code: 5411 ") else line for line in rules]
        (self.folder.bank / "rules.md").write_text("\n".join(rules), encoding="utf-8")
        for _ in range(2):
            self.folder.run()
            self.assertEqual(self.folder.bank_labels(), {})
            self.assertIn("| no |", self.folder.read("rules.md"))

    def test_a_record_changed_in_the_app_is_listed_with_the_labels_it_lacks(self):
        self.label_one()
        (self.folder.bank / "app-changed.tsv").write_text("plain\t77\t2025-03-10\nrf1\t78\t2025-03-02\n", encoding="utf-8")
        _, out = self.folder.run()
        section = self.folder.read("review.md").split("## Changed in the app")[1].split("## ")[0]
        self.assertIn(f"| 77 | 2025-03-10 | 43.21 UAH | {FOOD} |", section)
        self.assertNotIn("| 78 |", section)
        self.assertIn("changed in the app: 1", out)


if __name__ == "__main__":
    unittest.main()
