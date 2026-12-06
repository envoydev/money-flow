import json
import unittest

from tools.sheets import privacy_check
from tools.sheets.tests import fixtures


class PrivacyCheckTests(unittest.TestCase):
    def setUp(self):
        base = fixtures.temp_dir(self)
        self.root = base / "tree"
        (self.root / "versions").mkdir(parents=True)
        (self.root / ".venv").mkdir()
        (self.root / "versions" / "v1.py").write_text("x = 'ZZ-planted here'\n", encoding="utf-8")
        (self.root / ".venv" / "x.py").write_text("ZZ-planted\n", encoding="utf-8")
        self.records = base / "records.jsonl"
        self.records.write_text(json.dumps({"label": "  ZZ-planted "}) + "\n" + json.dumps({"label": "ab"}) + "\n", encoding="utf-8")

    def test_reports_a_planted_label_and_skips_venv(self):
        hits = privacy_check.find_hits(privacy_check.private_labels([self.records]), [self.root], allowlist=set())

        self.assertEqual(hits, [("versions/v1.py", 1)])

    def test_an_allowlisted_label_is_not_reported(self):
        hits = privacy_check.find_hits(privacy_check.private_labels([self.records]), [self.root], allowlist={"ZZ-planted"})

        self.assertEqual(hits, [])


if __name__ == "__main__":
    unittest.main()
