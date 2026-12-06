import unittest

from tools.sheets import inventory, layouts
from tools.sheets.tests import fixtures

EIGHT_AMOUNTS = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]


class LayoutTests(unittest.TestCase):
    def setUp(self):
        self.root = fixtures.temp_dir(self)
        self.sheets = self.root / "sheets"
        self.inventory_dir = self.root / "inventory"
        self.out = self.root / "analysis"

    def build(self, **options):
        inventory.build_inventory(self.sheets, self.inventory_dir)
        return layouts.build_layouts(self.inventory_dir, self.out, **options)

    def test_puts_two_months_of_one_layout_in_one_version(self):
        fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        fixtures.build_month_workbook(self.sheets / "2020" / "02.xlsx", [9.5, 10.25, 11.0])

        versions = self.build().versions

        self.assertEqual(len(versions), 1)

    def test_splits_a_layout_with_an_inserted_column(self):
        fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        fixtures.build_month_workbook(self.sheets / "2020" / "02.xlsx", EIGHT_AMOUNTS, inserted_column=True)

        versions = self.build().versions

        self.assertEqual(len(versions), 2)

    def test_assigns_every_workbook_to_exactly_one_version(self):
        names = ["2020/01.xlsx", "2020/02.xlsx", "2021/01.xlsx"]
        for index, name in enumerate(names):
            fixtures.build_month_workbook(self.sheets / name, EIGHT_AMOUNTS, inserted_column=index == 2)

        result = self.build()

        all_files = [file for version in result.versions for file in version.files]
        self.assertEqual(sorted(all_files), sorted(names))

    def test_check_doc_reports_a_file_the_doc_never_names(self):
        fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        fixtures.build_month_workbook(self.sheets / "2020" / "02.xlsx", EIGHT_AMOUNTS)
        result = self.build()
        doc = self.root / "formats.md"
        doc.write_text(f"## {result.groups[0].id}\n\n- 2020/01.xlsx\n", encoding="utf-8")

        report = layouts.check_doc(self.out, doc)

        self.assertEqual(report.missing_files, ["2020/02.xlsx"])

    def test_masks_formula_numbers_and_moves_row_labels_to_the_candidates_file(self):
        fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)

        result = self.build()

        sample = result.samples["v01"]["ZZ-month"]
        self.assertEqual(sample["B10"]["formula"], "=SUM(B2:B9)*#")
        self.assertNotIn("A3", sample)
        self.assertIn(("v01", "ZZ-month", "A3"), result.candidates)
        self.assertEqual(sample["A1"]["text"], "ZZ-item")

    def test_groups_two_variants_that_differ_by_one_formula(self):
        fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        second = fixtures.build_month_workbook(self.sheets / "2020" / "02.xlsx", EIGHT_AMOUNTS)
        fixtures.add_formula_cell(second, "D20", "=B2*C2")

        result = self.build()

        self.assertEqual(len(result.versions), 2)
        self.assertEqual([group.variants for group in result.groups], [["v01", "v02"]])

    def test_ignores_month_names_in_references_and_number_only_formulas(self):
        first = fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        fixtures.add_formula_cell(first, "D20", "=January!B2")
        fixtures.add_formula_cell(first, "D21", "=100+250")
        second = fixtures.build_month_workbook(self.sheets / "2020" / "02.xlsx", EIGHT_AMOUNTS)
        fixtures.add_formula_cell(second, "D20", "=February!B2")

        versions = self.build().versions

        self.assertEqual(len(versions), 1)

    def test_writes_one_candidate_line_per_label_with_line_breaks_escaped(self):
        path = fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        fixtures.set_cell(path, "A3", "ZZ-two\nlines\tand tab")

        result = self.build()

        lines = (self.out / layouts.CANDIDATES_FILE).read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(lines), len(result.candidates))
        self.assertIn("v01\tZZ-month\tA3\tZZ-two\\nlines\\tand tab", lines)

    def test_shows_a_row_label_recurring_in_enough_variants_and_holds_back_the_rest(self):
        fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        fixtures.build_month_workbook(self.sheets / "2020" / "02.xlsx", EIGHT_AMOUNTS, inserted_column=True)
        fixtures.set_cell(self.sheets / "2020" / "02.xlsx", "A4", "ZZ-one-off")

        result = self.build(recurring_min_variants=2)

        self.assertEqual(result.samples["v01"]["ZZ-month"]["A3"], {"text": "ZZ-label-#", "row_label": True})
        self.assertNotIn(("v01", "ZZ-month", "A3"), result.candidates)
        self.assertIn(("v02", "ZZ-month", "A4"), result.candidates)
        approved = (self.out / layouts.APPROVED_FILE).read_text(encoding="utf-8")
        self.assertIn("ZZ-label-#\t2", approved)
        self.assertNotIn("ZZ-one-off", approved)

    def test_masks_numbers_written_as_text_in_samples(self):
        path = fixtures.build_month_workbook(self.sheets / "2020" / "01.xlsx", EIGHT_AMOUNTS)
        fixtures.set_cell(path, "D1", "6500(0) of 1,250.50")

        result = self.build()

        self.assertEqual(result.samples["v01"]["ZZ-month"]["D1"], {"text": "#(#) of #"})


if __name__ == "__main__":
    unittest.main()
