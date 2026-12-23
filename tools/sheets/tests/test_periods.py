import unittest

from tools.sheets import periods


def record(day, start="2026-10-16", end="2026-11-15", record_id="ZZ-row"):
    return {"id": record_id, "date": day, "period_start": start, "period_end": end,
            "amount": "10", "currency": "UAH", "direction": "spend", "label": "ZZ-label",
            "category": "daily", "tags": ["daily"], "source": {"file": "ZZ-2026/ZZ-october.xlsx"}}


def period_of(item):
    return item["period_start"], item["period_end"]


class LateRecordTests(unittest.TestCase):
    def test_a_record_after_its_period_moves_to_the_period_of_its_date(self):
        late = record("2026-11-29")

        count = periods.move_late_records([late])

        self.assertEqual(period_of(late), ("2026-11-16", "2026-12-15"))
        self.assertEqual(count, 1)

    def test_a_record_two_periods_late_moves_across_the_year_end(self):
        late = record("2026-12-30")

        periods.move_late_records([late])

        self.assertEqual(period_of(late), ("2026-12-16", "2027-01-15"))

    def test_an_early_record_and_a_record_with_no_day_keep_their_period(self):
        early, no_day = record("2026-10-14"), record(None)

        count = periods.move_late_records([early, no_day])

        self.assertEqual(period_of(early), ("2026-10-16", "2026-11-15"))
        self.assertEqual(period_of(no_day), ("2026-10-16", "2026-11-15"))
        self.assertEqual(count, 0)

    def test_the_count_and_every_other_field_stay(self):
        items = [record("2026-11-29", record_id="ZZ-a"), record("2026-12-30", record_id="ZZ-b"),
                 record("2026-10-14", record_id="ZZ-c"), record(None, record_id="ZZ-d")]

        count = periods.move_late_records(items)

        self.assertEqual(count, 2)
        self.assertEqual([(i["id"], i["date"], i["amount"], i["label"], i["category"]) for i in items],
                         [("ZZ-a", "2026-11-29", "10", "ZZ-label", "daily"),
                          ("ZZ-b", "2026-12-30", "10", "ZZ-label", "daily"),
                          ("ZZ-c", "2026-10-14", "10", "ZZ-label", "daily"),
                          ("ZZ-d", None, "10", "ZZ-label", "daily")])

    def test_another_files_period_that_holds_the_date_wins(self):
        late = record("2026-12-05")
        other = record("2026-12-02", start="2026-12-01", end="2026-12-31", record_id="ZZ-other")

        periods.move_late_records([late, other])

        self.assertEqual(period_of(late), ("2026-12-01", "2026-12-31"))

    def test_the_latest_start_wins_when_two_periods_hold_the_date(self):
        late = record("2026-12-20")
        wide = record("2026-12-02", start="2026-12-01", end="2026-12-31", record_id="ZZ-wide")
        narrow = record("2026-12-19", start="2026-12-18", end="2026-12-25", record_id="ZZ-narrow")

        periods.move_late_records([late, wide, narrow])

        self.assertEqual(period_of(late), ("2026-12-18", "2026-12-25"))

    def test_a_start_late_in_the_month_stays_right_in_a_short_month(self):
        late = record("2027-02-27", start="2027-01-28", end="2027-02-27")
        later = record("2027-03-01", start="2027-01-28", end="2027-02-27", record_id="ZZ-later")

        periods.move_late_records([late, later])

        self.assertEqual(period_of(late), ("2027-01-28", "2027-02-27"))
        self.assertEqual(period_of(later), ("2027-02-28", "2027-03-27"))

    def test_the_summary_line_names_the_count(self):
        self.assertEqual(periods.summary_line(3), "late records moved to their period: 3")


class FileMonthTests(unittest.TestCase):
    def of_file(self, name, day, start="2021-12-16", end="2022-01-15"):
        return record(day, start, end) | {"source": {"file": name}}

    def test_a_copied_period_start_gives_way_to_the_month_of_the_file(self):
        items = [self.of_file("2021/January.xlsx", None), self.of_file("2021/December.xlsx", None)]

        moved = periods.use_file_months({"2021/January.xlsx": "2021-12-16", "2021/December.xlsx": "2021-12-16"}, items)

        self.assertEqual([period_of(item) for item in items], [("2021-01-16", "2021-02-15"), ("2021-12-16", "2022-01-15")])
        self.assertEqual(moved, ["2021/January.xlsx"])

    def test_days_that_follow_the_copied_start_move_with_it(self):
        items = [self.of_file("2021/January.xlsx", "2021-12-16"), self.of_file("2021/January.xlsx", "2022-01-03")]

        periods.use_file_months({"2021/January.xlsx": "2021-12-16", "2021/December.xlsx": "2021-12-16"}, items)

        self.assertEqual([item["date"] for item in items], ["2021-01-16", "2021-02-03"])

    def test_typed_days_of_the_right_month_stay(self):
        items = [self.of_file("2025/October.xlsx", day, "2025-09-16", "2025-10-15") for day in ("2025-10-20", "2025-10-14")]

        periods.use_file_months({"2025/October.xlsx": "2025-09-16", "2025/September.xlsx": "2025-09-16"}, items)

        self.assertEqual([item["date"] for item in items], ["2025-10-20", "2025-10-14"])
        self.assertEqual({period_of(item) for item in items}, {("2025-10-16", "2025-11-15")})

    def test_a_start_that_no_other_file_has_is_kept(self):
        items = [self.of_file("2021/January.xlsx", None)]

        self.assertEqual(periods.use_file_months({"2021/January.xlsx": "2021-12-16"}, items), [])
        self.assertEqual(period_of(items[0]), ("2021-12-16", "2022-01-15"))


if __name__ == "__main__":
    unittest.main()
