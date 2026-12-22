import unittest
from decimal import Decimal

from tools.sheets.formula import Evaluator, Unsupported

CELLS = {"B2": Decimal(10), "B5": Decimal(3), "B6": Decimal(-2), "B7": Decimal(-4), "C5": True, "C6": True, "C7": False, "B12": Decimal(100), "E3": Decimal("0.1")}


def evaluate(formula: str, coordinate: str = "Z1") -> Decimal:
    return Evaluator(lambda sheet, cell: CELLS.get(cell), lambda sheet: 20).evaluate(formula, "S", coordinate)


class FormulaTests(unittest.TestCase):
    def test_subtracts_a_sum_from_a_single_cell(self):
        self.assertEqual(evaluate("=(B2 - SUM(B5:B7))"), Decimal(13))

    def test_adds_a_rate_term_read_through_indirect(self):
        self.assertEqual(evaluate('=SUM(INDIRECT(ADDRESS(5,COLUMN())&":"&ADDRESS(ROW()-1,COLUMN()))) + B12 * INDIRECT(ADDRESS(ROW()-1, COLUMN()))', "B8"),
                         Decimal("-3") + Decimal(100) * Decimal(-4))

    def test_sums_with_an_operator_criterion(self):
        self.assertEqual(evaluate('=-SUMIF(B5:B7,"<0")'), Decimal(6))
        self.assertEqual(evaluate('=-SUMIFS(B5:B7, C5:C7, TRUE, B5:B7, "<0")'), Decimal(2))

    def test_goes_on_with_the_outer_formula_after_a_cell_that_is_a_formula_too(self):
        formulas = {"C1": "=ROW()+B5"}

        def value_of(sheet, cell):
            return evaluator.evaluate(formulas[cell], sheet, cell) if cell in formulas else CELLS.get(cell)

        evaluator = Evaluator(value_of, lambda sheet: 20)

        self.assertEqual(evaluator.evaluate("=C1*B2+ROW()", "S", "Z7"), Decimal(47))

    def test_keeps_two_ranges_in_step_when_one_holds_the_formula_itself(self):
        self.assertEqual(evaluate("=SUMIF(C5:C7, TRUE, B5:B7)", "C5"), Decimal(-2))

    def test_sums_no_cell_past_the_end_of_the_criteria(self):
        self.assertEqual(evaluate("=SUMIF(C5:C6, TRUE, B5:B12)"), Decimal(1))

    def test_refuses_a_sum_range_shorter_than_its_criteria(self):
        with self.assertRaises(Unsupported):
            evaluate("=SUMIF(C5:C7, TRUE, B5:B6)")

    def test_compares_texts_as_the_sheet_does(self):
        self.assertIs(evaluate('=B9=""'), True)
        self.assertIs(evaluate('="ZZ-Paid"="zz-paid"'), True)
        self.assertIs(evaluate('="a"<>"b"'), True)


if __name__ == "__main__":
    unittest.main()
