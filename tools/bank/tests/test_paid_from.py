import unittest
from dataclasses import replace
from datetime import date
from types import SimpleNamespace

from tools.bank import paid_from, ukrsib
from tools.bank.match import DAYS_BEFORE, NO_DAY, SAME_DAY, SAME_DAY_ROUNDED, SEVERAL_PAYMENTS, SEVERAL_RECORDS, BankBalance, Match
from tools.bank.tests import test_match

CARD, DOLLARS, JAR = "zzcard-980", "zzcard-840", "jar-2-980"


def payment(row_id, day, amount, account):
    row = test_match.payment(row_id, day, amount, account=account)
    return replace(row, currency="USD") if account == DOLLARS else row


FIRST, LAST = payment("first", "2025-01-01", -100, account=CARD), payment("last", "2025-12-31", -100, account=CARD)


def raw(record_id, day="2025-03-10", note="ZZ-text", **fields):
    return {
        "id": record_id,
        "date": day,
        "period_start": "2025-03-01",
        "amount": "123.45",
        "label": note,
        "direction": "spend",
    } | fields


def pair(row_ids, record_id, how=SAME_DAY, sure=True):
    return Match(tuple(row_ids.split()), (record_id,), how, sure)


def statement_row(row_id, account, day="2025-03-10"):
    when = date.fromisoformat(day)
    return ukrsib.bank_row(ukrsib.Operation(row_id, account, "", when, when, "", "ZZ", "UAH", -100, -100, 0))


def balance(account, amount, day="2025-12-31", currency="UAH"):
    return BankBalance(account, currency, amount, date.fromisoformat(day))


def build(records, rows=(), matches=(), told=None, marked=(), likely=None, can_pay=True, by_chance=(), balances=(), wallet=None):
    probable = SimpleNamespace(accounts=likely or {}, by_chance=set(by_chance), can_pay=lambda account, record_id: can_pay)
    return paid_from.build([FIRST, *rows, LAST], list(balances), records, matches, told or {}, frozenset(marked), probable, wallet)


def answers(*args, **options):
    entries = build(*args, **options).content["records"]
    return {entry["id"]: (entry["account"], entry["basis"]) for entry in entries}


def names(rows, balances=()):
    return paid_from.account_names([FIRST, *rows, LAST], list(balances))


class ProvenTests(unittest.TestCase):
    def test_the_only_payment_of_the_same_day_names_its_card(self):
        rows = [payment("b1", "2025-03-10", -12345, account=CARD), payment("b2", "2025-03-10", -12345, account=DOLLARS)]
        matches = [pair("b1", "r1"), pair("b2", "r2", SAME_DAY_ROUNDED)]
        self.assertEqual(answers([raw("r1"), raw("r2")], rows, matches), {"r1": (CARD, "bank"), "r2": (DOLLARS, "bank")})

    def test_an_entry_repeats_the_record_as_the_extraction_wrote_it(self):
        entry = build([raw("r1", day=None, note=None)]).content["records"][0]
        self.assertEqual(entry, {"id": "r1", "day": None, "amount": "123.45", "note": None, "account": "cash", "basis": "guess"})

    def test_only_a_spend_gets_an_entry_and_each_gets_one(self):
        records = [raw("r1"), raw("r2", direction="income"), raw("r3", direction="planned"), raw("r4")]
        self.assertEqual(list(answers(records)), ["r1", "r4"])
        self.assertEqual(build([]).content, {"accounts": [], "records": [], "bankRows": []})


class CashTests(unittest.TestCase):
    def test_a_spend_with_no_payment_was_probably_paid_in_cash(self):
        self.assertEqual(answers([raw("r1")]), {"r1": ("cash", "guess")})

    def test_cash_taken_out_proves_no_card(self):
        taken = [replace(payment(name, "2025-03-10", -12345, account=CARD), mcc=6011) for name in ("b1", "b2")]
        for matches in ([pair("b1", "r1")], [pair("b1 b2", "r1", SEVERAL_PAYMENTS)]):
            for told in ({}, {"unsure": "card"}):
                self.assertEqual(answers([raw("r1")], taken, matches, told), {"r1": ("cash", "guess")})

    def test_a_record_paid_by_card_and_with_cash_taken_out_is_unsure(self):
        rows = [replace(payment("b1", "2025-03-10", -12000, account=CARD), mcc=6011), payment("b2", "2025-03-10", -345, account=CARD)]
        self.assertEqual(answers([raw("r1")], rows, [pair("b1 b2", "r1", SEVERAL_PAYMENTS)]), {"r1": (None, None)})

    def test_a_pair_that_is_as_often_by_chance_names_no_card(self):
        rows = [payment("b1", "2025-03-11", -12345, account=CARD)]
        for how in (DAYS_BEFORE, SEVERAL_RECORDS):
            self.assertEqual(answers([raw("r1")], rows, [pair("b1", "r1", how, False)]), {"r1": ("cash", "guess")})


