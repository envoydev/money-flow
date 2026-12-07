import io
import json
import unittest
from contextlib import redirect_stdout
from unittest import mock

from tools.sheets import daily_labels, extract
from tools.sheets.tests import fixtures

HEADER = "| Text in the sheet | Rows | Suggested labels | Your labels |"


def answer_file(rows, header=HEADER, names_rows=()):
    lines = ["# ZZ-title", "", "ZZ-intro line.", "", header, "|---|---|---|---|"]
    lines += [f"| {text} | 1 | {suggested} | {yours} |" for text, suggested, yours in rows]
    lines += ["", "## Names I could not identify", "", "| Name | Rows | What it is |", "|---|---|---|"]
    lines += [f"| {text} | 1 | {answer} |" for text, answer in names_rows]
    return "\n".join(lines) + "\n"


def daily(text, tags=None):
    return {"category": "daily", "label": text, "tags": tags if tags is not None else ["daily"]}


class DailyLabelTests(unittest.TestCase):
    def setUp(self):
        self.folder = fixtures.temp_dir(self)

    def write(self, rules=None, answers=None):
        (self.folder / daily_labels.RULES_FILE).write_text(json.dumps(rules or {}), encoding="utf-8")
        (self.folder / daily_labels.ANSWERS_FILE).write_text(answers or answer_file([]), encoding="utf-8")

    def load(self, rules=None, answers=None):
        self.write(rules, answers)
        return (daily_labels.load_rules(self.folder / daily_labels.RULES_FILE),
                daily_labels.load_answers(self.folder / daily_labels.ANSWERS_FILE))

    def labels(self, text, rules=None, answers=None):
        return daily_labels.labels_for(text, *self.load(rules, answers))

    def test_a_pattern_matches_inside_a_longer_text_whatever_the_case(self):
        self.assertEqual(self.labels("Paid ZZ-SHOP today", {"ZZ-food": ["zz-sho"]}), ("ZZ-food",))

    def test_a_text_with_a_newline_matches_its_one_line_answer_row(self):
        answers = answer_file([("ZZ-cafe corner", "", "ZZ-eat")])

        self.assertEqual(self.labels("ZZ-cafe\n  corner", answers=answers), ("ZZ-eat",))

    def test_your_labels_win_over_the_suggestion(self):
        answers = answer_file([("ZZ-text", "ZZ-suggested", "ZZ-mine")])

        self.assertEqual(self.labels("ZZ-text", answers=answers), ("ZZ-mine",))

    def test_a_blank_your_labels_cell_keeps_the_suggestion(self):
        answers = answer_file([("ZZ-text", "ZZ-suggested", "   ")])

        self.assertEqual(self.labels("ZZ-text", answers=answers), ("ZZ-suggested",))

    def test_empty_in_both_columns_gives_no_label(self):
        answers = answer_file([("ZZ-text", "", "")])

        self.assertEqual(self.labels("ZZ-text", answers=answers), ())

    def test_blank_comma_parts_are_dropped(self):
        answers = answer_file([("ZZ-text", "", "ZZ-b, , ZZ-a,")])

        self.assertEqual(self.labels("ZZ-text", answers=answers), ("ZZ-a", "ZZ-b"))

    def test_a_text_with_two_parts_gets_the_label_of_each(self):
        rules = {"ZZ-food": ["zz-bread"], "ZZ-car": ["zz-fuel"]}

        self.assertEqual(self.labels("ZZ-bread, ZZ-fuel", rules), ("ZZ-car", "ZZ-food"))

    def test_an_answer_row_replaces_the_rule_labels(self):
        rules = {"ZZ-food": ["zz-text"]}
        answers = answer_file([("ZZ-text", "", "ZZ-gift")])

        self.assertEqual(self.labels("ZZ-text", rules, answers), ("ZZ-gift",))

    def test_a_text_seen_twice_gets_the_union_of_its_rows(self):
        answers = answer_file([("ZZ-text", "", "ZZ-a"), ("zz-text", "", "ZZ-b")])

        self.assertEqual(self.labels("ZZ-text", answers=answers), ("ZZ-a", "ZZ-b"))

    def test_a_none_text_gets_no_label(self):
        self.assertEqual(self.labels(None, {"ZZ-food": ["zz"]}), ())

    def test_a_blank_pattern_labels_nothing(self):
        self.assertEqual(self.labels("ZZ-text", {"ZZ-all": ["  "]}), ())

    def test_a_rules_value_that_is_not_a_list_is_refused(self):
        self.write({"ZZ-food": "zz-bread"})

        with self.assertRaises(ValueError) as caught:
            daily_labels.load_rules(self.folder / daily_labels.RULES_FILE)
        self.assertIn("ZZ-food", str(caught.exception))

    def test_rows_in_the_names_section_are_ignored(self):
        answers = answer_file([], names_rows=[("ZZ-name", "ZZ-gift")])

        self.assertEqual(self.labels("ZZ-name", answers=answers), ())

    def test_columns_are_found_by_header_in_any_order(self):
        header = "| Your labels | Suggested labels | Rows | Text in the sheet |"
        answers = "\n".join([header, "|---|---|---|---|", "| ZZ-mine |  | 1 | ZZ-text |"]) + "\n"

        self.assertEqual(self.labels("ZZ-text", answers=answers), ("ZZ-mine",))

    def test_a_missing_header_is_refused(self):
        self.write(answers=answer_file([], header="| Text in the sheet | Rows | Suggested labels | Mine |"))

        with self.assertRaises(ValueError) as caught:
            daily_labels.load_answers(self.folder / daily_labels.ANSWERS_FILE)
        self.assertIn("Your labels", str(caught.exception))

    def test_a_row_with_missing_trailing_cells_reads_them_as_empty(self):
        answers = answer_file([("ZZ-ok", "", "ZZ-mine")]).replace("| ZZ-ok |", "| ZZ-short | 1 |\n| ZZ-ok |", 1)

        self.assertEqual(self.labels("ZZ-short", answers=answers), ())
        self.assertEqual(self.labels("ZZ-ok", answers=answers), ("ZZ-mine",))

    def test_a_row_without_its_closing_pipe_keeps_its_last_cell_whole(self):
        answers = answer_file([("ZZ-text", "", "ZZ-mine")]).replace("| ZZ-mine |", "| ZZ-mine")

        self.assertEqual(self.labels("ZZ-text", answers=answers), ("ZZ-mine",))

    def test_a_row_with_more_cells_than_the_header_is_refused_by_line(self):
        self.write(answers=answer_file([("ZZ-text", "", "ZZ-a | ZZ-b")]))

        with self.assertRaises(ValueError) as caught:
            daily_labels.load_answers(self.folder / daily_labels.ANSWERS_FILE)
        self.assertIn("line 7", str(caught.exception))

    def test_an_answer_file_with_no_table_is_refused(self):
        self.write(answers="# ZZ-title\n\nZZ-intro line.\n")

        with self.assertRaises(ValueError):
            daily_labels.load_answers(self.folder / daily_labels.ANSWERS_FILE)

    def test_apply_gives_each_daily_record_a_new_tags_list_and_counts_them(self):
        rules, answers = self.load({"ZZ-food": ["zz-bread"]}, answer_file([("ZZ-cafe", "", "ZZ-eat")]))
        shared = ["daily"]
        records = [daily("ZZ-bread", shared), daily("ZZ-cafe", shared), daily("ZZ-other", shared),
                   {"category": "income", "label": "ZZ-bread", "tags": []}]

        count = daily_labels.apply(records, rules, answers)

        self.assertEqual(count, daily_labels.DailyLabelCount(daily=3, labelled=2))
        self.assertEqual([r["tags"] for r in records],
                         [["daily", "ZZ-food"], ["daily", "ZZ-eat"], ["daily"], []])
        self.assertEqual(shared, ["daily"])

    def test_apply_files_changes_nothing_when_a_file_is_missing(self):
        for missing in (daily_labels.RULES_FILE, daily_labels.ANSWERS_FILE):
            with self.subTest(missing=missing):
                self.write({"ZZ-food": ["zz-bread"]}, answer_file([]))
                (self.folder / missing).unlink()
                records = [daily("ZZ-bread")]

                self.assertIsNone(daily_labels.apply_files(records, self.folder))
                self.assertEqual(records[0]["tags"], ["daily"])

    def test_summary_line_gives_the_counts_or_says_why_nothing_ran(self):
        self.assertEqual(daily_labels.summary_line(daily_labels.DailyLabelCount(daily=3, labelled=2)),
                         "daily labels: 2 of 3 daily records labelled")
        self.assertEqual(daily_labels.summary_line(None),
                         "daily labels: not applied - label-rules.json or daily-unlabelled.md is missing")

    def test_extract_main_writes_the_labels_and_prints_the_summary(self):
        self.write({"ZZ-food": ["zz-bread"]}, answer_file([]))
        (self.folder / "layouts.json").write_text(json.dumps({"groups": []}), encoding="utf-8")
        (self.folder / extract.LABELS_FILE).write_text("{}", encoding="utf-8")
        record = {**daily("ZZ-bread"), "amount": "1", "currency": "UAH", "direction": "spend",
                  "source": {"file": "ZZ-2026/ZZ-march.xlsx", "sheet": "ZZ-sheet", "range": "G2:I2"}}
        extraction = extract.Extraction(records=[record])
        output = io.StringIO()

        with mock.patch.object(extract, "ANALYSIS_DIR", self.folder), \
                mock.patch.object(extract, "extract", return_value=extraction), redirect_stdout(output):
            exit_code = extract.main()

        written = [json.loads(line) for line in (self.folder / "records.jsonl").read_text(encoding="utf-8").splitlines()]
        self.assertEqual(exit_code, 0)
        self.assertEqual(written[0]["tags"], ["daily", "ZZ-food"])
        self.assertIn("daily labels: 1 of 1 daily records labelled", output.getvalue())


if __name__ == "__main__":
    unittest.main()
