import unittest
from dataclasses import replace

from tools.bank.labels import Precision, label_changes, learn, purchase_labels
from tools.bank.match import SAME_DAY, SEVERAL_PAYMENTS, SEVERAL_RECORDS, Match
from tools.bank.tests.test_match import payment, record

FOOD, FUEL, KIN, LIST_NAME = "ZZ-Food", "ZZ-Fuel", "ZZ-Kin", "Everyday"


class Book:
    """Bank rows and records that are matched one to one."""

    def __init__(self):
        self.rows, self.records, self.matches = [], [], []

    def add(self, tags, code=5411, shop=None, sure=True, **fields):
        number = len(self.rows)
        row_id, record_id = f"b{number}", f"r{number}"
        self.rows.append(payment(row_id, "2025-03-10", -1000, mcc=code, description=shop or f"ZZ-shop {number}"))
        self.records.append(record(record_id, "2025-03-10", "10", tags=list(tags), **fields))
        self.matches.append(Match((row_id,), (record_id,), SAME_DAY, sure))
        return record_id

    def add_many(self, count, tags, **fields):
        for _ in range(count):
            self.add(tags, **fields)

    def add_context(self):
        for code in range(100, 110):
            self.add([KIN], code=code)

    def change(self, rejected=frozenset()):
        rules = learn(self.matches, self.rows, self.records, rejected)
        return label_changes(self.matches, self.rows, self.records, rules)

    def rules(self, rejected=frozenset()):
        return learn(self.matches, self.rows, self.records, rejected)


class LearnTests(unittest.TestCase):
    def test_a_label_over_many_codes_is_a_context_label(self):
        book = Book()
        book.add_context()
        book.add_many(8, [FOOD])
        book.add_many(2, [FOOD], code=5499)
        self.assertEqual(book.rules().context, frozenset({KIN}))

    def test_a_code_needs_five_matches_and_ninety_percent(self):
        few, mixed = Book(), Book()
        few.add_many(4, [FOOD])
        few_id = few.add([LIST_NAME])
        mixed.add_many(8, [FOOD])
        mixed.add_many(2, [FUEL])
        mixed_id = mixed.add([LIST_NAME])
        self.assertNotIn(few_id, few.change().additions)
        self.assertNotIn(mixed_id, mixed.change().additions)

    def test_a_kind_of_rule_that_is_often_wrong_adds_nothing(self):
        weak, good = Book(), Book()
        for book, shops, wrong in ((weak, 10, 3), (good, 20, 1)):
            for number in range(shops):
                shop, label = f"ZZ-same {number}", f"ZZ-Label {number}"
                book.add([FUEL] if number < wrong else [label], shop=shop)
                book.add_many(2, [label], shop=shop)
        purchase = payment("n", "2025-03-11", -500, description="ZZ-same 9")
        self.assertEqual(weak.rules().precision["shop"], Precision(right=21, wrong=3))
        self.assertEqual(purchase_labels(purchase, weak.rules()), ())
        self.assertEqual(purchase_labels(purchase, good.rules()), ("ZZ-Label 9",))

    def test_the_rules_are_tested_without_the_match_they_predict(self):
        book = Book()
        book.add_many(6, [FOOD])
        self.assertEqual(book.rules().precision["code"], Precision(right=6, wrong=0))


