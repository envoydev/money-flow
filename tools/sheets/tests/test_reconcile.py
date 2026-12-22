import json
import unittest
from decimal import Decimal

from tools.sheets import extract, inventory, reconcile
from tools.sheets.tests import fixtures


class ReconcileTests(unittest.TestCase):
    def setUp(self):
        self.root = fixtures.temp_dir(self)
        self.sheets = self.root / "sheets"
        self.inventory_dir = self.root / "inventory"

    def run_reconcile(self, *builds):
        for relative, amounts, cached, options in builds:
            fixtures.build_total_workbook(self.sheets / relative, amounts, cached, **options)
        inventory.build_inventory(self.sheets, self.inventory_dir)
        groups = {relative: "L05" for relative, *_ in builds}
        extraction = extract.extract(self.inventory_dir, groups, fixtures.TEST_LABELS)
        self.kinds = {cell: kind for classes in extraction.coverage.values() for cell, kind in classes.items()}
        return reconcile.reconcile(self.inventory_dir, self.sheets, extraction)

    def one(self, amounts, cached, **options):
        return self.run_reconcile(("2020/01.xlsx", amounts, cached, options)).files["2020/01.xlsx"]

    def test_passes_a_file_whose_records_sum_to_its_total(self):
        result = self.one([100, 50], "150")

        self.assertEqual(result.status, "pass")

    def test_fails_and_shows_the_difference_when_a_sum_is_off_by_one_cent(self):
        result = self.one([100, 50], "150.01")

        self.assertEqual(result.status, "fail")
        self.assertEqual([total.difference for total in result.totals], [Decimal("0.01")])

    def test_reports_no_total_for_a_file_without_one(self):
        result = self.one([100, 50], False)

        self.assertEqual(result.status, "no total")

    def test_marks_a_file_unverifiable_when_a_total_has_no_cached_value(self):
        result = self.one([100, 50], None)

        self.assertEqual(result.status, "unverifiable")

    def test_writes_each_file_status_and_its_failing_total_cells_to_reconciliation_json(self):
        result = self.run_reconcile(
            ("2020/01.xlsx", [100, 50], "150", {}),
            ("2020/02.xlsx", [100, 50], "150.01", {}),
        )
        out_dir = fixtures.temp_dir(self)

        reconcile.write_reports(result, out_dir)

        written = json.loads((out_dir / "reconciliation.json").read_text(encoding="utf-8"))
        by_file = {entry["file"]: entry for entry in written["files"]}
        self.assertEqual({k: v for k, v in by_file["2020/01.xlsx"].items() if k != "totals"},
                         {"file": "2020/01.xlsx", "status": "pass", "failing": []})
        failing = result.files["2020/02.xlsx"].totals[0]
        self.assertEqual({k: v for k, v in by_file["2020/02.xlsx"].items() if k != "totals"},
                         {"file": "2020/02.xlsx", "status": "fail", "failing": [f"{failing.sheet}!{failing.cell}"]})

    def written_totals(self, **options):
        result = self.run_reconcile(("2020/01.xlsx", [100, 50], "150", options))
        out_dir = fixtures.temp_dir(self)
        reconcile.write_reports(result, out_dir)
        written = json.loads((out_dir / "reconciliation.json").read_text(encoding="utf-8"))
        return {total["cell"]: total for total in written["files"][0]["totals"]}

    def test_writes_every_total_with_its_verdict_to_reconciliation_json(self):
        totals = self.written_totals(second=(30, "25"))

        self.assertEqual(totals["B5"], {"sheet": "Sheet1", "cell": "B5", "status": "pass", "cached": "150",
                                        "expected": "150", "difference": "0", "left_out": 0, "reason": ""})
        self.assertEqual(totals["E4"], {"sheet": "Sheet1", "cell": "E4", "status": "fail", "cached": "25",
                                        "expected": "30", "difference": "-5", "left_out": 0, "reason": ""})

    def test_writes_an_unverifiable_total_with_its_reason(self):
        totals = self.written_totals(second=(30, None))

        self.assertEqual(totals["E4"]["status"], "unverifiable")
        self.assertEqual(totals["E4"]["reason"], "no cached value")
        self.assertIsNone(totals["E4"]["expected"])

    def test_fails_a_file_when_one_of_two_totals_fails(self):
        result = self.one([100, 50], "150", second=(30, "31"))

        self.assertEqual(result.status, "fail")

    def test_passes_a_cached_total_with_float_noise(self):
        result = self.one([0.1, 0.2], "0.30000000000000004")

        self.assertEqual(result.status, "pass")

    def test_reports_two_files_with_equal_record_multisets(self):
        result = self.run_reconcile(("2020/01.xlsx", [100, 50], "150", {}), ("2020/02.xlsx", [100, 50], "150", {}))

        self.assertEqual(result.overlaps, [("2020/01.xlsx", "2020/02.xlsx")])

    def test_lists_a_non_empty_cell_no_mapping_covers(self):
        result = self.run_reconcile(("2020/01.xlsx", [100, 50], "150", {"stray": True}))

        self.assertEqual(result.unmapped, [("2020/01.xlsx", "Sheet1", "F9", "n")])

    def test_counts_texts_and_formulas_apart_from_the_cells_with_a_kind(self):
        result = self.run_reconcile(("2020/01.xlsx", [100, 50], "150", {"stray": True}))

        self.assertGreater(result.without_kind, 0)
        self.assertEqual(result.classified + result.without_kind + len(result.unmapped), result.raw_cells)
        self.assertEqual(result.classified, sum(kind != "unknown" for kind in self.kinds.values()))

    def test_counts_a_left_out_value_inside_a_nested_formula_for_every_total(self):
        cells = {"B3": {"type": "n", "raw": "5"}, "B4": {"type": "f", "formula": "=B3", "cached": "5"},
                 "B5": {"type": "f", "formula": "=SUM(B4)", "cached": "5"}, "B6": {"type": "f", "formula": "=SUM(B4)", "cached": "5"}}
        values = reconcile.FileValues("2020/01.xlsx", {"sheets": {"Sheet1": {"cells": cells}}}, extract.Extraction())

        first = reconcile.check_total(values, "Sheet1", "B5", cells["B5"])
        second = reconcile.check_total(values, "Sheet1", "B6", cells["B6"])

        self.assertEqual((first.excluded, second.excluded), (1, 1))

    def test_cannot_verify_a_total_that_rests_on_a_stored_number(self):
        cells = {"B4": {"type": "f", "formula": "=ZZUNKNOWN(1)", "cached": "5"},
                 "B5": {"type": "f", "formula": "=SUM(B4)", "cached": "5"}, "B6": {"type": "f", "formula": "=SUM(B4)", "cached": "5"},
                 "B7": {"type": "f", "formula": "=SUM(B4)", "cached": "6"}}
        values = reconcile.FileValues("2020/01.xlsx", {"sheets": {"Sheet1": {"cells": cells}}}, extract.Extraction())

        totals = [reconcile.check_total(values, "Sheet1", cell, cells[cell]) for cell in ("B5", "B6", "B7")]

        self.assertEqual([total.status for total in totals], ["unverifiable", "unverifiable", "fail"])
        self.assertIn("1 formula", totals[0].reason)

    def test_fails_on_a_duplicated_record_id(self):
        records = [{"id": "a"}, {"id": "a"}]

        with self.assertRaises(reconcile.DuplicateRecordError):
            reconcile.check_ids(records)


if __name__ == "__main__":
    unittest.main()
