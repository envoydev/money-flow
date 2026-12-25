import unittest
from dataclasses import replace
from datetime import date

from tools.bank import wallet
from tools.bank.match import BankBalance
from tools.bank.tests import test_match

COUNT = "ZZ-notes and coins"


def counted(amount, end="2025-02-28", **fields):
    return {"kind": "on_hand", "label": COUNT, "currency": "UAH", "amount": amount, "period_end": end} | fields


def cash(row_id, day, amount, **fields):
    return replace(test_match.payment(row_id, day, amount, account="zz-980"), mcc=6011, **fields)


def balance_of(counts, rows=(), label=COUNT, last="2025-03-20"):
    return wallet.balance(list(rows), [BankBalance("zz-980", "UAH", 0, date.fromisoformat(last))], counts, label)


class WalletTests(unittest.TestCase):
    def test_it_is_the_count_of_the_sheets_at_the_end_of_its_period(self):
        self.assertEqual(
            balance_of([counted("120.50")]),
            {"currency": "UAH", "amountMinor": 12_050, "asOf": "2025-02-28"},
        )

    def test_cash_taken_later_goes_in_and_cash_put_into_a_bank_goes_out(self):
        rows = [
            cash("before", "2025-02-28", -9_900),
            cash("taken", "2025-03-01", -5_000),
            cash("put", "2025-03-20", 1_200),
            cash("not over yet", "2025-03-21", -7_700),
            cash("dollars", "2025-03-05", -3_300, currency="USD"),
            test_match.payment("card", "2025-03-05", -2_200, account="zz-980"),
        ]
        self.assertEqual(balance_of([counted("100")], rows)["amountMinor"], 10_000 + 5_000 - 1_200)

    def test_the_newest_period_that_is_over_counts(self):
        counts = [counted("1", "2025-01-31"), counted("2"), counted("3", "2025-03-31")]
        self.assertEqual(balance_of(counts)["amountMinor"], 200)

    def test_two_sums_of_one_period_are_added(self):
        self.assertEqual(balance_of([counted("2"), counted("3.10")])["amountMinor"], 510)

    def test_another_name_kind_or_currency_is_no_count(self):
        others = [counted("5", label="ZZ-card"), counted("6", kind="debt"), counted("7", currency="USD")]
        self.assertEqual(balance_of([counted("2"), *others])["amountMinor"], 200)

    def test_there_is_none_until_the_user_names_the_count(self):
        self.assertIsNone(balance_of([counted("2")], label=None))

    def test_a_name_that_no_sheet_has_stops_the_run_and_is_not_shown(self):
        with self.assertRaises(ValueError) as stop:
            balance_of([counted("2")], label="ZZ-typo")
        self.assertNotIn("ZZ", str(stop.exception))


if __name__ == "__main__":
    unittest.main()
