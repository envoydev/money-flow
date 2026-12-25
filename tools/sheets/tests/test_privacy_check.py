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

    def test_watches_the_bare_name_of_a_list_and_of_an_item_with_a_bracket(self):
        base = fixtures.temp_dir(self)
        records = base / "records.jsonl"
        records.write_text(json.dumps({"label": "ZZ-coffee (120)+", "category": "pot:ZZ-скриня"}) + "\n"
                           + json.dumps({"label": "ZZ-tea(5), ZZ-bread (7)", "category": "savings:DOLLARS"}) + "\n"
                           + json.dumps({"label": "ZZ-fuel (ZZ-car)", "category": "pot:ZZ-box"}) + "\n"
                           + json.dumps({"label": "ab (3)", "category": "daily"}) + "\n"
                           + json.dumps({"label": "4.05 (ZZ-rate)", "category": "daily"}) + "\n", encoding="utf-8")

        self.assertEqual(privacy_check.bare_names([records]), {"ZZ-coffee", "ZZ-скриня", "ZZ-tea", "ZZ-bread", "ZZ-fuel", "ZZ-box"})

    def test_ascii_tool_vocabulary_outside_labels_is_not_watched(self):
        base = fixtures.temp_dir(self)
        records = base / "records.jsonl"
        records.write_text(json.dumps({"label": None, "category": "transfer", "tags": ["savings"],
                                       "source": {"sheet": "Summary", "file": "budget.xlsx"}}) + "\n", encoding="utf-8")

        self.assertEqual(privacy_check.private_labels([records]), set())

    def test_watches_the_texts_of_the_bank_but_not_the_tools_own_words(self):
        bank = fixtures.temp_dir(self)
        (bank / "monobank").mkdir()
        (bank / "monobank" / "month.json").write_text(json.dumps([
            {"id": "zzPayment1", "description": "ZZ-крамниця", "comment": "ZZ-note", "mcc": 5411, "currencyCode": 980},
            {"counterName": "ZZ-person", "counterIban": "ZZ00123", "description": "ab", "cashbackType": "UAHx"},
        ], ensure_ascii=False), encoding="utf-8")
        (bank / "to-add.json").write_text(json.dumps([
            {"note": "ZZ-bought", "labels": ["groceries"], "direction": "spend", "day": "2026-01-02", "newField": "ZZ-new"},
        ]), encoding="utf-8")

        self.assertEqual(privacy_check.bank_texts(bank), {
            "zzPayment1", "ZZ-крамниця", "ZZ-note", "ZZ-person", "ZZ00123", "ZZ-bought", "ZZ-new"})

    def test_does_not_watch_the_file_name_of_an_account(self):
        bank = fixtures.temp_dir(self)
        (bank / "client-info.json").write_text(json.dumps(
            {"jars": [{"fileName": "jar-1-980", "description": "ZZ-holiday"}]}), encoding="utf-8")

        self.assertEqual(privacy_check.bank_texts(bank), {"ZZ-holiday"})

    def test_has_no_bank_texts_without_a_bank_folder(self):
        self.assertEqual(privacy_check.bank_texts(fixtures.temp_dir(self) / "bank"), set())

    def test_watches_the_ukrainian_texts_and_names(self):
        translations = fixtures.temp_dir(self)
        (translations / "texts-uk.json").write_text(json.dumps([
            {"original": "ZZ-хлеб", "uk": " ZZ-хліб "}, {"original": "ab", "uk": "аб"},
        ], ensure_ascii=False), encoding="utf-8")
        (translations / "names-uk-2.tsv").write_text("category\tZZ-stored\tZZ-назва\n\nlabel\tZZ-other\tаб\n", encoding="utf-8")
        (translations / "kept.tsv").write_text("ZZ-kept\tZZ-reason\n", encoding="utf-8")

        self.assertEqual(privacy_check.translated_texts(translations), {"ZZ-хлеб", "ZZ-хліб", "ZZ-назва"})

    def test_has_no_ukrainian_texts_without_their_folder(self):
        self.assertEqual(privacy_check.translated_texts(fixtures.temp_dir(self) / "translations"), set())

    def test_finds_a_watched_text_in_the_middle_of_a_longer_word(self):
        (self.root / "notes.md").write_text("first\nxZZ-крамницяy\n", encoding="utf-8")

        self.assertEqual(self.scan(self.root, {"ZZ-крамниця", "ZZ-absent"}).hits, [("notes.md", 2)])

    def test_finds_a_bank_text_as_a_whole_word_only(self):
        (self.root / "code.md").write_text("ZZ-shops\nxZZ-shop\nat ZZ-shop.\nZZ-крамниця!\nZZ-крамницям\n", encoding="utf-8")

        found = privacy_check.scan(set(), self.root, [self.root / "code.md"], set(), whole_words={"ZZ-shop", "ZZ-крамниця"})

        self.assertEqual(found.hits, [("code.md", 3), ("code.md", 4)])

    def test_an_allowlisted_bank_text_is_not_reported(self):
        found = privacy_check.scan(set(), self.root, [self.root / "versions" / "v1.py"], {"ZZ-planted"}, whole_words={"ZZ-planted"})

        self.assertEqual(found.hits, [])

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
