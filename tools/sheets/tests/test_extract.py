import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

from tools.sheets import bank_labels, daily_labels, extract, inventory, layouts, list_flows, versions
from tools.sheets.tests import fixtures
from tools.sheets.tests.test_daily_labels import answer_file

RECORD_FIELDS = {"id", "date", "period_start", "period_end", "amount", "currency", "direction", "label", "category", "tags", "source"}


class ExtractTests(unittest.TestCase):
    def setUp(self):
        self.root = fixtures.temp_dir(self)
        self.sheets = self.root / "sheets"
        self.inventory_dir = self.root / "inventory"

    def run_extract(self, builder, relative="2020/January.xlsx", group="L05"):
        builder(self.sheets / relative)
        inventory.build_inventory(self.sheets, self.inventory_dir)
        return extract.extract(self.inventory_dir, {relative: group}, fixtures.TEST_LABELS)

    def ranges(self, items):
        return [(item["source"]["sheet"], item["source"]["range"]) for item in items]

    def test_extracts_every_record_of_an_old_family_month_with_its_source_range(self):
        result = self.run_extract(fixtures.build_old_family_workbook)

        self.assertEqual(self.ranges(result.records), [
            ("January", "G2:I2"), ("January", "A3:B3"), ("January", "D3:E3"), ("January", "A4:B4"),
            ("January", "D5:E5"), ("January", "A9:B9"), ("ZZ-pots", "A4:B4"), ("ZZ-pots", "D4:E4"),
        ])
        self.assertEqual([r["direction"] for r in result.records], ["spend", "income", "transfer", "carry_over", "transfer", "spend", "transfer", "spend"])

    def test_extracts_every_record_of_a_new_family_month_with_its_source_range(self):
        result = self.run_extract(fixtures.build_new_family_workbook, group="L13")

        self.assertEqual(self.ranges(result.records), [
            ("January", "A3:B3"), ("January", "A4:B4"), ("January", "D4:E4"), ("January", "D5:E5"),
            ("ZZ-plan-sheet", "A5:C5"), ("ZZ-plan-sheet", "E5:H5"), ("ZZ-plan-sheet", "J5:M5"), ("ZZ-plan-sheet", "E6:H6"),
            ("ZZ-pot-sheet", "A5:C5"), ("ZZ-savings", "A4:C4"), ("ZZ-savings", "G4:I4"),
        ])
        self.assertEqual([r["direction"] for r in result.records], [
            "income", "carry_over", "transfer", "spend", "spend", "spend", "spend", "planned", "spend", "transfer", "transfer",
        ])
        self.assertEqual([r["currency"] for r in result.records][-2:], ["UAH", "USD"])
        self.assertEqual(result.records[-1]["amount"], "-5")

    def test_puts_balance_snapshots_apart_from_records(self):
        old = self.run_extract(fixtures.build_old_family_workbook)
        new = extract.extract(self.inventory_dir, {"2020/January.xlsx": "L05"}, fixtures.TEST_LABELS)

        self.assertEqual(self.ranges(old.balances), [("January", "D9:E9"), ("ZZ-pots", "A5:B5")])
        self.assertEqual(self.ranges(new.balances), self.ranges(old.balances))

    def test_new_family_balances_carry_their_column_currency(self):
        result = self.run_extract(fixtures.build_new_family_workbook, group="L13")

        self.assertEqual([(b["source"]["range"], b["currency"]) for b in result.balances], [("D20:E20", "UAH"), ("A3:B3", "USD")])

    def test_reads_an_old_list_named_by_a_currency_in_that_currency(self):
        def build(path):
            fixtures.build_old_family_workbook(path)
            for coordinate, value in (("A1", " USD "), ("A3", "ZZ-carry"), ("B3", 100)):
                fixtures.set_sheet_cell(path, "ZZ-pots", coordinate, value)

        result = self.run_extract(build)

        lists = [(item["source"]["range"], item["currency"]) for item in result.records + result.balances if item["source"]["sheet"] == "ZZ-pots"]
        self.assertEqual(lists, [("A3:B3", "USD"), ("A4:B4", "USD"), ("D4:E4", "UAH"), ("A5:B5", "USD")])

    def test_routes_a_text_amount_an_error_and_a_stray_cell_to_unknowns_not_records(self):
        result = self.run_extract(fixtures.build_old_family_workbook)

        self.assertEqual(self.ranges(result.unknowns), [
            ("January", "G3:I3"), ("January", "D4:E4"), ("January", "Z50"), ("ZZ-pots", "A2:B2"), ("ZZ-pots", "D4:E4"),
        ])
        self.assertTrue(all("value" not in u and "amount" not in u for u in result.unknowns))
        exchange = result.unknowns[-1]
        self.assertEqual(exchange["record_id"], result.records[-1]["id"])

    def test_classifies_every_literal_cell_exactly_once(self):
        result = self.run_extract(fixtures.build_old_family_workbook)

        coverage = result.coverage["2020/January.xlsx"]
        self.assertEqual(coverage[("January", "E6")], "parameter")
        self.assertEqual(coverage[("January", "B10")], "total")
        self.assertEqual(coverage[("ZZ-pots", "E2")], "copy")
        self.assertEqual(coverage[("January", "B1")], "period")
        workbook = json.loads(inventory.workbook_file(self.inventory_dir, "2020/January.xlsx").read_text(encoding="utf-8"))
        literal = {(title, cell) for title, sheet in workbook["sheets"].items() for cell, found in sheet["cells"].items()
                   if found["type"] in extract.LITERAL_TYPES}
        self.assertEqual(literal - set(coverage), set())

    def test_refuses_a_second_kind_for_a_cell_without_the_title_of_its_sheet(self):
        workbook = {"sheets": {"ZZ-first": {"cells": {}}, "ZZ-second": {"cells": {}}}}
        context = extract.FileContext("2020/January.xlsx", workbook, extract.BlockTexts({}), extract.Extraction())
        context.classify(context.sheets[1], 2, 5, "record")

        with self.assertRaisesRegex(ValueError, "sheet 2, B5 classified twice: record and total") as refused:
            context.classify(context.sheets[1], 2, 5, "total")
        self.assertNotIn("ZZ-second", str(refused.exception))

    def test_writes_every_asked_field(self):
        result = self.run_extract(fixtures.build_old_family_workbook)

        self.assertTrue(all(set(record) == RECORD_FIELDS for record in result.records))

    def test_keeps_the_label_byte_for_byte(self):
        result = self.run_extract(fixtures.build_old_family_workbook)

        self.assertEqual(result.records[0]["label"], "  ZZ-taxi ")

    def test_writes_the_period_and_no_date_for_a_row_with_no_day(self):
        result = self.run_extract(fixtures.build_old_family_workbook)

        income = result.records[1]
        self.assertEqual((income["date"], income["period_start"], income["period_end"]), (None, "2020-01-05", "2020-02-04"))
        self.assertEqual(result.records[0]["date"], "2020-01-05")

    def test_lists_an_amount_typed_as_a_formula_and_no_formula_that_computes(self):
        def build(path):
            fixtures.build_old_family_workbook(path)
            for coordinate, formula in (("E10", "=250"), ("B4", "=100+250"), ("I2", "=(2.5-1)*3"), ("Z51", "=TODAY()"), ("Z52", "=E10*2"),
                                        ("Z53", '=SUM(INDIRECT(ADDRESS(3,COLUMN())&":"&ADDRESS(5,COLUMN())))')):
                fixtures.add_formula_cell(path, coordinate, formula)

        result = self.run_extract(build)

        typed = [u["source"]["range"] for u in result.unknowns if u["seen"] == "a number typed as a formula"]
        self.assertEqual(typed, ["I2", "B4", "E10"])
        self.assertEqual(result.coverage["2020/January.xlsx"][("January", "E10")], "unknown")

    def test_lists_a_savings_row_with_no_day(self):
        def build(path):
            fixtures.build_new_family_workbook(path)
            fixtures.set_sheet_cell(path, "ZZ-savings", "G4", None)

        result = self.run_extract(build, group="L13")

        undated = [u for u in result.unknowns if u["source"]["sheet"] == "ZZ-savings"]
        self.assertEqual([(u["source"]["range"], u["seen"]) for u in undated], [("G4:I4", "a savings row with no date")])
        self.assertEqual(undated[0]["record_id"], result.records[-1]["id"])

    def test_never_emits_two_records_from_one_cell(self):
        result = self.run_extract(fixtures.build_new_family_workbook, group="L13")

        ids = [record["id"] for record in result.records]
        self.assertEqual(len(ids), len(set(ids)))

    def test_a_template_file_yields_no_records(self):
        result = self.run_extract(fixtures.build_old_family_workbook, relative="Budget template.xlsx")

        self.assertEqual((result.records, result.balances, result.unknowns), ([], [], []))
        self.assertEqual(set(result.coverage["Budget template.xlsx"].values()), {"template"})

    def test_reads_inline_pots_an_apartment_block_and_headless_on_hand_rows(self):
        result = self.run_extract(fixtures.build_month_sheet_blocks_workbook, group="L01")

        self.assertEqual([(r["source"]["range"], r["direction"], r["category"]) for r in result.records], [
            ("A3:B3", "income", "income"), ("D3:E3", "transfer", "mandatory"), ("A21:B21", "spend", "apartment"), ("D23:E23", "transfer", "pot"),
            ("D25:E25", "spend", "pot"), ("D27:E27", "spend", "pot"),
        ])
        self.assertEqual([(b["source"]["range"], b["kind"], b["currency"]) for b in result.balances], [
            ("L2:M2", "on_hand", "UAH"), ("D20:E20", "on_hand", "USD"), ("D24:E24", "pot", "UAH"), ("D26:E26", "pot", "UAH"), ("D28:E28", "pot", "UAH"),
        ])
        self.assertEqual([(u["source"]["range"], u["seen"]) for u in result.unknowns], [
            ("D21:E21", "text in an amount cell"),
            ("D26:E26", "a pot balance that does not equal the previous balance plus the items"),
        ])

    def test_checks_each_of_two_pots_in_one_column_by_its_own_balances(self):
        def build(path):
            fixtures.build_month_sheet_blocks_workbook(path)
            for coordinate, value in (("D30", "ZZ-second-pot"), ("D31", "ZZ-balance"), ("E31", 50), ("D32", "ZZ-item4"), ("E32", 5),
                                      ("D33", "ZZ-balance"), ("E33", 56)):
                fixtures.set_sheet_cell(path, "January", coordinate, value)

        result = self.run_extract(build, group="L01")

        self.assertEqual([u["source"]["range"] for u in result.unknowns if u["seen"].startswith("a pot balance")], ["D26:E26", "D33:E33"])

    def test_marks_done_flags_of_empty_planned_rows(self):
        result = self.run_extract(fixtures.build_new_family_workbook, group="L13")

        self.assertEqual(result.coverage["2020/January.xlsx"][("ZZ-plan-sheet", "H7")], "flag")

    def test_groups_repeated_unknowns_into_one_markdown_row(self):
        result = self.run_extract(fixtures.build_old_family_workbook)
        result.unknowns.append(dict(result.unknowns[-1], source=dict(result.unknowns[-1]["source"], range="D9:E9")))

        extract.write_outputs(result, self.root)

        rows = [line for line in (self.root / "unknowns.md").read_text(encoding="utf-8").splitlines() if line.startswith("| ") and "ZZ-pots" in line]
        self.assertEqual(len(rows), 2)
        self.assertIn("| 2 | D4:E4, D9:E9 |", rows[-1])
        self.assertEqual(len((self.root / "unknowns.jsonl").read_text(encoding="utf-8").splitlines()), len(result.unknowns))

    def test_reads_a_headless_running_cash_ledger_by_its_arithmetic(self):
        result = self.run_extract(fixtures.build_cash_ledger_workbook, group="L01")

        self.assertEqual([(r["source"]["range"], r["direction"], r["amount"]) for r in result.records][1:], [
            ("A20:B20", "income", "10"), ("A22:B22", "spend", "3"), ("A24:B24", "spend", "1"), ("A26:B26", "income", "2"), ("A28:B28", "spend", "2"),
        ])
        self.assertEqual([b["source"]["range"] for b in result.balances], ["A21:B21", "A23:B23", "A25:B25", "A27:B27", "A29:B29"])
        self.assertEqual([(u["source"]["range"], u["seen"]) for u in result.unknowns],
                         [("A27:B27", "a ledger balance that does not equal the previous balance plus the movements")])

    def test_names_the_file_and_the_map_for_a_layout_without_a_family(self):
        with self.assertRaisesRegex(ValueError, r"2020/January\.xlsx.*L99.*GROUP_FAMILY"):
            self.run_extract(fixtures.build_old_family_workbook, group="L99")

    def outdated(self, grouped=None):
        if grouped is None:
            layouts.build_layouts(self.inventory_dir, self.root)
            grouped = json.loads((self.root / "layouts.json").read_text(encoding="utf-8"))["workbooks"]
        return extract.outdated_workbooks(self.sheets, self.inventory_dir, grouped)

    def test_names_a_workbook_that_the_last_inventory_does_not_hold_as_it_is_now(self):
        path = self.sheets / "2020" / "January.xlsx"
        fixtures.build_value_workbook(path)
        inventory.build_inventory(self.sheets, self.inventory_dir)
        self.assertEqual(self.outdated(), [])
        self.assertEqual(self.outdated(grouped={}), ["2020/January.xlsx"])

        fixtures.build_value_workbook(path, value=2.5)
        fixtures.build_value_workbook(self.sheets / "2020" / "February.xlsx")
        self.assertEqual(self.outdated(), ["2020/February.xlsx", "2020/January.xlsx"])

    def test_names_a_changed_workbook_that_was_inventoried_but_not_grouped_again(self):
        path = self.sheets / "2020" / "January.xlsx"
        fixtures.build_value_workbook(path)
        inventory.build_inventory(self.sheets, self.inventory_dir)
        layouts.build_layouts(self.inventory_dir, self.root)
        grouped = json.loads((self.root / "layouts.json").read_text(encoding="utf-8"))["workbooks"]
        self.assertEqual(self.outdated(grouped), [])

        fixtures.build_value_workbook(path, value=2.5)
        inventory.build_inventory(self.sheets, self.inventory_dir)
        self.assertEqual(self.outdated(grouped), ["2020/January.xlsx"])

    def test_main_stops_before_it_writes_when_a_workbook_is_newer_than_the_inventory(self):
        fixtures.build_value_workbook(self.sheets / "2020" / "January.xlsx")
        (self.root / "layouts.json").write_text(json.dumps({"groups": []}), encoding="utf-8")
        (self.root / extract.LABELS_FILE).write_text("{}", encoding="utf-8")
        errors = io.StringIO()

        with mock.patch.object(extract, "ANALYSIS_DIR", self.root), \
                mock.patch.multiple(inventory, SHEETS_ROOT=self.sheets, INVENTORY_DIR=self.inventory_dir), \
                mock.patch.object(extract, "extract", return_value=extract.Extraction()), redirect_stderr(errors):
            self.assertEqual(extract.main([]), 1)

        self.assertIn("run -m tools.sheets.inventory, then -m tools.sheets.layouts", errors.getvalue())
        self.assertIn("2020/January.xlsx", errors.getvalue())
        self.assertFalse((self.root / "records.jsonl").exists())

    def run_main(self, *arguments, missing=(), extraction=None, more_files=None):
        folder = fixtures.temp_dir(self)
        (folder / "layouts.json").write_text(json.dumps({"groups": []}), encoding="utf-8")
        (folder / extract.LABELS_FILE).write_text("{}", encoding="utf-8")
        flow_keys = ("put_aside", "move_labels", "paying_lists", "spending_texts", *list_flows.CELL_RULES)
        contents = {daily_labels.RULES_FILE: "{}", daily_labels.ANSWERS_FILE: answer_file([]),
                    list_flows.RULES_FILE: json.dumps({key: [] for key in flow_keys})}
        for name in contents.keys() - set(missing):
            (folder / name).write_text(contents[name], encoding="utf-8")
        for name, text in (more_files or {}).items():
            (folder / name).write_text(text, encoding="utf-8")
        errors = io.StringIO()
        with mock.patch.object(extract, "ANALYSIS_DIR", folder), \
                mock.patch.multiple(inventory, SHEETS_ROOT=folder / "sheets", INVENTORY_DIR=folder / "inventory"), \
                mock.patch.object(extract, "extract", return_value=extraction or extract.Extraction()), \
                redirect_stderr(errors), redirect_stdout(io.StringIO()):
            exit_code = extract.main(list(arguments))
        self.output = folder
        return exit_code, errors.getvalue(), (folder / "records.jsonl").exists()

    def test_main_stops_before_it_writes_when_a_rule_file_is_missing(self):
        for name in (daily_labels.RULES_FILE, daily_labels.ANSWERS_FILE, list_flows.RULES_FILE):
            with self.subTest(name):
                exit_code, errors, written = self.run_main(missing=[name])

                self.assertEqual(exit_code, 1)
                self.assertIn(name, errors)
                self.assertIn("--without-rules", errors)
                self.assertFalse(written)

    def test_main_runs_with_no_rule_file_when_it_is_told_to(self):
        every_file = (daily_labels.RULES_FILE, daily_labels.ANSWERS_FILE, list_flows.RULES_FILE)
        self.assertEqual(self.run_main("--without-rules", missing=every_file), (0, "", True))

    def test_main_adds_the_labels_of_the_bank(self):
        source = {"file": "2025/March.xlsx", "sheet": "ZZ-daily", "range": "A2:C2"}
        record = {"id": "r1", "date": "2025-03-10", "period_start": "2025-03-01", "period_end": "2025-03-31",
                  "amount": "43.21", "currency": "UAH", "direction": "spend", "category": "daily", "label": "ZZ-text",
                  "tags": ["ZZ-Kin"], "account": None, "source": source}
        entry = {"file": source["file"], "sheet": source["sheet"], "day": "2025-03-10", "amount": "43.21", "note": "ZZ-text",
                 "labels": [{"label": "ZZ-Food", "rule": "code: 5411"}]}
        files = {bank_labels.LABELS_FILE: json.dumps({"r1": entry})}

        self.assertEqual(self.run_main(extraction=extract.Extraction(records=[record]), more_files=files)[0], 0)
        written = json.loads((self.output / "records.jsonl").read_text(encoding="utf-8"))

        self.assertEqual(written["tags"], ["Everyday", "ZZ-Food"])

    def test_every_group_has_a_family(self):
        self.assertEqual(sorted(versions.GROUP_FAMILY), [f"L{n:02d}" for n in range(1, 15)])


if __name__ == "__main__":
    unittest.main()
