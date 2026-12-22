import io
import json
import unittest
from contextlib import redirect_stdout
from unittest import mock

from tools.sheets import money_check
from tools.sheets.tests import fixtures


def records(*amounts, currency="USD"):
    return [{"amount": amount, "currency": currency} for amount in amounts]


class MoneyCheckTests(unittest.TestCase):
    def test_reports_an_amount_that_does_not_fit_the_exponent(self):
        report = money_check.check(records("1.005", "2.50"), {"USD": 2})

        self.assertEqual(report["USD"].misses, 1)

    def test_uses_the_table_exponent_not_the_digits_seen(self):
        report = money_check.check(records("0.125", "1.25", "3.10"), {"USD": 2})

        self.assertEqual(report["USD"].misses, 1)

    def test_a_currency_missing_from_the_table_is_reported_not_guessed(self):
        with self.assertRaises(money_check.UnknownCurrencyError):
            money_check.check(records("1", currency="GBP"), {"USD": 2})

    def test_main_names_a_currency_missing_from_the_table(self):
        folder = fixtures.temp_dir(self)
        (folder / "records.jsonl").write_text(json.dumps({"amount": "1", "currency": "GBP"}) + "\n", encoding="utf-8")
        (folder / "balances.jsonl").write_text("", encoding="utf-8")
        output = io.StringIO()

        with mock.patch.object(money_check.inventory, "ANALYSIS_DIR", folder), redirect_stdout(output):
            exit_code = money_check.main()

        self.assertEqual(exit_code, 1)
        self.assertIn("GBP", output.getvalue())


if __name__ == "__main__":
    unittest.main()
