import io
import json
import unittest
from contextlib import redirect_stdout
from unittest import mock

from tools.sheets import extract, inventory, split_items
from tools.sheets.tests import fixtures

SOURCE = {"file": "ZZ-2026/ZZ-march.xlsx", "sheet": "ZZ-sheet", "range": "G2:I2"}


def row(text, amount, category="daily", record_id="ZZ-row"):
    return {"id": record_id, "date": "2026-03-02", "period_start": "2026-03-01", "period_end": "2026-03-31",
            "amount": amount, "currency": "UAH", "direction": "spend", "label": text,
            "category": category, "tags": [category], "source": dict(SOURCE)}


def flag(record_id="ZZ-row"):
    return {"source": dict(SOURCE), "seen": "ZZ-seen", "unclear": "ZZ-unclear", "record_id": record_id}


class SplitItemsTests(unittest.TestCase):
    def split(self, records, unknowns=()):
        return split_items.split_rows(records, list(unknowns), extract.record_id)

    def test_a_row_whose_items_add_up_becomes_one_record_per_item(self):
        result = self.split([row("ZZ-a(50), ZZ-b(1100)", "1150")])

        self.assertEqual([(r["label"], r["amount"], r["source"]["item"]) for r in result.records],
                         [("ZZ-a(50)", "50", 1), ("ZZ-b(1100)", "1100", 2)])
        self.assertEqual([r["id"] for r in result.records],
                         [extract.record_id(SOURCE["file"], SOURCE["sheet"], "G2:I2#1"),
                          extract.record_id(SOURCE["file"], SOURCE["sheet"], "G2:I2#2")])
        self.assertEqual(result.count, split_items.SplitCount(rows=1, items=2, kept_whole=0))

    def test_an_item_keeps_every_other_field_of_its_row(self):
        original = row("ZZ-a(50); ZZ-b(1100)", "1150", category="mandatory")

        item = self.split([original]).records[0]

        for key in ("date", "period_start", "period_end", "currency", "direction", "category", "tags"):
            self.assertEqual(item[key], original[key], key)
        self.assertEqual({k: v for k, v in item["source"].items() if k != "item"}, SOURCE)

    def test_a_split_item_keeps_its_row_text(self):
        result = self.split([row("ZZ-a(50), ZZ-b(1100)", "1150", record_id="ZZ-split"),
                             row("ZZ-c(5), ZZ-d(6)", "12", record_id="ZZ-kept"),
                             row("ZZ-whole", "7", record_id="ZZ-whole")])

        self.assertEqual([r["row_label"] for r in result.records[:2]], ["ZZ-a(50), ZZ-b(1100)"] * 2)
        self.assertEqual([("row_label" in r) for r in result.records[2:]], [False, False])

    def test_a_row_whose_items_do_not_add_up_stays_whole_and_is_flagged(self):
        original = row("ZZ-a(50), ZZ-b(1100)", "1149")

        result = self.split([original])

        self.assertEqual(result.records, [original])
        self.assertEqual(result.count, split_items.SplitCount(rows=0, items=0, kept_whole=1))
        self.assertEqual([(u["record_id"], u["seen"]) for u in result.unknowns],
                         [("ZZ-row", split_items.KEPT_WHOLE)])

    def test_a_part_with_no_amount_keeps_the_row_whole(self):
        result = self.split([row("ZZ-a(50), ZZ-b, ZZ-c(100)", "150")])

        self.assertEqual(len(result.records), 1)
        self.assertEqual(result.count.kept_whole, 1)

    def test_a_comma_decimal_inside_the_brackets_is_one_amount(self):
        result = self.split([row("ZZ-a(12,5), ZZ-b(7,5)", "20")])

        self.assertEqual([r["amount"] for r in result.records], ["12.5", "7.5"])

    def test_a_row_with_one_item_or_no_text_is_left_alone(self):
        records = [row("ZZ-a(50)", "50"), row(None, "50", record_id="ZZ-none")]

        result = self.split(records)

        self.assertEqual(result.records, records)
        self.assertEqual(result.count, split_items.SplitCount(rows=0, items=0, kept_whole=0))

    def test_a_row_outside_the_daily_and_mandatory_blocks_is_never_split(self):
        original = row("ZZ-a(50), ZZ-b(1100)", "1150", category="planned")

        result = self.split([original])

        self.assertEqual(result.records, [original])
        self.assertEqual(result.unknowns, [])

    def test_a_flag_on_a_split_row_is_copied_to_each_item(self):
        result = self.split([row("ZZ-a(50), ZZ-b(1100)", "1150")], [flag(), flag("ZZ-other")])

        item_ids = [r["id"] for r in result.records]
        self.assertEqual([(u["record_id"], u["source"].get("item")) for u in result.unknowns],
                         [(item_ids[0], 1), (item_ids[1], 2), ("ZZ-other", None)])

    def test_the_input_lists_are_not_changed(self):
        records = [row("ZZ-a(50), ZZ-b(1100)", "1150")]
        unknowns = [flag()]

        self.split(records, unknowns)

        self.assertEqual(records, [row("ZZ-a(50), ZZ-b(1100)", "1150")])
        self.assertEqual(unknowns, [flag()])

    def test_summary_line_gives_the_counts(self):
        self.assertEqual(split_items.summary_line(split_items.SplitCount(rows=2, items=5, kept_whole=1)),
                         "split items: 2 rows into 5 records; 1 many-item rows kept whole (items do not add up)")

    def test_extract_main_writes_the_split_records(self):
        folder = fixtures.temp_dir(self)
        (folder / "layouts.json").write_text(json.dumps({"groups": []}), encoding="utf-8")
        (folder / extract.LABELS_FILE).write_text("{}", encoding="utf-8")
        extraction = extract.Extraction(records=[row("ZZ-a(50), ZZ-b(1100)", "1150")], unknowns=[flag()])
        output = io.StringIO()

        with mock.patch.object(extract, "ANALYSIS_DIR", folder), \
                mock.patch.multiple(inventory, SHEETS_ROOT=folder / "sheets", INVENTORY_DIR=folder / "inventory"), \
                mock.patch.object(extract, "extract", return_value=extraction), redirect_stdout(output):
            extract.main(["--without-rules"])

        written = [json.loads(line) for line in (folder / "records.jsonl").read_text(encoding="utf-8").splitlines()]
        flags = [json.loads(line) for line in (folder / "unknowns.jsonl").read_text(encoding="utf-8").splitlines()]
        self.assertEqual([r["amount"] for r in written], ["50", "1100"])
        self.assertEqual(sorted(u["record_id"] for u in flags), sorted(r["id"] for r in written))
        self.assertIn("split items: 1 rows into 2 records", output.getvalue())


if __name__ == "__main__":
    unittest.main()
