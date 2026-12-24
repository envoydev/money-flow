import unittest
from dataclasses import replace

from tools.bank import likely
from tools.bank.match import DAYS_BEFORE, NO_DAY, SAME_DAY, SEVERAL_PAYMENTS, SEVERAL_RECORDS, Match, Result
from tools.bank.tests.test_match import payment, record

CARD, OTHER = "zz-card", "zz-other"
TAXI, FOOD, SENT, ATM = 4121, 5411, 4829, 6011


def learned():
    """Four sure pairs of a taxi and sixteen of food, so each label belongs to one kind of shop."""
    rows, records, matches = [], [], []
    for n in range(20):
        code, label = (TAXI, "ZZ-ride") if n < 4 else (FOOD, "ZZ-food")
        rows.append(payment(f"s{n}", "2025-02-10", -11100 - n, mcc=code, description=f"ZZ-shop {code}"))
        records.append(record(f"k{n}", "2025-02-10", f"{111 + n / 100:.2f}", tags=[label], label=None, category=None))
        matches.append(Match((f"s{n}",), (f"k{n}",), SAME_DAY, True))
    return rows, records, matches


def taxi(row_id, day, amount, **fields):
    return payment(row_id, day, amount, **{"mcc": TAXI, "description": f"ZZ-shop {TAXI}"} | fields)


def ride(record_id, day, amount, **fields):
    return record(record_id, day, amount, **{"tags": ["ZZ-ride"], "label": None, "category": None} | fields)


def find(rows, records, matches=(), left=None):
    known_rows, known_records, known = learned()
    held = {row_id for found in matches for row_id in found.bank_ids}
    left_rows = tuple(row.id for row in rows if row.id not in held) if left is None else left
    result = Result((*known, *matches), (), (), (), left_rows, (), 0)
    return likely.find([*known_rows, *rows], [*known_records, *records], result)


class LikelyCardTests(unittest.TestCase):
    def test_a_ride_written_up_to_two_days_before_its_payment_was_paid_by_that_card(self):
        for day, expected in (("2025-03-09", {}), ("2025-03-10", CARD), ("2025-03-12", CARD), ("2025-03-13", {})):
            with self.subTest(day=day):
                found = find([taxi("b1", day, -15050)], [ride("r1", "2025-03-10", "150")]).accounts
                self.assertEqual(found, {"r1": expected} if expected else {})

    def test_a_record_with_no_day_takes_a_payment_of_its_period(self):
        for day, expected in (("2025-03-31", {"r1": CARD}), ("2025-04-01", {})):
            self.assertEqual(find([taxi("b1", day, -15050)], [ride("r1", None, "150")]).accounts, expected)

    def test_a_sum_that_differs_by_more_than_the_rounding_fits_nothing(self):
        self.assertEqual(find([taxi("b1", "2025-03-10", -15101)], [ride("r1", "2025-03-10", "150")]).accounts, {})

    def test_a_small_sum_fits_too_often_by_chance(self):
        self.assertEqual(find([taxi("b1", "2025-03-10", -9900)], [ride("r1", "2025-03-10", "99")]).accounts, {})
        self.assertEqual(find([taxi("b1", "2025-03-10", -10000)], [ride("r1", "2025-03-10", "100")]).accounts, {"r1": CARD})

    def test_a_shop_that_does_not_sell_what_the_record_says_proves_nothing(self):
        food = {"mcc": FOOD, "description": f"ZZ-shop {FOOD}"}
        self.assertEqual(find([taxi("b1", "2025-03-10", -15000, **food)], [ride("r1", "2025-03-10", "150")]).accounts, {})
        self.assertEqual(find([taxi("b1", "2025-03-10", -15000, mcc=1, description="ZZ-new")], [ride("r1", "2025-03-10", "150")]).accounts, {})

    def test_a_large_sum_with_a_day_needs_no_known_shop(self):
        sent = [payment("b1", "2025-03-11", -100_000, mcc=SENT, description="ZZ-person")]
        self.assertEqual(find(sent, [ride("r1", "2025-03-10", "1000")]).accounts, {"r1": CARD})
        self.assertEqual(find(sent, [ride("r1", None, "1000")]).accounts, {})

    def test_one_payment_pays_one_record_and_the_nearest_day_wins(self):
        rows = [taxi("b1", "2025-03-10", -15000), taxi("b2", "2025-03-11", -15000, account=OTHER)]
        records = [ride("r1", "2025-03-09", "150"), ride("r2", "2025-03-11", "150"), ride("r3", "2025-03-11", "150")]
        self.assertEqual(find(rows, records).accounts, {"r1": CARD, "r2": OTHER})

    def test_cash_taken_out_a_fee_and_money_in_pay_nothing(self):
        rows = [
            taxi("b1", "2025-03-10", -150_000, mcc=ATM),
            replace(taxi("b2", "2025-03-10", -150_000), is_fee=True),
            taxi("b3", "2025-03-10", 150_000),
        ]
        self.assertEqual(find(rows, [ride("r1", "2025-03-10", "1500")]).accounts, {})

    def test_a_payment_that_is_set_aside_or_that_pays_another_record_is_not_open(self):
        rows, records = [taxi("b1", "2025-03-10", -15000)], [ride("r1", "2025-03-10", "150"), ride("r2", "2025-03-10", "150")]
        self.assertEqual(find(rows, records, left=()).accounts, {})
        self.assertEqual(find(rows, records, [Match(("b1",), ("r2",), SEVERAL_PAYMENTS, False)]).accounts, {})

    def test_a_weak_pair_leaves_its_payment_and_its_record_open(self):
        weak = [Match(("b1",), ("r1",), DAYS_BEFORE, False)]
        self.assertEqual(find([taxi("b1", "2025-03-11", -15000)], [ride("r1", "2025-03-10", "150")], weak).accounts, {"r1": CARD})

    def test_a_weak_pair_with_a_record_that_is_no_spend_keeps_its_payment(self):
        records = [ride("r1", "2025-03-10", "150"), ride("r2", "2025-03-10", "150", direction="transfer")]
        weak = [Match(("b1",), ("r2",), DAYS_BEFORE, False)]
        self.assertEqual(find([taxi("b1", "2025-03-11", -15000)], records, weak).accounts, {})


