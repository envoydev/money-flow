import unittest
from datetime import datetime, timedelta

from tools.bank import match as bank_match
from tools.bank.match import KYIV, Match, bank_row, match, sheet_row

OWNER = "ZZ-Me ZZ-Owner"
CARD = "zz-card"


def payment(row_id, day, amount, *, clock="12:00:00", account=CARD, **fields):
    moment = datetime.fromisoformat(f"{day}T{clock}").replace(tzinfo=KYIV)
    raw = {
        "id": row_id,
        "time": int(moment.timestamp()),
        "description": "ZZ-shop",
        "mcc": 5411,
        "amount": amount,
        "operationAmount": amount,
        "currencyCode": 980,
        "commissionRate": 0,
        "balance": 0,
        "hold": False,
    } | fields
    return bank_row(raw, account, "UAH")


def record(record_id, day, amount, **fields):
    return sheet_row(
        {
            "id": record_id,
            "date": day,
            "period_start": "2025-03-01",
            "period_end": "2025-03-31",
            "amount": amount,
            "currency": "UAH",
            "direction": "spend",
            "category": "daily",
            "label": "ZZ-text",
            "tags": ["ZZ-label"],
            "source": {"file": "zz.xlsx", "sheet": "ZZ", "range": "A1"},
        }
        | fields
    )


def compare(rows, records):
    return match(rows, records, OWNER)


class SingleMatchTests(unittest.TestCase):
    def test_the_same_day_and_amount_is_a_sure_match(self):
        result = compare([payment("b1", "2025-03-10", -12345)], [record("r1", "2025-03-10", "123.45")])
        self.assertEqual(result.matches, (Match(("b1",), ("r1",), bank_match.SAME_DAY, True),))
        self.assertEqual((result.left_rows, result.left_records), ((), ()))

    def test_a_record_written_two_days_before_is_a_match_that_is_not_sure(self):
        result = compare([payment("b1", "2025-03-12", -12345)], [record("r1", "2025-03-10", "123.45")])
        self.assertEqual(result.matches, (Match(("b1",), ("r1",), bank_match.DAYS_BEFORE, False),))

    def test_a_record_written_after_the_payment_or_three_days_before_is_no_match(self):
        rows = [payment("b1", "2025-03-10", -12345), payment("b2", "2025-03-20", -55555)]
        records = [record("r1", "2025-03-11", "123.45"), record("r2", "2025-03-17", "555.55")]
        self.assertEqual(compare(rows, records).matches, ())

    def test_two_equal_payments_and_one_record_are_one_match_that_is_not_sure(self):
        rows = [payment("b1", "2025-03-10", -5000), payment("b2", "2025-03-10", -5000)]
        result = compare(rows, [record("r1", "2025-03-10", "50")])
        self.assertEqual(result.matches, (Match(("b1",), ("r1",), bank_match.SAME_DAY, False),))
        self.assertEqual(result.left_rows, ("b2",))

    def test_a_rounded_amount_matches_within_one_hryvnia(self):
        near = compare([payment("b1", "2025-03-10", -10040)], [record("r1", "2025-03-10", "100")])
        self.assertEqual(near.matches, (Match(("b1",), ("r1",), bank_match.SAME_DAY_ROUNDED, True),))
        far = compare([payment("b1", "2025-03-10", -10101)], [record("r1", "2025-03-10", "100")])
        self.assertEqual(far.matches, ())

    def test_a_rounded_payment_of_the_day_wins_over_an_exact_one_two_days_later(self):
        rows = [payment("late", "2025-03-12", -10000), payment("same", "2025-03-10", -9960)]
        result = compare(rows, [record("r1", "2025-03-10", "100")])
        self.assertEqual(result.matches, (Match(("same",), ("r1",), bank_match.SAME_DAY_ROUNDED, True),))
        self.assertEqual(result.left_rows, ("late",))

    def test_a_payment_before_midnight_utc_lands_on_its_kyiv_day(self):
        row = payment("b1", "2025-03-11", -7000, clock="00:30:00")
        self.assertEqual(row.day.isoformat(), "2025-03-11")
        self.assertEqual(len(compare([row], [record("r1", "2025-03-11", "70")]).matches), 1)

    def test_a_record_with_no_day_matches_an_exact_amount_in_its_period(self):
        records = [record("r1", None, "81.20")]
        inside = compare([payment("b1", "2025-03-20", -8120)], records)
        self.assertEqual(inside.matches, (Match(("b1",), ("r1",), bank_match.NO_DAY, False),))
        outside = compare([payment("b1", "2025-04-02", -8120)], records)
        self.assertEqual(outside.matches, ())

    def test_a_dollar_payment_on_the_hryvnia_card_meets_a_dollar_record(self):
        row = payment("b1", "2025-03-10", -20750, operationAmount=-500, currencyCode=840)
        result = compare([row], [record("r1", "2025-03-10", "5", currency="USD")])
        self.assertEqual(result.matches[0].sure, True)

    def test_a_commission_may_be_left_out_of_the_record(self):
        row = payment("b1", "2025-03-10", -10350, operationAmount=-10350, commissionRate=350)
        result = compare([row], [record("r1", "2025-03-10", "100")])
        self.assertEqual(result.matches[0].how, bank_match.SAME_DAY)

    def test_money_that_came_in_meets_an_income_and_never_a_spend(self):
        row = payment("b1", "2025-03-10", 90000)
        spend, income = record("r1", "2025-03-10", "900"), record("r2", None, "900", direction="income")
        self.assertEqual(compare([row], [spend]).matches, ())
        self.assertEqual(compare([row], [spend, income]).matches[0].record_ids, ("r2",))

    def test_money_carried_over_is_never_compared(self):
        result = compare([payment("b1", "2025-03-10", 5000)], [record("r1", None, "50", direction="carry_over")])
        self.assertEqual((result.matches, result.left_records), ((), ()))

    def test_an_empty_account_gives_an_empty_result(self):
        result = compare([], [])
        self.assertEqual((result.matches, result.left_rows, result.left_records), ((), (), ()))