class LikelyTests(unittest.TestCase):
    def test_an_open_payment_that_fits_the_record_names_its_card(self):
        rows = [payment("b1", "2025-03-11", -12345, account=DOLLARS)]
        found = answers([raw("r1"), raw("r2")], rows, likely={"r1": DOLLARS})
        self.assertEqual(found, {"r1": (DOLLARS, "guess"), "r2": ("cash", "guess")})
        self.assertEqual(answers([raw("r1", "2024-01-01")], likely={"r1": CARD}), {"r1": (None, None)})

    def test_a_proven_payment_wins_over_it(self):
        rows = [payment("b1", "2025-03-10", -12345, account=CARD)]
        self.assertEqual(answers([raw("r1")], rows, [pair("b1", "r1")], likely={"r1": DOLLARS}), {"r1": (CARD, "bank")})


class BankDaysTests(unittest.TestCase):
    def test_a_spend_outside_the_bank_days_has_no_account(self):
        records = [
            raw("before", "2024-12-31"),
            raw("first", "2025-01-01"),
            raw("last", "2025-12-31"),
            raw("after", "2026-01-01"),
            raw("undated", None, period_start="2024-12-16"),
            raw("nothing", None, period_start=None),
        ]
        none, cash = (None, None), ("cash", "guess")
        expected = {"before": none, "first": cash, "last": cash, "after": none, "undated": none, "nothing": none}
        self.assertEqual(answers(records), expected)

    def test_its_note_names_no_card_either(self):
        rows = [payment(f"b{n}", f"2025-03-0{n}", -100, account=CARD) for n in range(1, 10)]
        records = [raw(f"r{n}", f"2025-03-0{n}") for n in range(1, 10)]
        matches = [pair(f"b{n}", f"r{n}") for n in range(1, 10)]
        found = answers([*records, raw("early", "2024-12-31")], rows, matches)
        self.assertEqual(found["early"], (None, None))


class NoteTests(unittest.TestCase):
    def found(self, proven, note="ZZ-shop", day="2025-03-20", others=(), **options):
        """What a record with the note gets beside records that the given (day, account, note) prove."""
        rows = [payment(f"b{n}", when, -100, account=account) for n, (when, account, _) in enumerate(proven)]
        records = [raw(f"r{n}", when, text) for n, (when, _, text) in enumerate(proven)]
        matches = [pair(f"b{n}", f"r{n}") for n in range(len(proven))]
        return answers([*records, *others, raw("open", day, note)], rows, matches, **options)["open"]

    def test_three_records_with_the_note_name_the_account_and_two_do_not(self):
        three = [("2025-03-01", CARD, "ZZ-shop"), ("2025-03-02", CARD, "ZZ-shop"), ("2025-03-03", CARD, "ZZ-shop")]
        self.assertEqual(self.found(three), (CARD, "guess"))
        self.assertEqual(self.found(three[:2]), ("cash", "guess"))

    def test_an_account_with_no_payment_that_can_hold_the_record_did_not_pay_it(self):
        three = [("2025-03-01", CARD, "ZZ-shop"), ("2025-03-02", CARD, "ZZ-shop"), ("2025-03-03", CARD, "ZZ-shop")]
        self.assertEqual(self.found(three, can_pay=False), ("cash", "guess"))

    def test_the_account_is_that_of_the_nearest_record_in_time(self):
        proven = [("2025-03-01", CARD, "ZZ-shop"), ("2025-03-02", CARD, "ZZ-shop"), ("2025-09-03", DOLLARS, "ZZ-shop")]
        self.assertEqual(self.found(proven, day="2025-04-01"), (CARD, "guess"))
        self.assertEqual(self.found(proven, day="2025-08-01"), (DOLLARS, "guess"))

    def test_a_note_that_is_often_not_proven_names_no_account(self):
        proven = [(f"2025-03-0{n}", CARD, "ZZ-shop") for n in range(1, 8)]
        self.assertEqual(self.found(proven, others=[raw("x1", note="ZZ-shop"), raw("x2", note="ZZ-shop")]), (CARD, "guess"))
        more = [raw(f"x{n}", note="ZZ-shop") for n in range(3)]
        self.assertEqual(self.found(proven, others=more), ("cash", "guess"))

    def test_the_digits_and_the_case_of_a_note_do_not_matter(self):
        proven = [(f"2025-03-0{n}", CARD, f"ЗЗ-Жеже {n}") for n in range(1, 5)]
        self.assertEqual(self.found(proven, note="зз-жеже  15"), (CARD, "guess"))

    def test_a_note_with_no_word_names_no_account(self):
        for text in (None, "15", "  "):
            proven = [(f"2025-03-0{n}", CARD, text) for n in range(1, 6)]
            self.assertEqual(self.found(proven, note=text), ("cash", "guess"))


