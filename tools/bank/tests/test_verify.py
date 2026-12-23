import io
import json
import unittest
from contextlib import redirect_stdout

from tools.bank import verify
from tools.sheets.tests import fixtures


def record(record_id="r1", bank=(), **fields):
    return {"id": record_id, "date": "2025-03-10", "amount": "43.21", "currency": "UAH", "direction": "spend",
            "category": "daily", "label": "ZZ-text", "tags": ["ZZ-Kin", *bank],
            "bank_labels": [{"label": label, "rule": "code: 5411"} for label in bank]} | fields


class VerifyTests(unittest.TestCase):
    def verify(self, before, after):
        folders = []
        for records in (before, after):
            folders.append(fixtures.temp_dir(self))
            (folders[-1] / "records.jsonl").write_text("\n".join(json.dumps(r) for r in records), encoding="utf-8")
        out = io.StringIO()
        with redirect_stdout(out):
            code = verify.run(*folders)
        return code, out.getvalue()

    def test_an_added_or_dropped_bank_label_is_counted_and_passes(self):
        code, out = self.verify([record(), record("r2", ("ZZ-Fuel",))], [record(bank=("ZZ-Food",)), record("r2")])
        self.assertEqual(code, 0)
        self.assertIn("bank labels added 1, bank labels dropped 1", out)
        self.assertNotIn("ZZ", out)

    def test_every_other_change_fails(self):
        changes = {
            "own labels removed 1": [record(tags=[])],
            "own labels added 1": [record(tags=["ZZ-Kin", "ZZ-New"])],
            "amounts changed 1": [record(amount="43.22")],
            "days changed 1": [record(date="2025-03-11")],
            "categories changed 1": [record(category="personal")],
            "other fields changed 1": [record(direction="transfer")],
            "records missing 1": [],
            "records new 1": [record(), record("r2")],
        }
        for expected, after in changes.items():
            code, out = self.verify([record()], after)
            self.assertEqual(code, 1, expected)
            self.assertIn(expected, out)


if __name__ == "__main__":
    unittest.main()
