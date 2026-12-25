import subprocess
import unittest
from datetime import date
from unittest import mock

from tools.bank import ukrsib
from tools.bank.match import BankBalance
from tools.sheets.tests import fixtures

LEDGER = """
ZZ Owner
                                         Виписка за картковим рахунком клієнта
                                            за період з 01.03.2025 по 31.03.2025
                                          Інформація про рух коштів по рахунку
      Стан рахунку на 01.03.2025                     Оборот коштів                                 Стан рахунку на 31.03.2025
Доступний овердрафт                   0,00 Поповнення                    {credit} Доступний овердрафт                          0,00
Власні кошти                        {opening} Списання                      {debit} Власні кошти                                 {closing}

                                             Операції за картковим рахунком
    Дата         Дата                                 Опис операції                                  Операція             Сума в валюті
  операції     розрахунку                                                                    Валюта        Сума             рахунку
 03.03.2025    04.03.2025 Б/г     зарахування   з іншого рахунку Клієнта                       UAH           1 000,00           1 000,00

 05.03.2025    05.03.2025 Комісія за переказ коштів на картку іншого банку за                  UAH                -5,00           -5,00
                            допомогою UKRSIB online

 06.03.2025    06.03.2025 Виникнення заборгованості, яка не передбачена Договором              UAH                -7,00

                                             Разом списання коштів                                                     -5,00
                                             Разом поповнень                                                       1 000,00
                                             Операції за платіжними картками
   Дата         Дата            Код                         Опис операції                            Операція             Сума в валюті
  операції    розрахунку    авторизації                                                        Валюта      Сума             рахунку
MASTERCARD GOLD 111111****2222 ZZ OWNER
 07.03.2025   09.03.2025       12345Z      Оплата                                              UAH              -200,50         -200,50
                                          товарів\\послуг\\ZZTERM01\\UA\\ZZCITY\\Ne\\ZZSH
                                          OPNAME
 08.03.2025   09.03.2025       123456     Зарахування грошових коштів з картки на             UAH              100,00          100,00
                                          картковий рахунок через Master Card/Visa\\
\f                                             Операції за платіжними картками
   Дата         Дата            Код                         Опис операції                            Операція             Сума в валюті
  операції    розрахунку    авторизації                                                        Валюта      Сума             рахунку
                                          MONO5555\\UA\\KYIV\\Head Off\\MONODirect
                                                            Разом списання коштів                                         -200,50
                                                            Разом поповнень                                                100,00
VISA ZZ 111111****3333 ZZ OWNER
 10.03.2025   11.03.2025       123457     Оплата                                              USD              -10,00         -400,00
                                          товарів\\послуг\\ZZTERM01\\US\\ZZ\\ZZABROAD
                                                            Разом списання коштів                                         -400,00
                                                            Разом поповнень                                                0,00
"""
CREDIT = """
                                           Виписка за картковим рахунком клієнта
                                                 з 01.03.2025 по 31.03.2025
        Баланс             На початок     Зарахувань         Списань        На кінець        Мінімальний
 Всього                       {opening}           500,00           300,00        0,00       Всього                      0,00          0,00
                                                    Операції за картковим рахунком
    Дата             Дата                                Опис операції                     Сума у валюті      Валюта          Сума комісії
   операції        списання                                                                 операції       операції         (UAH)
 02.03.2025       02.03.2025      Переказ коштів на власну картку 111111****2222 в            -100,00          UAH             2,00
                                           інтернет-банкінгу
 02.03.2025       03.03.2025          Зарахування миттєвого переказу                           500,00          UAH             0,00
 03.03.2025       03.03.2025               Стандартні відсотки                                  30,00           UAH             0,00
                                 Операції з використанням платіжної картки
111111****4444
   Дата         Дата          Код                Опис операції              Сума у       Валюта       Сума у       Сума
  операції    списання     авторизації                                      валюті      транзакції    валюті      комісії
 04.03.2025   05.03.2025    123456       Отримання готівки в банкоматі -200,00         UAH        -200,00    10,00
                                         банку\\ZZATM001\\UA\\ZZTO
                                             WN\\NE\\ZZBANK
Вклади гарантуються відповідно до Закону України "Про систему гарантування вкладів
"""


def ledger(credit="1 100,00", debit="605,50", opening="0,00", closing="494,50"):
    return LEDGER.format(credit=credit, debit=debit, opening=opening, closing=closing)


