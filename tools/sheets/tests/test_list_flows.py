import json
import unittest

from openpyxl import load_workbook

from tools.sheets import extract, inventory, list_flows
from tools.sheets.tests import fixtures

RULES = list_flows.Rules(
    put_aside=frozenset({"zz-aside"}),
    move_labels=frozenset({"zz-exchange", "zz-crypto"}),
    paying_lists=frozenset({"zz-rent-list"}),
    spending_texts=frozenset({"zz-report"}),
    wrong_sign=frozenset({("2020/January.xlsx", "ZZ-pots", "A4:B4")}),
    put_aside_cells=frozenset({("2020/January.xlsx", "ZZ-pots", "D7:E7")}),
    moved_cells=frozenset({("2020/January.xlsx", "ZZ-pots", "G7:H7")}),
    spent_cells=frozenset({("2020/January.xlsx", "ZZ-pots", "J7:K7")}),
)


def record(amount, direction="spend", category="pot:ZZ-pot", label="ZZ-item", tags=("ZZ-food",), span="A9:B9"):
    return {"amount": amount, "direction": direction, "category": category, "label": label, "tags": ["pot", *tags],
            "source": {"file": "2020/January.xlsx", "sheet": "ZZ-pots", "range": span}}


class ListFlowTests(unittest.TestCase):
    def after(self, item):
        list_flows.apply([item], RULES)
        return item["direction"], item["amount"]

    def test_a_purchase_and_a_refund_keep_their_sign(self):
        self.assertEqual(self.after(record("40")), ("spend", "40"))
        self.assertEqual(self.after(record("-12.50")), ("spend", "-12.50"))
        self.assertEqual(self.after(record("0")), ("spend", "0"))

    def test_money_put_into_a_list_stays_a_transfer(self):
        self.assertEqual(self.after(record("70", direction="transfer")), ("transfer", "70"))

    def test_a_refund_outside_a_list_keeps_its_minus(self):
        self.assertEqual(self.after(record("-5", category="daily")), ("spend", "-5"))

    def test_kept_currency_leaves_the_list_as_a_withdrawal_and_not_as_spending(self):
        self.assertEqual(self.after(record("100", tags=("ZZ-Crypto",))), ("transfer", "-100"))
        self.assertEqual(self.after(record("-100", tags=("ZZ-exchange",))), ("transfer", "100"))
        self.assertEqual(self.after(record("9", category="daily", tags=("ZZ-crypto",))), ("transfer", "-9"))

    def test_currency_bought_to_pay_someone_stays_spending(self):
        self.assertEqual(self.after(record("100", category="pot:ZZ-Rent-list +", tags=("ZZ-exchange",))), ("spend", "100"))
        self.assertEqual(self.after(record("100", tags=("ZZ-exchange", "ZZ-debt"))), ("spend", "100"))
        self.assertEqual(self.after(record("8", category="daily", label="ZZ-Report(8)", tags=("ZZ-crypto",))), ("spend", "8"))

    def test_income_planned_and_savings_rows_are_left_alone(self):
        for direction, category in (("income", "income"), ("planned", "planned"), ("transfer", "savings:USD"), ("carry_over", "pot:ZZ-pot")):
            self.assertEqual(self.after(record("-6", direction, category, tags=("ZZ-exchange",))), (direction, "-6"))

    def test_a_bill_or_a_daily_row_that_puts_money_aside_is_a_transfer(self):
        self.assertEqual(self.after(record("30", category="mandatory", label=" ZZ-Aside + ")), ("transfer", "30"))
        self.assertEqual(self.after(record("30", category="daily", label="ZZ-aside(30)")), ("transfer", "30"))
        self.assertEqual(self.after(record("30", category="mandatory", label="ZZ-aside (gave it away)")), ("spend", "30"))
        self.assertEqual(self.after(record("30", label="ZZ-aside")), ("spend", "30"))

    def test_a_bill_that_pays_into_a_list_of_another_name_is_a_transfer_in_that_cell_only(self):
        self.assertEqual(self.after(record("30", category="mandatory", span="D7:E7")), ("transfer", "30"))
        self.assertEqual(self.after(record("30", category="mandatory", span="D8:E8")), ("spend", "30"))

    def test_money_moved_to_another_list_leaves_one_and_enters_the_other(self):
        self.assertEqual(self.after(record("30", span="G7:H7")), ("transfer", "-30"))
        self.assertEqual(self.after(record("30", span="D7:E7")), ("transfer", "30"))
        self.assertEqual(self.after(record("30", span="G8:H8")), ("spend", "30"))

    def test_a_purchase_written_with_the_wrong_sign_is_spending(self):
        self.assertEqual(self.after(record("12", direction="transfer", span="A4:B4")), ("spend", "12"))
        self.assertEqual(self.after(record("12", direction="transfer", span="A4:B4", tags=("ZZ-exchange",))), ("transfer", "-12"))

    def test_a_payment_from_savings_is_spending_in_that_cell_only(self):
        paid = record("-900", direction="transfer", category="savings:USD", tags=("ZZ-party",), span="J7:K7")
        count = list_flows.apply([paid], RULES)
        self.assertEqual((paid["direction"], paid["amount"]), ("spend", "900"))
        self.assertEqual((paid["category"], paid["tags"]), ("savings:USD", ["pot", "ZZ-party"]))
        self.assertEqual(count, list_flows.FlowCount(purchases=0, moves=0, put_aside=0, from_savings=1))
        self.assertIn("1 payments from savings", list_flows.summary_line(count))

        self.assertEqual(list_flows.apply([paid], RULES).from_savings, 0)
        self.assertEqual((paid["direction"], paid["amount"]), ("spend", "900"))
        self.assertEqual(self.after(record("-900", "transfer", "savings:USD", span="J8:K8")), ("transfer", "-900"))

    def test_money_put_into_savings_is_no_payment_even_in_a_named_cell(self):
        item = record("900", direction="transfer", category="savings:USD", span="J7:K7")
        self.assertEqual(list_flows.apply([item], RULES).from_savings, 0)
        self.assertEqual((item["direction"], item["amount"]), ("transfer", "900"))
        self.assertEqual(self.after(record("-900", "transfer", span="J7:K7")), ("transfer", "-900"))

    def test_counts_what_it_changed_and_a_second_run_changes_nothing(self):
        items = [record("1", direction="transfer", span="A4:B4"), record("2"), record("3", tags=("ZZ-exchange",)), record("4", category="mandatory", label="ZZ-aside")]
        self.assertEqual(list_flows.apply(items, RULES), list_flows.FlowCount(purchases=1, moves=1, put_aside=1))
        self.assertEqual(list_flows.apply(items, RULES), list_flows.FlowCount(purchases=0, moves=0, put_aside=0))

    def test_a_missing_rule_file_changes_nothing_and_says_so(self):
        root = fixtures.temp_dir(self)
        item = record("1", tags=("ZZ-exchange",))
        self.assertIsNone(list_flows.apply_file([item], root))
        self.assertEqual((item["direction"], item["amount"]), ("spend", "1"))
        self.assertIn("not applied", list_flows.summary_line(None))

    def test_reads_the_rules_and_refuses_a_cell_that_no_record_has(self):
        root = fixtures.temp_dir(self)
        raw = {"put_aside": ["ZZ-Aside +"], "move_labels": ["ZZ-Exchange"], "paying_lists": [], "spending_texts": [],
               "wrong_sign": [["2020/January.xlsx", "ZZ-pots", "A4:B4", "5"]], "put_aside_cells": [], "moved_cells": [], "spent_cells": []}
        (root / list_flows.RULES_FILE).write_text(json.dumps(raw), encoding="utf-8")
        items = [record("5", direction="transfer", span="A4:B4"), record("6", category="mandatory", label="ZZ-aside")]
        self.assertEqual(list_flows.apply_file(items, root), list_flows.FlowCount(purchases=1, moves=0, put_aside=1))
        with self.assertRaisesRegex(ValueError, "1 cell"):
            list_flows.apply_file([record("6")], root)

    def cell_rules(self, *cells, spent=()):
        root = fixtures.temp_dir(self)
        raw = {"put_aside": [], "move_labels": [], "paying_lists": [], "spending_texts": [],
               "wrong_sign": [], "put_aside_cells": [], "moved_cells": [list(cell) for cell in cells],
               "spent_cells": [list(cell) for cell in spent]}
        (root / list_flows.RULES_FILE).write_text(json.dumps(raw), encoding="utf-8")
        return root

    def test_refuses_a_cell_that_a_shifted_row_gave_to_another_purchase(self):
        root = self.cell_rules(("2020/January.xlsx", "ZZ-pots", "G7:H7", "30.00"))
        self.assertEqual(list_flows.apply_file([record("30", span="G7:H7")], root).moves, 1)
        self.assertEqual(list_flows.apply_file([record("-30", span="G7:H7")], root).moves, 1)

        shifted = record("41", span="G7:H7")
        with self.assertRaisesRegex(ValueError, "another amount: 2020/January.xlsx G7:H7") as raised:
            list_flows.apply_file([shifted, record("30", span="G8:H8")], root)
        self.assertEqual((shifted["direction"], shifted["amount"]), ("spend", "41"))
        self.assertNotIn("ZZ-pots", str(raised.exception))

    def test_refuses_a_payment_from_savings_that_a_shifted_row_moved(self):
        root = self.cell_rules(spent=[("2020/January.xlsx", "ZZ-pots", "J7:K7", "900")])
        paid = record("-900", direction="transfer", category="savings:USD", span="J7:K7")
        self.assertEqual(list_flows.apply_file([paid], root).from_savings, 1)

        shifted = record("-50", direction="transfer", category="savings:USD", span="J7:K7")
        with self.assertRaisesRegex(ValueError, "another amount: 2020/January.xlsx J7:K7"):
            list_flows.apply_file([shifted], root)
        self.assertEqual((shifted["direction"], shifted["amount"]), ("transfer", "-50"))

    def test_refuses_a_cell_rule_with_no_amount_until_the_command_adds_it(self):
        root = self.cell_rules(("2020/January.xlsx", "ZZ-pots", "G7:H7"), ("2020/January.xlsx", "ZZ-pots", "G9:H9", "8"))
        with self.assertRaisesRegex(ValueError, "1 cell rule"):
            list_flows.apply_file([record("30", span="G7:H7"), record("8", span="G9:H9")], root)

        applied = [record("-30", direction="transfer", span="G7:H7"), record("9", span="G9:H9")]
        self.assertEqual(list_flows.add_amounts(root, applied), 1)

        raw = json.loads((root / list_flows.RULES_FILE).read_text(encoding="utf-8"))
        self.assertEqual([cell[3] for cell in raw["moved_cells"]], ["30", "8"])
        self.assertEqual(list_flows.apply_file([record("30", span="G7:H7"), record("8", span="G9:H9")], root).moves, 2)


