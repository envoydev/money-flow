import io
import shutil
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from tools.sheets import inventory, sources, xlsx_raw
from tools.sheets.tests import fixtures


class PrivateRootTests(unittest.TestCase):
    def test_defaults_to_the_private_folder_of_the_project(self):
        self.assertEqual(inventory.private_root({}), inventory.PROJECT_ROOT / "private")

    def test_an_empty_setting_keeps_the_default(self):
        self.assertEqual(inventory.private_root({"MONEY_FLOW_PRIVATE": ""}), inventory.PROJECT_ROOT / "private")

    def test_reads_the_folder_from_money_flow_private(self):
        self.assertEqual(inventory.private_root({"MONEY_FLOW_PRIVATE": "/zz/private"}), Path("/zz/private"))

    def test_expands_the_home_folder(self):
        self.assertEqual(inventory.private_root({"MONEY_FLOW_PRIVATE": "~/zz"}), Path.home() / "zz")


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.root = fixtures.temp_dir(self)
        self.sheets = self.root / "sheets"
        self.out = self.root / "out"

    def run_inventory(self):
        return inventory.build_inventory(self.sheets, self.out)

    def cell(self, report, file, sheet, coordinate):
        return report.workbooks[file]["sheets"][sheet]["cells"][coordinate]

    def test_records_a_hidden_sheet_a_merged_range_and_a_formula_with_its_cached_value(self):
        fixtures.build_feature_workbook(self.sheets / "2020" / "01.xlsx")

        report = self.run_inventory()

        workbook = report.workbooks["2020/01.xlsx"]
        self.assertEqual(workbook["sheets"]["ZZ-hidden"]["state"], "hidden")
        self.assertEqual(workbook["sheets"]["ZZ-main"]["merged"], ["C1:D1"])
        cell = self.cell(report, "2020/01.xlsx", "ZZ-main", "A3")
        self.assertEqual(cell["formula"], "=SUM(A2:B2)")
        self.assertEqual(cell["cached"], "5")
        self.assertNotIn("cached_value", cell)

    def test_keeps_the_stored_number_text_beside_the_float(self):
        fixtures.build_feature_workbook(self.sheets / "2020" / "01.xlsx")

        report = self.run_inventory()

        cell = self.cell(report, "2020/01.xlsx", "ZZ-main", "A2")
        self.assertEqual(cell["raw"], "0.1")

    def test_fails_when_the_raw_xml_holds_a_cell_openpyxl_did_not_report(self):
        fixtures.build_feature_workbook(self.sheets / "2020" / "01.xlsx")
        real = inventory._openpyxl_cells

        def drop_one(sheet):
            cells = real(sheet)
            return cells[1:] if sheet.title == "ZZ-main" else cells

        with mock.patch.object(inventory, "_openpyxl_cells", side_effect=drop_one):
            with self.assertRaises(inventory.IncompleteInventoryError):
                self.run_inventory()

    def test_names_a_sheet_with_missing_cells_by_its_position(self):
        fixtures.build_feature_workbook(self.sheets / "2020" / "01.xlsx")
        real = inventory._openpyxl_cells
        errors = io.StringIO()

        with mock.patch.object(inventory, "_openpyxl_cells", side_effect=lambda sheet: real(sheet)[1:]), \
                mock.patch.multiple(inventory, SHEETS_ROOT=self.sheets, INVENTORY_DIR=self.out), \
                redirect_stdout(io.StringIO()), redirect_stderr(errors):
            self.assertEqual(inventory.main(), 1)

        self.assertIn("cell count differs: 2020/01.xlsx sheet 1", errors.getvalue())
        self.assertNotIn("ZZ-main", errors.getvalue())

    def test_fails_when_a_source_file_changes_during_the_run(self):
        target = fixtures.build_value_workbook(self.sheets / "2020" / "01.xlsx")
        real = inventory._load_workbook

        def load_then_touch(path):
            loaded = real(path)
            fixtures.build_value_workbook(target, value=2.5)
            return loaded

        with mock.patch.object(inventory, "_load_workbook", side_effect=load_then_touch):
            with self.assertRaises(inventory.SourceChangedError):
                self.run_inventory()

    def test_skips_ds_store_and_office_lock_files(self):
        fixtures.build_value_workbook(self.sheets / "2020" / "01.xlsx")
        (self.sheets / ".DS_Store").write_bytes(b"x")
        (self.sheets / "2020" / ".DS_Store").write_bytes(b"x")
        (self.sheets / "2020" / "~$01.xlsx").write_bytes(b"x")

        names = [source.relative for source in sources.list_sources(self.sheets)]

        self.assertEqual(names, ["2020/01.xlsx"])

    def test_reports_two_files_with_the_same_hash(self):
        first = fixtures.build_value_workbook(self.sheets / "2020" / "01.xlsx")
        shutil.copyfile(first, self.sheets / "2020" / "02.xlsx")
        fixtures.build_value_workbook(self.sheets / "2020" / "03.xlsx", value=9.5)

        duplicates = sources.find_duplicate_hashes(sources.list_sources(self.sheets))

        self.assertEqual(duplicates, [("2020/01.xlsx", "2020/02.xlsx")])

    def test_counts_a_style_only_cell_as_empty(self):
        path = fixtures.build_value_workbook(self.sheets / "2020" / "01.xlsx")
        fixtures.add_raw_cell(path, "xl/worksheets/sheet1.xml", '<row r="5"><c r="B5" s="0"/></row>')

        raw_sheets = xlsx_raw.read_raw_sheets(path)

        self.assertEqual(raw_sheets["Sheet"].non_empty_count, 1)


if __name__ == "__main__":
    unittest.main()