class LedgerStatement(unittest.TestCase):
    def setUp(self):
        self.statement = ukrsib.parse(ledger(), "st-2")

    def test_reads_every_operation_that_moved_money(self):
        found = [(o.day, o.posted, o.amount, o.fee) for o in self.statement.operations]
        self.assertEqual(
            found,
            [
                (date(2025, 3, 3), date(2025, 3, 4), 100_000, 0),
                (date(2025, 3, 5), date(2025, 3, 5), -500, 0),
                (date(2025, 3, 7), date(2025, 3, 9), -20_050, 0),
                (date(2025, 3, 8), date(2025, 3, 9), 10_000, 0),
                (date(2025, 3, 10), date(2025, 3, 11), -40_000, 0),
            ],
        )
        self.assertEqual(self.statement.problems, [])
        self.assertEqual((self.statement.first_day, self.statement.last_day), (date(2025, 3, 1), date(2025, 3, 31)))

    def test_joins_a_description_over_lines_and_pages(self):
        texts = [o.text for o in self.statement.operations]
        self.assertEqual(texts[0], "Б/г зарахування з іншого рахунку Клієнта")
        self.assertEqual(texts[2], r"Оплата товарів\послуг\ZZTERM01\UA\ZZCITY\Ne\ZZSHOPNAME")
        self.assertEqual(
            texts[3], r"Зарахування грошових коштів з картки на картковий рахунок через Master Card/Visa\ MONO5555\UA\KYIV\Head Off\MONODirect"
        )

    def test_keeps_the_card_and_the_foreign_amount(self):
        abroad = self.statement.operations[-1]
        self.assertEqual((abroad.card, abroad.currency, abroad.paid_abroad), ("3333", "USD", -1_000))
        self.assertEqual(self.statement.operations[0].card, "")

    def test_a_lost_operation_is_a_problem(self):
        text = "\n".join(line for line in ledger().splitlines() if "12345Z" not in line)
        self.assertTrue(ukrsib.parse(text, "st-2").problems)

    def test_a_wrong_turnover_is_a_problem(self):
        self.assertTrue(ukrsib.parse(ledger(debit="605,51"), "st-2").problems)

    def test_a_wrong_end_balance_is_a_problem(self):
        self.assertTrue(ukrsib.parse(ledger(closing="494,51"), "st-2").problems)

    def test_an_overdraft_that_the_bank_takes_back_moves_no_money(self):
        line = " 06.03.2025    06.03.2025 Погашення заборгованості, яка не передбачена Договором               UAH                -7,00           -7,00\n"
        head, tail = ledger(debit="612,50").split("                                             Разом списання коштів", 1)
        text = head + line + "                                             Разом списання коштів" + tail.replace(" -5,00\n", " -12,00\n", 1)
        self.assertEqual(ukrsib.parse(text, "st-2").problems, [])


class CreditStatement(unittest.TestCase):
    def test_reads_the_fee_beside_the_amount_and_the_interest_as_a_charge(self):
        statement = ukrsib.parse(CREDIT.format(opening="158,00"), "st-1")
        self.assertEqual(
            [(o.amount, o.fee, o.card) for o in statement.operations],
            [(-10_000, 200, ""), (50_000, 0, ""), (-3_000, 0, ""), (-20_000, 1_000, "4444")],
        )
        self.assertEqual(statement.operations[3].text, r"Отримання готівки в банкоматі банку\ZZATM001\UA\ZZTOWN\NE\ZZBANK")
        self.assertEqual(statement.problems, [])

    def test_a_debt_that_does_not_end_as_printed_is_a_problem(self):
        self.assertTrue(ukrsib.parse(CREDIT.format(opening="158,01"), "st-1").problems)


class Identity(unittest.TestCase):
    def test_equal_operations_of_one_day_have_their_own_stable_ids(self):
        line = " 03.03.2025    04.03.2025 Б/г     зарахування   з іншого рахунку Клієнта                       UAH           1 000,00           1 000,00\n"
        text = ledger(credit="2 100,00", closing="1 494,50").replace(line, line * 2, 1)
        first, second = (ukrsib.parse(text, "st-2").operations for _ in range(2))
        self.assertEqual(len({o.id for o in first}), len(first))
        self.assertEqual([o.id for o in first], [o.id for o in second])


class Loading(unittest.TestCase):
    def setUp(self):
        self.folder = fixtures.temp_dir(self)

    def load(self, **answer):
        (self.folder / "statement-1.pdf").write_bytes(b"")
        with mock.patch.object(subprocess, "run", **answer):
            return ukrsib.load(self.folder)

    def test_a_fee_beside_an_amount_is_a_row_of_its_own(self):
        text = "UA" + "1" * 23 + "9999\n" + CREDIT.format(opening="158,00")
        rows, problems = self.load(return_value=mock.Mock(stdout=text.encode()))
        self.assertEqual(problems, [])
        self.assertEqual([row.amount for row in rows], [-10_000, -200, 50_000, -3_000, -20_000, -1_000])
        self.assertEqual([row.is_fee for row in rows], [False, True, False, True, False, True])
        self.assertEqual(len({row.id for row in rows}), 6)

    def test_a_folder_with_no_statement_is_a_problem(self):
        self.assertEqual(ukrsib.load(self.folder), ([], ["no statement (*.pdf) in the folder"]))

    def test_a_statement_that_cannot_be_read_is_a_problem(self):
        for error in (FileNotFoundError(), subprocess.CalledProcessError(1, "pdftotext")):
            rows, problems = self.load(side_effect=error)
            self.assertEqual((rows, len(problems)), ([], 1))
            self.assertIn("statement-1.pdf: pdftotext", problems[0])