class UnsureTests(unittest.TestCase):
    rows = [payment("b1", "2025-03-10", -100, account=CARD), payment("b2", "2025-03-10", -100, account=DOLLARS)]
    records = [raw("r1")]

    def test_a_pair_that_is_not_sure_waits_for_the_user(self):
        for how, sure in ((SAME_DAY, False), (SAME_DAY_ROUNDED, False), (SEVERAL_PAYMENTS, True), (NO_DAY, False)):
            for told, expected in (({}, (None, None)), ({"unsure": "card"}, (CARD, "guess")), ({"unsure": "cash"}, ("cash", "guess"))):
                with self.subTest(how=how, told=told):
                    self.assertEqual(answers(self.records, self.rows, [pair("b1", "r1", how, sure)], told), {"r1": expected})

    def test_a_pair_that_fits_only_by_chance_was_probably_paid_in_cash(self):
        chance = [pair("b1", "r1", NO_DAY, False)]
        for told in ({}, {"unsure": "card"}):
            self.assertEqual(answers(self.records, self.rows, chance, told, by_chance=["r1"]), {"r1": ("cash", "guess")})

    def test_payments_from_two_accounts_name_neither(self):
        both = [pair("b1 b2", "r1", SEVERAL_PAYMENTS, False)]
        self.assertEqual(answers(self.records, self.rows, both, {"unsure": "card"}), {"r1": (None, None)})
        self.assertEqual(answers(self.records, self.rows, both, {"unsure": "cash"}), {"r1": ("cash", "guess")})

    def test_another_answer_is_refused(self):
        with self.assertRaisesRegex(ValueError, "unsure"):
            paid_from.unsure_answer({"unsure": "maybe"})


class BankRowsTests(unittest.TestCase):
    rows = [
        payment("b1", "2025-03-10", -100, account=CARD),
        payment("b2", "2025-03-11", -100, account=DOLLARS),
        payment("b3", "2025-03-12", 100, account=CARD),
    ]

    def test_a_payment_that_was_added_to_the_app_names_its_account(self):
        content = build([], self.rows, marked=["b2", "b3", "zz-gone"]).content
        self.assertEqual(content["bankRows"], [{"bankRef": "b2", "account": DOLLARS, "basis": "bank"}])

    def test_the_word_of_the_user_wins_over_the_payment(self):
        content = build([], self.rows, marked=["b2"], told={"cash_refs": ["b2", "zz-other"]}).content
        self.assertEqual(
            content["bankRows"],
            [{"bankRef": "b2", "account": "cash", "basis": "chosen"}, {"bankRef": "zz-other", "account": "cash", "basis": "chosen"}],
        )
        self.assertEqual([account["key"] for account in content["accounts"]], ["cash"])


