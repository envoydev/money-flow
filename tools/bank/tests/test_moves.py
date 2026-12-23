import unittest
from datetime import date, datetime

from tools.bank import moves, ukrsib
from tools.bank.match import KYIV, BankRow

SENT = "Переказ коштів на картку іншого банку в UKRSIB online"
FROM_MONO = r"Зарахування грошових коштів з картки на картковий рахунок через Master Card/Visa\ MONO5555\UA\KYIV\Head Off\MONODirect"
FROM_OWN = "Б/г зарахування з іншого рахунку Клієнта"
TO_OWN = "Переказ коштів на власну картку в інтернет-банкінгу"


def ukrsib_row(row_id, day, amount, text, account="ukrsib-1", fee=0):
    when = date(2025, 3, day)
    operation = ukrsib.Operation(row_id, account, "", when, when, "", text, "UAH", amount, amount, fee)
    return ukrsib.bank_row(operation)


def mono_row(row_id, day, amount, mcc=4829, name="ZZ", month=3):
    when = date(2025, month, day)
    time = int(datetime(2025, month, day, 12, tzinfo=KYIV).timestamp())
    return BankRow(row_id, "black-980", time, when, name, name, mcc, "UAH", amount, 0, False, frozenset({("UAH", abs(amount))}))


class OwnPairs(unittest.TestCase):
    def test_money_sent_to_monobank_and_back_is_a_move(self):
        rows = [
            ukrsib_row("u1", 3, -50_000, SENT), mono_row("m1", 3, 50_000),
            ukrsib_row("u2", 9, 20_000, FROM_MONO), mono_row("m2", 8, -20_000),
        ]
        self.assertEqual(moves.own_pairs(rows), [("u1", "m1"), ("m2", "u2")])

    def test_money_between_two_cards_of_one_bank_is_a_move(self):
        rows = [ukrsib_row("a", 3, -50_000, TO_OWN), ukrsib_row("b", 4, 50_000, FROM_OWN, account="ukrsib-2")]
        self.assertEqual(moves.own_pairs(rows), [("a", "b")])

    def test_a_fee_on_top_of_the_amount_does_not_hide_the_move(self):
        rows = [ukrsib_row("a", 3, -50_000, SENT, fee=500), mono_row("m", 3, 50_000)]
        self.assertEqual(moves.own_pairs(rows), [("a", "m")])

    def test_one_credit_is_never_the_other_side_of_two_payments(self):
        rows = [ukrsib_row("a", 3, -50_000, SENT), ukrsib_row("b", 4, -50_000, SENT), mono_row("m", 4, 50_000)]
        self.assertEqual(moves.own_pairs(rows), [("b", "m")])

    def test_purchases_cash_and_far_days_are_no_moves(self):
        rows = [
            ukrsib_row("shop", 3, -50_000, r"Оплата товарів\послуг\ZZTERM01\UA\X\ZZSHOP"),
            ukrsib_row("cash", 3, -50_000, r"Отримання готівки в банкоматі банку\ZZATM001\UA\X\ZZBANK"),
            mono_row("m", 3, 50_000),
            ukrsib_row("sent", 12, -30_000, SENT), mono_row("late", 20, 30_000),
            mono_row("bought", 20, -70_000, mcc=5411), ukrsib_row("got", 20, 70_000, FROM_MONO),
        ]
        self.assertEqual(moves.own_pairs(rows), [])

    def test_a_credit_named_from_monobank_is_no_move_inside_ukrsibbank(self):
        rows = [ukrsib_row("a", 3, -50_000, SENT), ukrsib_row("b", 3, 50_000, FROM_MONO, account="ukrsib-2")]
        self.assertEqual(moves.own_pairs(rows), [])

    def test_two_monobank_rows_are_left_to_their_own_rule(self):
        self.assertEqual(moves.own_pairs([mono_row("a", 3, -50_000), mono_row("b", 3, 50_000)]), [])


class CameBack(unittest.TestCase):
    def test_the_same_sum_from_the_same_person_came_back(self):
        names = [("Zenon Q.", "Від: Quarz Zenon"), ("Quarz Zenon", "Від: Zenon Quarz"), ("ZZ-nick", "Від: ZZ-nick")]
        for paid, received in names:
            rows = [mono_row("out", 3, -50_000, name=paid), mono_row("in", 9, 50_000, name=received)]
            self.assertEqual(moves.came_back(rows), [("out", "in")], paid)

    def test_another_person_sum_or_order_did_not_come_back(self):
        out = mono_row("out", 3, -50_000, name="Zenon Q.")
        others = [
            mono_row("in", 9, 50_000, name="Від: Zenon Wulf"),
            mono_row("in", 9, 50_000, name="Від: Quarz Olha"),
            mono_row("in", 9, 49_900, name="Від: Quarz Zenon"),
            mono_row("in", 2, 50_000, name="Від: Quarz Zenon"),
            mono_row("in", 3, 50_000, name="Від: Quarz Zenon", month=6),
        ]
        for other in others:
            self.assertEqual(moves.came_back([out, other]), [], other)

    def test_a_card_number_names_nobody(self):
        rows = [mono_row("out", 3, -50_000, name="111111****2222"), mono_row("in", 4, 50_000, name="Від: Quarz Zenon")]
        self.assertEqual(moves.came_back(rows), [])

    def test_one_return_closes_one_payment(self):
        rows = [
            mono_row("a", 3, -50_000, name="Zenon Q."), mono_row("b", 5, -50_000, name="Zenon Q."),
            mono_row("in", 6, 50_000, name="Від: Quarz Zenon"),
        ]
        self.assertEqual(moves.came_back(rows), [("b", "in")])


if __name__ == "__main__":
    unittest.main()