class TwoRecordsTests(unittest.TestCase):
    def found(self, amount, *parts, day="2025-03-10"):
        records = [record(f"r{n}", "2025-03-10", part) for n, part in enumerate(parts)]
        rows = [payment("b1", day, amount, mcc=1, description="ZZ-new")]
        return find(rows, records, [Match(("b1",), tuple(r.id for r in records), SEVERAL_RECORDS, False)]).accounts

    def test_a_large_payment_that_is_exactly_two_records_of_its_day_paid_both(self):
        self.assertEqual(self.found(-50_000, "300", "200"), {"r0": CARD, "r1": CARD})

    def test_a_smaller_a_rounded_or_a_longer_sum_proves_nothing(self):
        self.assertEqual(self.found(-49_900, "300", "199"), {})
        self.assertEqual(self.found(-50_050, "300", "200"), {})
        self.assertEqual(self.found(-60_000, "300", "200", "100"), {})


class ChanceTests(unittest.TestCase):
    food = {"mcc": FOOD, "description": f"ZZ-shop {FOOD}"}

    def found(self, *rows, amount="150", how=NO_DAY, **fields):
        return find(rows, [ride("r1", None, amount, **fields)], [Match(("b1",), ("r1",), how, False)]).by_chance

    def test_a_payment_in_a_shop_that_sells_something_else_fits_a_small_record_by_chance(self):
        self.assertEqual(self.found(taxi("b1", "2025-03-10", -15000, **self.food)), {"r1"})
        self.assertEqual(self.found(taxi("b1", "2025-03-10", -15000)), set())

    def test_a_shop_that_nobody_knows_and_a_large_sum_say_nothing(self):
        self.assertEqual(self.found(taxi("b1", "2025-03-10", -15000, mcc=1, description="ZZ-new")), set())
        self.assertEqual(self.found(taxi("b1", "2025-03-10", -99_900, **self.food), amount="999"), {"r1"})
        self.assertEqual(self.found(taxi("b1", "2025-03-10", -100_000, **self.food), amount="1000"), set())

    def test_another_open_payment_of_the_period_that_fits_keeps_the_card(self):
        food = taxi("b1", "2025-03-10", -15000, **self.food)
        self.assertEqual(self.found(food, taxi("b2", "2025-03-31", -15000)), set())
        self.assertEqual(self.found(food, taxi("b2", "2025-04-01", -15000)), {"r1"})
        self.assertEqual(self.found(food, taxi("b2", "2025-03-31", -15001)), {"r1"})

    def test_only_a_pair_with_no_day_is_judged(self):
        self.assertEqual(self.found(taxi("b1", "2025-03-10", -15000, **self.food), how=SEVERAL_PAYMENTS), set())


class CanPayTests(unittest.TestCase):
    def test_an_account_can_pay_only_from_an_open_payment_near_the_day_that_is_large_enough(self):
        records = [ride("r1", "2025-03-10", "150"), ride("r2", None, "150")]
        for day, amount, account, dated, undated in (
            ("2025-03-08", -99_000, CARD, True, True),
            ("2025-03-15", -14_900, CARD, True, True),
            ("2025-03-07", -99_000, CARD, False, True),
            ("2025-03-16", -99_000, CARD, False, True),
            ("2025-04-01", -99_000, CARD, False, False),
            ("2025-03-10", -14_899, CARD, False, False),
            ("2025-03-10", -99_000, OTHER, False, False),
        ):
            with self.subTest(day=day, amount=amount, account=account):
                found = find([taxi("b1", day, amount, account=account)], records)
                self.assertEqual((found.can_pay(CARD, "r1"), found.can_pay(CARD, "r2")), (dated, undated))

    def test_a_record_with_no_day_and_no_period_was_paid_by_no_account(self):
        nowhere = ride("r1", None, "150", period_start=None, period_end=None)
        self.assertFalse(find([taxi("b1", "2025-03-10", -99_000)], [nowhere]).can_pay(CARD, "r1"))


if __name__ == "__main__":
    unittest.main()