class AccountTests(unittest.TestCase):
    def test_each_account_has_its_own_name(self):
        rows = [
            payment("b1", "2025-03-10", -100, account=DOLLARS),
            payment("b2", "2025-03-10", -100, account=JAR),
            statement_row("u1", "ukrsib-1111"),
            statement_row("u2", "ukrsib-2222"),
        ]
        self.assertEqual(
            names(rows),
            {
                CARD: "Monobank zzcard",
                DOLLARS: "Monobank zzcard USD",
                JAR: "Monobank jar 2",
                "ukrsib-1111": "UKRSIBBANK 1111",
                "ukrsib-2222": "UKRSIBBANK 2222",
            },
        )

    def test_two_accounts_with_one_name_stop_the_run(self):
        with self.assertRaisesRegex(ValueError, "one name"):
            names([statement_row("u1", "ukrsib-a-1111"), statement_row("u2", "ukrsib-b-1111")])

    def test_an_account_with_no_payment_has_a_name_too(self):
        found = names([], [balance("ukrsib-3333", 100), balance(DOLLARS, 0, currency="USD")])
        self.assertEqual(found, {CARD: "Monobank zzcard", DOLLARS: "Monobank zzcard USD", "ukrsib-3333": "UKRSIBBANK 3333"})

    def test_an_account_with_a_balance_is_listed_also_when_it_paid_nothing(self):
        rows = [payment("b1", "2025-12-30", -100, account=DOLLARS)]
        balances = [balance(DOLLARS, 4_200, currency="USD"), balance("ukrsib-3333", -900, "2025-12-30")]
        accounts = {entry["key"]: entry for entry in build([], rows, balances=balances).content["accounts"]}
        self.assertEqual(accounts[DOLLARS]["balance"], {"currency": "USD", "amountMinor": 4_200, "asOf": "2025-12-31"})
        self.assertEqual(accounts["ukrsib-3333"], {
            "key": "ukrsib-3333",
            "name": "UKRSIBBANK 3333",
            "kind": "bank_account",
            "closed": False,
            "balance": {"currency": "UAH", "amountMinor": -900, "asOf": "2025-12-30"},
        })

    def test_an_idle_account_is_closed_only_when_it_is_empty(self):
        rows = [payment("b1", "2025-02-01", -100, account=DOLLARS), payment("b2", "2025-02-01", -100, account=JAR)]
        balances = [balance(DOLLARS, 1, currency="USD"), balance(JAR, 0)]
        accounts = build([], rows, balances=balances).content["accounts"]
        self.assertEqual({entry["key"]: entry["closed"] for entry in accounts}, {DOLLARS: False, JAR: True})

    def test_a_balance_in_a_currency_that_the_app_does_not_know_is_left_out(self):
        self.assertEqual(build([], balances=[balance("zz-985", 100, currency="985")]).content["accounts"], [])

    def test_the_wallet_gets_its_balance_also_when_it_paid_nothing(self):
        money = {"currency": "UAH", "amountMinor": 500, "asOf": "2025-11-30"}
        self.assertEqual(
            build([], wallet=money).content["accounts"],
            [{"key": "cash", "name": "Cash wallet", "kind": "wallet", "closed": False, "balance": money}],
        )

    def test_only_a_named_account_is_listed_with_its_kind_and_whether_it_is_closed(self):
        rows = [
            payment("old", "2025-07-03", -100, account=DOLLARS),
            payment("new", "2025-07-04", -100, account=JAR),
            statement_row("u1", "ukrsib-1111"),
        ]
        records = [raw("r1", "2025-07-03"), raw("r2", "2025-07-04"), raw("r3")]
        accounts = build(records, rows, [pair("old", "r1"), pair("new", "r2")]).content["accounts"]
        self.assertEqual(
            accounts,
            [
                {"key": JAR, "name": "Monobank jar 2", "kind": "savings", "closed": False, "balance": None},
                {"key": DOLLARS, "name": "Monobank zzcard USD", "kind": "bank_account", "closed": True, "balance": None},
                {"key": "cash", "name": "Cash wallet", "kind": "wallet", "closed": False, "balance": None},
            ],
        )


class SummaryTests(unittest.TestCase):
    def test_the_line_counts_each_way_and_holds_no_text(self):
        rows = [payment("b1", "2025-03-10", -100, account=CARD), payment("b2", "2025-03-10", -100, account=CARD)]
        records = [raw("r1"), raw("r2", note="ZZ-other"), raw("r3"), raw("r4"), raw("r5", "2024-01-01")]
        found = build(records, rows, [pair("b1", "r1"), pair("b2", "r2", sure=False)])
        self.assertEqual(
            found.summary(),
            "paid from: 1 proven, 0 probably a card, 2 probably cash, 1 unsure (your answer), 1 outside the bank days",
        )


if __name__ == "__main__":
    unittest.main()
