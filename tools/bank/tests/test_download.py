import json
import os
import unittest
from datetime import date, datetime, timezone

from tools.bank import download
from tools.bank.match import BankBalance
from tools.sheets.tests import fixtures

CARD, JAR = "zz-980", "jar-1-980"
SAVED_LATE = "2027-02-10T10:00:00"


class DownloadTests(unittest.TestCase):
    def setUp(self):
        self.folder = fixtures.temp_dir(self)
        self.card = {"id": "c", "type": "zz", "currencyCode": 980, "balance": 9_000, "creditLimit": 0}
        self.jar = {"id": "j", "currencyCode": 980, "balance": 0}
        self.save(CARD, "2026-12", [self.row("p1", "2026-12-20", 9_000)])
        self.save(JAR, "2026-12", [])

    def row(self, row_id, day, balance, amount=-100):
        time = int(datetime.fromisoformat(f"{day}T10:00:00+00:00").timestamp())
        return {"id": row_id, "time": time, "description": "ZZ-shop", "mcc": 5999, "amount": amount,
                "operationAmount": amount, "currencyCode": 980, "balance": balance, "hold": False}

    def save(self, name, month, rows, saved_at=SAVED_LATE):
        path = self.folder / f"{name}_{month}.json"
        path.write_text(json.dumps(rows), encoding="utf-8")
        moment = datetime.fromisoformat(saved_at).replace(tzinfo=timezone.utc).timestamp()
        os.utime(path, (moment, moment))

    def load(self):
        info = {"name": "ZZ-Me", "accounts": [self.card], "jars": [self.jar]}
        (self.folder / "client-info.json").write_text(json.dumps(info), encoding="utf-8")
        names = (CARD, self.jar.get("fileName", JAR))
        log = [line for name in names for line in (f"{name} 2017-12 refused 400", f"{name} done")]
        (self.folder / "fetch.log").write_text("\n".join([*log, "ALL DONE"]), encoding="utf-8")
        return download.load(self.folder)

    def balances(self):
        loaded = self.load()
        self.assertEqual(loaded.problems, [])
        return {balance.account: balance for balance in loaded.balances}

    def test_an_unused_account_has_the_day_of_the_newest_payment_of_all(self):
        self.assertEqual(self.balances(), {
            CARD: BankBalance(CARD, "UAH", 9_000, date(2026, 12, 20)),
            JAR: BankBalance(JAR, "UAH", 0, date(2026, 12, 20)),
        })

    def test_takes_the_credit_limit_off(self):
        self.card |= {"balance": 59_000, "creditLimit": 50_000}
        self.save(CARD, "2026-12", [self.row("p1", "2026-12-20", 59_000)])
        self.assertEqual(self.balances()[CARD].amount, 9_000)

    def test_a_balance_below_the_limit_is_a_debt(self):
        self.card |= {"creditLimit": 50_000}
        self.assertEqual(self.balances()[CARD].amount, -41_000)

    def test_a_download_with_no_payment_has_no_balance(self):
        self.save(CARD, "2026-12", [])
        self.assertEqual(self.balances(), {})

    def test_the_newest_month_may_be_saved_before_its_end(self):
        self.save(CARD, "2026-12", [self.row("p1", "2026-12-20", 9_000)], "2026-12-23T08:00:00")
        self.assertEqual(self.load().problems, [])

    def test_an_older_month_saved_before_its_end_is_a_problem(self):
        self.save(CARD, "2026-12", [self.row("p1", "2026-12-20", 9_000)], "2026-12-23T08:00:00")
        for name in (CARD, JAR):
            self.save(name, "2027-01", [])
        self.assertEqual(self.load().problems, [
            f"{CARD}: 2026-12 was saved before the month ended - run the download again"])

    def test_a_last_payment_that_does_not_fit_the_balance_is_a_problem(self):
        self.card["balance"] = 9_100
        self.assertEqual(self.load().problems, [
            f"{CARD}: the last payment does not lead to the balance of the bank - run the download again"])

    def test_a_difference_of_a_few_kopiykas_is_no_problem(self):
        self.card["balance"] = 9_099
        self.assertEqual(self.load().problems, [])

    def test_a_gone_account_keeps_its_payments_and_has_nothing(self):
        self.jar |= {"fileName": "jar-7-980", "gone": True, "balance": 700}
        self.save("jar-7-980", "2026-12", [self.row("j1", "2026-12-21", 500, 500)], "2026-12-23T08:00:00")
        self.save(CARD, "2027-01", [])
        loaded = self.load()
        self.assertEqual(loaded.problems, [])
        self.assertIn("j1", {row.id for row in loaded.rows})
        self.assertIn(BankBalance("jar-7-980", "UAH", 0, date(2026, 12, 21)), loaded.balances)


if __name__ == "__main__":
    unittest.main()
