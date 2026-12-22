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
        (self.root / "versions" / "v1.py").write_text("x = 'ZZ-planted here'\n", encoding="utf-8")
        self.records = base / "records.jsonl"
        self.records.write_text(json.dumps({"label": "  ZZ-planted "}) + "\n" + json.dumps({"label": "ab"}) + "\n", encoding="utf-8")

    def scan(self, root, labels, allowlist=frozenset()):
        return privacy_check.scan(labels, root, sorted(path for path in root.rglob("*") if path.is_file()), allowlist)

    def test_reports_a_planted_label(self):
        found = self.scan(self.root, privacy_check.private_labels([self.records]))

        self.assertEqual(found.hits, [("versions/v1.py", 1)])

    def test_counts_a_picture_and_names_any_other_file_it_cannot_read(self):
        (self.root / "logo.PNG").write_bytes(b"\x89PNG\xff")
        (self.root / "old.csv").write_bytes("ZZ-\u043c\u0456\u0442\u043a\u0430".encode("cp1251"))

        found = self.scan(self.root, set())

        self.assertEqual((found.pictures, found.unread), (1, ["old.csv"]))

    def test_counts_the_texts_too_short_to_watch(self):
        self.assertEqual(privacy_check.short_texts([self.records]), {"ab"})

    def test_an_allowlisted_label_is_not_reported(self):
        found = self.scan(self.root, privacy_check.private_labels([self.records]), allowlist={"ZZ-planted"})

        self.assertEqual(found.hits, [])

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

        self.assertEqual(len(self.scan(tree, labels).hits), 5)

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