class LabelChangeTests(unittest.TestCase):
    def test_a_record_with_only_a_context_label_gets_the_label_of_its_code(self):
        book = Book()
        book.add_context()
        book.add_many(6, [FOOD])
        target = book.add([KIN])
        first = book.change()
        self.assertEqual(first.additions, {target: ((FOOD, "code: 5411"),)})
        book.records[-1] = replace(book.records[-1], tags=(KIN, FOOD), bank_labels=((FOOD, "code: 5411"),))
        second = book.change()
        self.assertEqual((second.additions, second.kept), (first.additions, 1))
        self.assertEqual(second.agreed, first.agreed)

    def test_a_record_with_only_the_name_of_its_list_or_a_hidden_mark_gets_the_label(self):
        book = Book()
        book.add_many(6, [FOOD])
        ids = [book.add([LIST_NAME]), book.add(["pot", "savings"])]
        self.assertEqual(sorted(book.change().additions), sorted(ids))

    def test_a_record_with_another_label_is_a_conflict_and_stays(self):
        book = Book()
        book.add_many(19, [FOOD])
        target = book.add([FUEL])
        result = book.change()
        self.assertEqual(result.additions, {})
        self.assertEqual([(c.record_id, c.labels) for c in result.conflicts], [(target, (FOOD,))])

    def test_a_match_that_is_not_sure_adds_nothing(self):
        book = Book()
        book.add_many(6, [FOOD])
        book.add([LIST_NAME], sure=False)
        self.assertEqual(book.change().additions, {})

    def test_money_moved_into_a_list_gets_no_label(self):
        book = Book()
        book.add_many(6, [FOOD])
        book.add([LIST_NAME], direction="transfer")
        self.assertEqual(book.change().additions, {})

    def test_the_label_of_the_shop_comes_before_the_label_of_the_code(self):
        book = Book()
        book.add_many(20, [FOOD])
        book.add_many(2, [FUEL], shop="ZZ-pump")
        target = book.add([LIST_NAME], shop="zz-PUMP")
        self.assertEqual(book.change().additions, {target: ((FUEL, "shop: zz-pump"),)})

    def test_transfer_and_cash_codes_never_give_a_label(self):
        book = Book()
        for code in (4829, 6011):
            book.add_many(6, [FOOD], code=code, shop="ZZ-person")
            book.add([LIST_NAME], code=code, shop="ZZ-person")
        self.assertEqual(book.change().additions, {})

    def test_one_record_of_two_payments_gets_both_labels_and_two_records_of_one_payment_none(self):
        book = Book()
        book.add_many(6, [FOOD])
        book.add_many(6, [FUEL], code=5541)
        book.rows += [payment("x1", "2025-03-10", -500), payment("x2", "2025-03-10", -600, mcc=5541)]
        book.rows += [payment("x3", "2025-03-10", -900)]
        book.records += [record(name, "2025-03-10", "9", tags=tags) for name, tags in (("two", ["ZZ-Trip"]), ("a", []), ("b", []))]
        book.matches += [
            Match(("x1", "x2"), ("two",), SEVERAL_PAYMENTS, True),
            Match(("x3",), ("a", "b"), SEVERAL_RECORDS, True),
        ]
        self.assertEqual(book.change().additions, {"two": ((FOOD, "code: 5411"), (FUEL, "code: 5541"))})

    def test_a_label_of_an_earlier_run_stays_when_its_code_is_no_longer_proven(self):
        book = Book()
        book.add_many(4, [FOOD])
        target = book.add([LIST_NAME, FOOD], bank_labels=[{"label": FOOD, "rule": "code: 5411"}])
        self.assertEqual(book.change().additions, {target: ((FOOD, "code: 5411"),)})

    def test_a_rejected_rule_adds_nothing_and_takes_its_earlier_labels_back(self):
        book = Book()
        book.add_many(6, [FOOD])
        book.add([LIST_NAME])
        book.add([LIST_NAME, FOOD], bank_labels=[{"label": FOOD, "rule": "code: 5411"}])
        rejected = frozenset({("code: 5411", FOOD)})
        self.assertEqual(book.change(rejected).additions, {})
        self.assertEqual(purchase_labels(payment("n", "2025-03-11", -500), book.rules(rejected)), ())


class PurchaseLabelTests(unittest.TestCase):
    def test_a_purchase_takes_the_label_of_its_shop_then_of_its_code(self):
        book = Book()
        book.add_many(20, [FOOD])
        book.add_many(2, [FUEL], shop="ZZ-pump")
        rules = book.rules()
        self.assertEqual(purchase_labels(payment("n1", "2025-03-11", -500, description="ZZ-pump"), rules), (FUEL,))
        self.assertEqual(purchase_labels(payment("n2", "2025-03-11", -500, description="ZZ-new"), rules), (FOOD,))

    def test_an_unknown_shop_with_a_code_of_many_labels_gets_no_label(self):
        book = Book()
        book.add_many(5, [FOOD])
        book.add_many(5, [FUEL])
        self.assertEqual(purchase_labels(payment("n", "2025-03-11", -500, description="ZZ-new"), book.rules()), ())


if __name__ == "__main__":
    unittest.main()
