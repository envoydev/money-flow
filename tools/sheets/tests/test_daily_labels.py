import io
import json
import unittest
from contextlib import redirect_stdout
from unittest import mock

from tools.sheets import daily_labels, extract, inventory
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
        records = [daily(text)]
        daily_labels.apply(records, *self.load(rules, answers))
        return tuple(records[0]["tags"][1:])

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

    def test_a_caret_pattern_matches_only_at_the_start_of_a_word(self):
        rules = {"ZZ-food": ["^roll"]}

        self.assertEqual(self.labels("ZZ-shop, Rolls", rules), ("ZZ-food",))
        self.assertEqual(self.labels("roll", rules), ("ZZ-food",))
        self.assertEqual(self.labels("trolleybus", rules), ())

    def test_a_caret_with_nothing_after_it_labels_nothing(self):
        self.assertEqual(self.labels("ZZ-text", {"ZZ-all": ["^", " ^ "]}), ())

    def test_a_rules_value_that_is_not_a_list_is_refused(self):
        self.write({"ZZ-taxi": ["zz-ride"], "ZZ-food": "zz-bread"})

        with self.assertRaises(ValueError) as caught:
            daily_labels.load_rules(self.folder / daily_labels.RULES_FILE)
        self.assertIn("entry 2", str(caught.exception))
        self.assertNotIn("ZZ-", str(caught.exception))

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

        self.assertEqual(count, daily_labels.DailyLabelCount(records=3, labelled=2, from_rule=1))
        self.assertEqual([r["tags"] for r in records],
                         [["daily", "ZZ-food"], ["daily", "ZZ-eat"], ["daily"], []])
        self.assertEqual(shared, ["daily"])

    def test_a_mandatory_record_gets_its_labels_after_its_category_tag(self):
        rules, answers = self.load({"ZZ-sport": ["zz-coach"]})
        records = [{"category": "mandatory", "label": "ZZ-coach+", "tags": ["mandatory"]}]

        daily_labels.apply(records, rules, answers)

        self.assertEqual(records[0]["tags"], ["mandatory", "ZZ-sport"])

    def test_an_item_with_an_amount_meets_the_answer_for_its_name(self):
        answers = answer_file([("ZZ-shop", "", "ZZ-food")])

        self.assertEqual(self.labels("ZZ-shop(210)", answers=answers), ("ZZ-food",))
        self.assertEqual(self.labels("ZZ-shop (210)", answers=answers), ("ZZ-food",))

    def test_an_answer_given_with_an_amount_still_meets_its_text(self):
        answers = answer_file([("ZZ-licence(1000)", "", "ZZ-papers")])

        self.assertEqual(self.labels("ZZ-licence(1000)", answers=answers), ("ZZ-papers",))

    def test_an_answer_wins_over_a_pattern_that_hits_inside_a_longer_word(self):
        rules = {"ZZ-learning": ["course"]}
        answers = answer_file([("ZZ-xcourse", "", "ZZ-fun")])

        self.assertEqual(self.labels("ZZ-xcourse(1400)", rules, answers), ("ZZ-fun",))

    def test_a_record_with_no_rule_hit_and_no_answer_keeps_only_its_category_tag(self):
        rules, answers = self.load({"ZZ-food": ["zz-bread"]})
        records = [{"category": "daily", "label": "ZZ-other(50)", "tags": ["daily", "ZZ-old"]}]

        count = daily_labels.apply(records, rules, answers)

        self.assertEqual(records[0]["tags"], ["daily"])
        self.assertEqual(count, daily_labels.DailyLabelCount(records=1, labelled=0))

    def apply_items(self, rules, answer_rows, *items):
        rules, answers = self.load(rules, answer_file(answer_rows))
        records = [dict(daily(text), row_label="ZZ-a(50), ZZ-b(1100)") for text in items]
        count = daily_labels.apply(records, rules, answers)
        return [r["tags"] for r in records], count

    def test_an_item_with_no_label_takes_its_rows_one_label_answer(self):
        tags, count = self.apply_items({}, [("ZZ-a, ZZ-b", "", "ZZ-shop")], "ZZ-a(50)")

        self.assertEqual(tags, [["daily", "ZZ-shop"]])
        self.assertEqual(count, daily_labels.DailyLabelCount(records=1, labelled=1))

    def test_an_item_under_a_two_label_row_answer_gets_no_label(self):
        tags, _ = self.apply_items({}, [("ZZ-a, ZZ-b", "", "ZZ-shop, ZZ-fun")], "ZZ-a(50)")

        self.assertEqual(tags, [["daily"]])

    def test_a_rule_hit_wins_over_the_rows_answer(self):
        tags, _ = self.apply_items({"ZZ-food": ["zz-a"]}, [("ZZ-a, ZZ-b", "", "ZZ-shop")], "ZZ-a(50)")

        self.assertEqual(tags, [["daily", "ZZ-food"]])

    def test_an_items_own_answer_wins_over_the_rows_answer(self):
        tags, _ = self.apply_items({}, [("ZZ-a, ZZ-b", "", "ZZ-shop"), ("ZZ-b", "", "ZZ-fun")], "ZZ-b(1100)")

        self.assertEqual(tags, [["daily", "ZZ-fun"]])

    def test_a_record_with_no_row_text_does_not_inherit(self):
        rules, answers = self.load({}, answer_file([("ZZ-a, ZZ-b", "", "ZZ-shop")]))
        records = [daily("ZZ-a(50)")]

        daily_labels.apply(records, rules, answers)

        self.assertEqual(records[0]["tags"], ["daily"])

    def rest(self, *records, rules=None, answers=None):
        loaded, answers = self.load(rules, answers)
        rows = [{"label": "ZZ-text", "tags": [], "direction": "spend", **record} for record in records]
        count = daily_labels.label_rest(rows, loaded, answers)
        return [row["tags"] for row in rows], count

    def test_a_spend_outside_the_daily_blocks_gets_its_rule_label_and_keeps_its_flag(self):
        tags, count = self.rest({"category": "pot:ZZ-home", "label": "ZZ-bread", "tags": ["pot"]},
                                rules={"ZZ-food": ["zz-bread"]})

        self.assertEqual(tags, [["pot", "ZZ-food"]])
        self.assertEqual(count, daily_labels.RestLabelCount(ruled=1, general=0, from_rule=1))

    def test_a_record_no_rule_knows_gets_the_name_of_its_category_as_its_label(self):
        tags, count = self.rest(
            {"category": "pot:ZZ-Cafe", "tags": ["pot"]},
            {"category": "pot:ZZ-Cafe", "direction": "transfer", "tags": ["pot"]},
            {"category": "savings:ZZ-Bank", "direction": "carry_over", "tags": ["savings"]},
            {"category": "income", "direction": "income"},
            {"category": "carry_over", "direction": "carry_over"},
            {"category": "mandatory", "direction": "transfer", "tags": ["mandatory"]},
            {"category": "subscriptions", "tags": ["subscriptions"]},
            {"category": "daily", "tags": ["daily"]},
            {"category": "personal", "label": None, "tags": ["personal"]},
            {"category": "ZZ-custom"},
        )

        self.assertEqual(tags, [["pot", "ZZ-Cafe"], ["pot", "ZZ-Cafe"], ["savings", "ZZ-Bank"], ["Income"],
                                ["Left from last period"], ["Fixed bills"], ["Subscriptions"], ["Everyday"],
                                ["Personal"], ["ZZ-custom"]])
        self.assertEqual(count, daily_labels.RestLabelCount(ruled=0, general=10))

    def test_the_import_mark_of_a_category_is_not_a_label(self):
        tags, _ = self.rest({"category": "daily", "tags": ["daily", "ZZ-food", "not_counted"]})

        self.assertEqual(tags, [["ZZ-food", "not_counted"]])

    def test_a_rule_does_not_label_income_or_saved_money(self):
        tags, _ = self.rest({"category": "income", "direction": "income"},
                            {"category": "savings:ZZ-bank", "direction": "transfer"}, rules={"ZZ-food": ["zz-text"]})

        self.assertEqual(tags, [["Income"], ["ZZ-bank"]])

    def test_a_record_with_a_visible_label_is_left_alone(self):
        tags, count = self.rest({"category": "daily", "tags": ["daily", "ZZ-food"]})

        self.assertEqual(tags, [["ZZ-food"]])
        self.assertEqual(count, daily_labels.RestLabelCount(ruled=0, general=0))

    def test_a_savings_label_the_app_hides_gets_a_visible_one_beside_it(self):
        tags, _ = self.rest({"category": "daily", "tags": ["daily", "Savings"]})

        self.assertEqual(tags, [["Savings", "Saved money"]])

    def test_records_that_share_a_tags_list_do_not_share_their_labels(self):
        shared = ["pot"]
        tags, _ = self.rest({"category": "pot:ZZ-a", "label": "ZZ-bread", "tags": shared},
                            {"category": "pot:ZZ-a", "tags": shared}, rules={"ZZ-food": ["zz-bread"]})

        self.assertEqual(tags, [["pot", "ZZ-food"], ["pot", "ZZ-a"]])
        self.assertEqual(shared, ["pot"])

    def test_apply_files_leaves_no_record_without_a_label(self):
        self.write({"ZZ-food": ["zz-bread"]}, answer_file([]))
        records = [{**daily("ZZ-bread"), "direction": "spend"}, {**daily("ZZ-other"), "direction": "spend"},
                   {"category": "income", "label": "ZZ-pay", "tags": [], "direction": "income"}]

        daily_labels.apply_files(records, self.folder)

        self.assertEqual([r["tags"] for r in records], [["ZZ-food"], ["Everyday"], ["Income"]])

    def test_apply_files_changes_nothing_when_a_file_is_missing(self):
        for missing in (daily_labels.RULES_FILE, daily_labels.ANSWERS_FILE):
            with self.subTest(missing=missing):
                self.write({"ZZ-food": ["zz-bread"]}, answer_file([]))
                (self.folder / missing).unlink()
                records = [daily("ZZ-bread")]

                self.assertIsNone(daily_labels.apply_files(records, self.folder))
                self.assertEqual(records[0]["tags"], ["daily"])

    def test_an_answer_row_labels_income_and_carry_over_records(self):
        tags, _ = self.rest({"category": "income", "direction": "income", "label": "ZZ-salary"},
                            {"category": "carry_over", "direction": "income", "label": "ZZ-left"},
                            answers=answer_file([("ZZ-salary", "ZZ-job", ""), ("ZZ-left", "ZZ-rest", "")]))

        self.assertEqual(tags, [["ZZ-job"], ["ZZ-rest"]])

    def test_a_record_with_no_text_takes_the_answer_for_its_cell(self):
        rules, answers = self.load({}, answer_file([("cell ZZ-file ZZ-sheet A1:A1", "ZZ-cash", "")]))
        records = [{**daily(None), "source": {"file": "ZZ-file", "sheet": "ZZ-sheet", "range": "A1:A1"}}]

        daily_labels.apply(records, rules, answers)

        self.assertEqual(records[0]["tags"], ["daily", "ZZ-cash"])

    def test_a_record_whose_text_is_only_an_amount_takes_the_answer_for_its_cell(self):
        rules, answers = self.load({}, answer_file([("cell ZZ-file ZZ-sheet B2:B2", "ZZ-cash", "")]))
        records = [{**daily("(12)"), "source": {"file": "ZZ-file", "sheet": "ZZ-sheet", "range": "B2:B2"}}]

        daily_labels.apply(records, rules, answers)

        self.assertEqual(records[0]["tags"], ["daily", "ZZ-cash"])

    def test_a_rule_still_does_not_label_an_income_record_with_no_answer(self):
        tags, _ = self.rest({"category": "income", "direction": "income", "label": "ZZ-bread"},
                            rules={"ZZ-food": ["zz-bread"]}, answers=answer_file([("ZZ-other", "ZZ-eat", "")]))

        self.assertEqual(tags, [["Income"]])

    def test_apply_files_counts_the_labels_a_word_rule_made_in_every_block(self):
        self.write({"ZZ-food": ["zz-bread"]}, answer_file([("ZZ-cafe", "ZZ-eat", "")]))
        records = [daily("ZZ-bread"), daily("ZZ-cafe"),
                   {"category": "personal", "direction": "spend", "label": "ZZ-bread roll", "tags": ["personal"]}]

        count = daily_labels.apply_files(records, self.folder)

        self.assertEqual(count.from_rule, 2)
        self.assertIn("; 2 from a word rule;", daily_labels.summary_line(count))

    def test_apply_files_counts_the_answer_rows_that_fit_no_record(self):
        self.write({}, answer_file([("ZZ-cafe", "ZZ-eat", ""), ("ZZ-a, ZZ-b", "", "ZZ-shop"), ("ZZ-gone", "ZZ-old", ""),
                                    ("cell ZZ-file ZZ-sheet A1:A1", "ZZ-cash", "")]))
        records = [daily("ZZ-Cafe (40)"), dict(daily("ZZ-a(50)"), row_label="ZZ-a(50), ZZ-b(1100)"),
                   {**daily(None), "source": {"file": "ZZ-file", "sheet": "ZZ-sheet", "range": "A1:A1"}}]

        self.assertEqual(daily_labels.apply_files(records, self.folder).unused_answers, 1)

    def test_summary_line_gives_the_counts_or_says_why_nothing_ran(self):
        count = daily_labels.DailyLabelCount(records=3, labelled=2, rest=daily_labels.RestLabelCount(ruled=4, general=5),
                                             from_rule=6, unused_answers=1)
        self.assertEqual(daily_labels.summary_line(count),
                         "labels: 2 of 3 daily and mandatory records labelled; 4 more by an answer row or a rule, "
                         "5 with the name of their category; 6 from a word rule; 1 answer rows fit no record")
        self.assertEqual(daily_labels.summary_line(None),
                         "labels: not applied - label-rules.json or daily-unlabelled.md is missing")

    def test_extract_main_writes_the_labels_and_prints_the_summary(self):
        self.write({"ZZ-food": ["zz-bread"]}, answer_file([]))
        (self.folder / "layouts.json").write_text(json.dumps({"groups": []}), encoding="utf-8")
        (self.folder / extract.LABELS_FILE).write_text("{}", encoding="utf-8")
        record = {**daily("ZZ-bread"), "amount": "1", "currency": "UAH", "direction": "spend",
                  "source": {"file": "ZZ-2026/ZZ-march.xlsx", "sheet": "ZZ-sheet", "range": "G2:I2"}}
        extraction = extract.Extraction(records=[record])
        output = io.StringIO()

        with mock.patch.object(extract, "ANALYSIS_DIR", self.folder), \
                mock.patch.multiple(inventory, SHEETS_ROOT=self.folder / "sheets", INVENTORY_DIR=self.folder / "inventory"), \
                mock.patch.object(extract, "extract", return_value=extraction), redirect_stdout(output):
            exit_code = extract.main(["--without-rules"])

        written = [json.loads(line) for line in (self.folder / "records.jsonl").read_text(encoding="utf-8").splitlines()]
        self.assertEqual(exit_code, 0)
        self.assertEqual(written[0]["tags"], ["ZZ-food"])
        self.assertIn("labels: 1 of 1 daily and mandatory records labelled", output.getvalue())


if __name__ == "__main__":
    unittest.main()
