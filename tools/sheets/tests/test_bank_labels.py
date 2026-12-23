import json
import unittest

from tools.sheets import bank_labels
from tools.sheets.tests import fixtures

RULE = "code: 5411"


def record(record_id="r1", amount="43.21", day="2025-03-10", note="ZZ-text", tags=("ZZ-Kin",), sheet="ZZ-daily"):
    return {"id": record_id, "date": day, "amount": amount, "label": note, "tags": list(tags),
            "source": {"file": "2025/March.xlsx", "sheet": sheet, "range": record_id}}


def entry(amount="43.21", day="2025-03-10", note="ZZ-text", label="ZZ-Food", sheet="ZZ-daily"):
    return {"file": "2025/March.xlsx", "sheet": sheet, "day": day, "amount": amount, "note": note,
            "labels": [{"label": label, "rule": RULE}]}


class BankLabelTests(unittest.TestCase):
    def setUp(self):
        self.folder = fixtures.temp_dir(self)

    def apply(self, records, entries):
        (self.folder / bank_labels.LABELS_FILE).write_text(json.dumps(entries), encoding="utf-8")
        return bank_labels.apply_file(records, self.folder)

    def test_a_label_is_added_beside_the_present_one_with_its_rule(self):
        item = record()
        count = self.apply([item], {"r1": entry()})
        self.assertEqual(item["tags"], ["ZZ-Kin", "ZZ-Food"])
        self.assertEqual(item["bank_labels"], [{"label": "ZZ-Food", "rule": RULE}])
        self.assertEqual((count.labels, count.records, count.unfit), (1, 1, 0))

    def test_another_amount_day_note_or_sheet_changes_nothing_and_is_counted(self):
        others = ({"amount": "43.22"}, {"day": "2025-03-11"}, {"note": "ZZ-other"}, {"sheet": "ZZ-else"})
        for other in others:
            item = record()
            count = self.apply([item], {"r1": entry(**other)})
            self.assertEqual((item["tags"], count.unfit), (["ZZ-Kin"], 1))
            self.assertNotIn("bank_labels", item)

    def test_a_record_that_moved_to_another_row_still_gets_its_label(self):
        new_neighbour, moved = record("r1", amount="7", note="ZZ-new"), record("r2")
        self.apply([new_neighbour, moved], {"r1": entry()})
        self.assertEqual((new_neighbour["tags"], moved["tags"]), (["ZZ-Kin"], ["ZZ-Kin", "ZZ-Food"]))

    def test_two_equal_records_get_nothing(self):
        items = [record("r1"), record("r2")]
        count = self.apply(items, {"r1": entry()})
        self.assertEqual(([item["tags"] for item in items], count.unfit), ([["ZZ-Kin"], ["ZZ-Kin"]], 1))

    def test_a_label_in_another_case_is_not_added_again(self):
        item = record(tags=("zz-food",))
        count = self.apply([item], {"r1": entry()})
        self.assertEqual((item["tags"], count.labels), (["zz-food"], 0))
        self.assertNotIn("bank_labels", item)

    def test_no_file_changes_nothing_and_says_so(self):
        item = record()
        count = bank_labels.apply_file([item], self.folder)
        self.assertEqual((count, item["tags"]), (None, ["ZZ-Kin"]))
        self.assertIn("not applied", bank_labels.summary_line(count))

    def test_the_summary_says_what_to_do_with_an_entry_that_fits_no_record(self):
        fits, unfit = self.apply([record()], {"r1": entry()}), self.apply([record()], {"r1": entry(amount="1")})
        self.assertNotIn("run", bank_labels.summary_line(fits))
        self.assertIn("run tools.bank.compare, then extract again", bank_labels.summary_line(unfit))


if __name__ == "__main__":
    unittest.main()
