import json
import subprocess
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

    def test_watches_non_ascii_categories_tags_sheets_files_and_block_texts(self):
        base = fixtures.temp_dir(self)
        records = base / "records.jsonl"
        records.write_text(json.dumps({"label": None, "category": "ZZ-катег", "tags": ["ZZ-мітка"],
                                       "source": {"sheet": "ZZ-аркуш", "file": "ZZ-файл.xlsx"}}) + "\n", encoding="utf-8")
        blocks = base / "block-labels.json"
        blocks.write_text(json.dumps({"v1:block": {"texts": ["ZZ-блок"]}}, ensure_ascii=False), encoding="utf-8")
        tree = base / "tree"
        tree.mkdir()
        for number, text in enumerate(["ZZ-катег", "ZZ-мітка", "ZZ-аркуш", "ZZ-файл", "ZZ-блок"]):
            (tree / f"f{number}.md").write_text(f"x {text} y\n", encoding="utf-8")

        labels = privacy_check.private_labels([records], block_labels=blocks)
        hits = privacy_check.find_hits(labels, [tree], allowlist=set())

        self.assertEqual(len(hits), 5)

    def test_ascii_tool_vocabulary_outside_labels_is_not_watched(self):
        base = fixtures.temp_dir(self)
        records = base / "records.jsonl"
        records.write_text(json.dumps({"label": None, "category": "transfer", "tags": ["savings"],
                                       "source": {"sheet": "Summary", "file": "budget.xlsx"}}) + "\n", encoding="utf-8")

        self.assertEqual(privacy_check.private_labels([records]), set())

    def test_lists_committable_files_and_leaves_ignored_ones_out(self):
        root = fixtures.temp_dir(self)
        subprocess.run(["git", "init", "-q", str(root)], check=True)
        (root / ".gitignore").write_text("private/\n", encoding="utf-8")
        (root / "private").mkdir()
        (root / "private" / "data.txt").write_text("ZZ-planted\n", encoding="utf-8")
        (root / "notes").mkdir()
        (root / "notes" / "plan.md").write_text("ZZ-planted\n", encoding="utf-8")

        listed = [path.relative_to(root).as_posix() for path in privacy_check.committable_files(root)]

        self.assertEqual(listed, [".gitignore", "notes/plan.md"])


if __name__ == "__main__":
    unittest.main()