class EndBalances(unittest.TestCase):
    def setUp(self):
        self.folder = fixtures.temp_dir(self)

    def end_balances(self, *texts):
        for number, _ in enumerate(texts):
            (self.folder / f"statement-{number}.pdf").write_bytes(b"")
        answers = [mock.Mock(stdout=text.encode()) for text in texts]
        with mock.patch.object(subprocess, "run", side_effect=answers):
            return ukrsib.end_balances(self.folder)

    def test_an_account_has_its_own_funds_at_the_end_of_the_period(self):
        found = self.end_balances(f"UA{'1' * 23}2222\n{ledger()}")
        self.assertEqual(found, [BankBalance("ukrsib-2222", "UAH", 49_450, date(2025, 3, 31))])

    def test_a_credit_card_has_its_debt_below_zero(self):
        text = CREDIT.format(opening="183,00").replace("300,00        0,00 ", "300,00        25,00 ")
        found = self.end_balances(f"UA{'1' * 23}4444\n{text}")
        self.assertEqual(found, [BankBalance("ukrsib-4444", "UAH", -2_500, date(2025, 3, 31))])

    def test_the_statement_that_ends_last_counts(self):
        number = f"UA{'1' * 23}2222\n"
        later = ledger(closing="7,00").replace("31.03.2025", "30.04.2025")
        found = self.end_balances(number + later, number + ledger())
        self.assertEqual(found, [BankBalance("ukrsib-2222", "UAH", 700, date(2025, 4, 30))])

    def test_a_folder_with_no_statement_has_no_balance(self):
        self.assertEqual(self.end_balances(), [])


class PrivateTexts(unittest.TestCase):
    def test_takes_the_places_shops_and_notes_and_leaves_the_words_of_the_bank(self):
        texts = (
            r"Оплата товарів\послуг\ZZTERM01\UA\ZZCITY\Ne\ZZSHOPNAME",
            "Поповнення рахунку безготівковим перерахуванням ____________ ZZ-note of the payer",
            r"Зарахування грошових коштів з картки на картковий рахунок через Master Card/Visa\ MONO5555\UA\KYIV\Head Off\MONODirect",
            "Стандартні відсотки",
        )
        self.assertEqual(ukrsib.private_texts(texts), ["ZZ-note of the payer", "ZZCITY", "ZZSHOPNAME", "ZZTERM01"])


class Kinds(unittest.TestCase):
    def test_says_what_the_bank_did(self):
        cases = {
            "Б/г зарахування з іншого рахунку Клієнта": ukrsib.OWN,
            "Переказ коштів на власну картку 111111****2222 в інтернет-банкінгу": ukrsib.OWN,
            "Зарахування переказу з власної картки в інтернет-банкінгу": ukrsib.OWN,
            "Переказ коштів на картку іншого банку в UKRSIB online": ukrsib.TO_OTHER_BANK,
            "Б/г перерахування на рахунок в іншому банку - інтернет-банкінг": ukrsib.TO_OTHER_BANK,
            "Перерахування миттєвого переказу ____ Поповнення рахунку": ukrsib.TO_OTHER_BANK,
            r"Переказ грошових коштів з картки на картку в UKRSIB online\USB_P2P\UA\KYIV\UKSIBBAN\UKRSIB_ONLINE": ukrsib.TO_CARD,
            r"Зарахування грошових коштів з картки на картковий рахунок через Master Card/Visa\ MONO5555\UA\KYIV\Head Off\MONODirect": ukrsib.FROM_CARD,
            r"Отримання готівки в банкоматі банку\ZZATM001\UA\X\ZZBANK": ukrsib.CASH,
            "Поповнення готівковими коштами через банкомат": ukrsib.CASH_IN,
            r"Оплата товарів\послуг\ZZTERM01\UA\X\ZZSHOP": ukrsib.PURCHASE,
            "Оплата послуг мобільного зв'язку за допомогою інтернет-банкінгу": ukrsib.PURCHASE,
            "Комісія за переказ коштів на власну картку": ukrsib.FEE,
            "Платіж за тарифний план (комісія за обслуговування рахунків)": ukrsib.FEE,
            "Стандартні відсотки": ukrsib.FEE,
            "Поповнення рахунку безготівковим перерахуванням ____ ZZ": ukrsib.INCOME,
            "Погашення заборгованості, яка не передбачена Договором": ukrsib.OVERDRAFT,
            "Щось нове": ukrsib.OTHER,
        }
        self.assertEqual({text: ukrsib.kind_of(text) for text in cases}, cases)

    def test_names_the_shop(self):
        self.assertEqual(ukrsib.shop_of(r"Оплата товарів\послуг\ZZTERM01\UA\ZZCITY\Ne\ZZSHOPNAME"), "ZZSHOPNAME")
        self.assertEqual(ukrsib.shop_of("Стандартні відсотки"), "Стандартні відсотки")


if __name__ == "__main__":
    unittest.main()
