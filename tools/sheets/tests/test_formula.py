import unittest
from decimal import Decimal

from tools.sheets.formula import Evaluator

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


if __name__ == "__main__":
    unittest.main()