class SumTests(unittest.TestCase):
    def test_two_payments_that_add_up_to_one_record(self):
        rows = [payment("b1", "2025-03-10", -4015), payment("b2", "2025-03-10", -6020)]
        result = compare(rows, [record("r1", "2025-03-10", "100.35")])
        self.assertEqual(result.matches, (Match(("b1", "b2"), ("r1",), bank_match.SEVERAL_PAYMENTS, True),))

    def test_one_payment_written_as_two_records(self):
        records = [record("r1", "2025-03-10", "40.15"), record("r2", "2025-03-10", "60.20")]
        result = compare([payment("b1", "2025-03-10", -10035)], records)
        self.assertEqual(result.matches, (Match(("b1",), ("r1", "r2"), bank_match.SEVERAL_RECORDS, True),))

    def test_a_sum_that_is_whole_or_only_near_is_not_sure(self):
        whole = compare(
            [payment("b1", "2025-03-10", -4000), payment("b2", "2025-03-10", -6000)],
            [record("r1", "2025-03-10", "100")],
        )
        near = compare(
            [payment("b1", "2025-03-10", -4015), payment("b2", "2025-03-10", -6000)],
            [record("r1", "2025-03-10", "100.35")],
        )
        self.assertEqual([m.sure for m in whole.matches + near.matches], [False, False])

    def test_a_sum_with_two_ways_to_make_it_is_not_sure(self):
        amounts = {"b1": -1015, "b2": -9020, "b3": -4015, "b4": -6020}
        rows = [payment(row_id, "2025-03-10", amount) for row_id, amount in amounts.items()]
        result = compare(rows, [record("r1", "2025-03-10", "100.35")])
        self.assertEqual([m.sure for m in result.matches], [False])

    def test_a_day_with_too_many_payments_is_skipped_and_counted(self):
        rows = [payment(f"b{n:02}", "2025-03-10", -1001 - n) for n in range(23)]
        result = compare(rows, [record("r1", "2025-03-10", "20.03")])
        self.assertEqual((result.matches, result.days_skipped), ((), 1))


class SetAsideTests(unittest.TestCase):
    def test_a_top_up_between_two_own_accounts_never_meets_a_record(self):
        rows = [
            payment("out", "2025-03-10", -50000),
            payment("in", "2025-03-10", 50000, clock="12:01:30", account="zz-white"),
        ]
        records = [record("r1", "2025-03-10", "500"), record("r2", None, "500", direction="income")]
        result = compare(rows, records)
        self.assertEqual((result.own_moves, result.matches), (("in", "out"), ()))

    def test_a_refunded_payment_is_set_aside_with_its_refund(self):
        rows = [payment("b1", "2025-03-10", -9900), payment("b2", "2025-03-15", 9900)]
        result = compare(rows, [record("r1", "2025-03-10", "99")])
        self.assertEqual((result.refunds, result.matches), (("b1", "b2"), ()))

    def test_a_cancelled_payment_is_found_by_its_shop_and_foreign_amount(self):
        rows = [
            payment("b1", "2025-03-10", -20750, operationAmount=-500, currencyCode=840),
            payment(
                "b2", "2025-03-15", 20610, operationAmount=500, currencyCode=840, description="Скасування. ZZ-shop"
            ),
            payment("b3", "2025-03-16", 777, description="Скасування. ZZ-shop"),
        ]
        result = compare(rows, [])
        self.assertEqual((result.refunds, result.left_rows), (("b1", "b2"), ("b3",)))

    def test_money_back_before_the_payment_is_no_refund(self):
        rows = [payment("b1", "2025-03-10", 9900), payment("b2", "2025-03-15", -9900)]
        self.assertEqual(compare(rows, []).refunds, ())

    def test_only_the_whole_name_of_the_owner_sets_an_unmatched_row_aside(self):
        rows = [
            payment("me", "2025-03-10", -7000, description="ZZ-Owner ZZ-Me"),
            payment("kin", "2025-03-10", -8000, description="ZZ-Relative ZZ-Owner"),
            payment("paid", "2025-03-10", -9000, description="ZZ-Me ZZ-Owner"),
        ]
        result = compare(rows, [record("r1", "2025-03-10", "90")])
        self.assertEqual((result.owner_named, result.left_rows), (("me",), ("kin",)))
        self.assertEqual(result.matches[0].bank_ids, ("paid",))


if __name__ == "__main__":
    unittest.main()