class ListNameTests(unittest.TestCase):
    def direction_of(self, label):
        root = fixtures.temp_dir(self)
        path = root / "sheets" / "2020" / "January.xlsx"
        fixtures.build_new_family_workbook(path)
        fixtures.set_cell(path, "D5", label)
        inventory.build_inventory(root / "sheets", root / "inventory")
        found = extract.extract(root / "inventory", {"2020/January.xlsx": "L13"}, fixtures.TEST_LABELS)
        return next(r["direction"] for r in found.records if r["source"]["range"] == "D5:E5")

    def test_a_bill_marked_paid_with_a_plus_still_names_its_list(self):
        self.assertEqual(self.direction_of("ZZ-flat+"), "transfer")
        self.assertEqual(self.direction_of(" zz-Flat + "), "transfer")

    def test_a_marked_funding_or_savings_bill_is_a_transfer(self):
        self.assertEqual(self.direction_of("ZZ-funding +"), "transfer")
        self.assertEqual(self.direction_of("ZZ-saved+"), "transfer")

    def test_a_bill_that_only_starts_like_a_list_is_spending(self):
        self.assertEqual(self.direction_of("ZZ-flat repair+"), "spend")


class SignedListTests(unittest.TestCase):
    def extracted(self, builder, group, change=None):
        root = fixtures.temp_dir(self)
        path = root / "sheets" / "2020" / "January.xlsx"
        builder(path)
        if change:
            change(path)
        inventory.build_inventory(root / "sheets", root / "inventory")
        return extract.extract(root / "inventory", {"2020/January.xlsx": group}, fixtures.TEST_LABELS)

    def amounts(self, found, category):
        return [(r["direction"], r["amount"]) for r in found.records if r["category"] == category]

    def test_a_purchase_with_a_minus_in_a_signed_list_is_spending_with_a_plus(self):
        found = self.extracted(fixtures.build_month_sheet_blocks_workbook, "L01")
        self.assertEqual(self.amounts(found, "pot"), [("transfer", "3"), ("spend", "2"), ("spend", "1")])
        mismatches = [u["source"]["range"] for u in found.unknowns if "previous balance" in u["seen"]]
        self.assertEqual(mismatches, ["D26:E26"])

    def test_money_back_in_a_list_that_holds_only_purchases_keeps_its_minus(self):
        def refund(path):
            workbook = load_workbook(path)
            workbook["ZZ-pot-sheet"]["C5"] = -50
            workbook.save(path)

        found = self.extracted(fixtures.build_new_family_workbook, "L13", refund)
        self.assertEqual(self.amounts(found, "pot:ZZ-flat"), [("spend", "-50")])


if __name__ == "__main__":
    unittest.main()
