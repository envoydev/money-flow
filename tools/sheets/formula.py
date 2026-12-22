import re
from decimal import Decimal, InvalidOperation

from openpyxl.utils.cell import column_index_from_string, coordinate_from_string, get_column_letter

TOKEN = re.compile(r"""
    (?P<space>\s+)
  | (?P<string>"(?:[^"]|"")*")
  | (?P<ref>(?:(?:'(?:[^']|'')+'|[^\W\d][\w.]*)!)?\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)
  | (?P<colrange>(?:(?:'(?:[^']|'')+'|[^\W\d][\w.]*)!)?\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![\w(]))
  | (?P<number>\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)
  | (?P<name>[A-Za-z_][A-Za-z0-9_.]*)
  | (?P<op><=|>=|<>|[-+*/&=<>(),:])
""", re.VERBOSE)


class Unsupported(Exception):
    pass


class Ref:
    """The cells of a range; None stands for the formula's own cell, so two ranges stay in step."""

    def __init__(self, sheet: str, cells: list[str | None]):
        self.sheet = sheet
        self.cells = cells


def tokenize(text: str) -> list[tuple[str, str]]:
    tokens, position = [], 0
    while position < len(text):
        match = TOKEN.match(text, position)
        if not match:
            raise Unsupported(f"cannot read the formula at position {position}")
        kind = match.lastgroup
        if kind != "space":
            tokens.append((kind, match.group()))
        position = match.end()
    return tokens


def split_sheet(text: str, default: str) -> tuple[str, str]:
    if "!" not in text:
        return default, text
    sheet, rest = text.rsplit("!", 1)
    return (sheet[1:-1].replace("''", "'") if sheet.startswith("'") else sheet), rest


def expand(sheet: str, ref: str, max_row: int, exclude: tuple[str, str] | None = None) -> Ref:
    ref = ref.replace("$", "")
    if ":" not in ref:
        return Ref(sheet, [ref])
    first, last = ref.split(":")
    if first.isalpha():
        first, last = f"{first}1", f"{last}{max_row}"
    first_col, first_row = coordinate_from_string(first)
    last_col, last_row = coordinate_from_string(last)
    cells = [f"{get_column_letter(col)}{row}"
             for col in range(column_index_from_string(first_col), column_index_from_string(last_col) + 1)
             for row in range(first_row, last_row + 1)]
    return Ref(sheet, [None if (sheet, cell) == exclude else cell for cell in cells])


class Evaluator:
    """Evaluates the formula shapes the sheets use, exactly, over a cell-value callback."""

    def __init__(self, value_of, max_row_of):
        self.value_of = value_of
        self.max_row_of = max_row_of
        self.tokens: list[tuple[str, str]] = []
        self.position = 0
        self.sheet = self.coordinate = ""

    def evaluate(self, formula: str, sheet: str, coordinate: str):
        # value_of evaluates a cell that is a formula too, in the middle of the outer one
        outer = self.tokens, self.position, self.sheet, self.coordinate
        try:
            return self._evaluate(formula, sheet, coordinate)
        finally:
            self.tokens, self.position, self.sheet, self.coordinate = outer

    def _evaluate(self, formula: str, sheet: str, coordinate: str):
        self.tokens = tokenize(formula.lstrip("="))
        self.position = 0
        self.sheet, self.coordinate = sheet, coordinate
        result = self.comparison()
        if self.position != len(self.tokens):
            raise Unsupported("trailing tokens")
        return self.scalar(result)

    def peek(self):
        return self.tokens[self.position] if self.position < len(self.tokens) else (None, None)

    def take(self, value=None):
        token = self.peek()
        if value is not None and token[1] != value:
            raise Unsupported(f"expected {value}")
        self.position += 1
        return token

    def comparison(self):
        left = self.concat()
        while self.peek()[1] in ("=", "<>", "<", ">", "<=", ">="):
            op = self.take()[1]
            left = self.elementwise(left, self.concat(), op)
        return left

    def concat(self):
        left = self.additive()
        while self.peek()[1] == "&":
            self.take()
            left = f"{self.text(left)}{self.text(self.additive())}"
        return left

    def additive(self):
        left = self.multiplicative()
        while self.peek()[1] in ("+", "-"):
            op = self.take()[1]
            left = self.elementwise(left, self.multiplicative(), op)
        return left

    def multiplicative(self):
        left = self.unary()
        while self.peek()[1] in ("*", "/"):
            op = self.take()[1]
            left = self.elementwise(left, self.unary(), op)
        return left

    def unary(self):
        if self.peek()[1] in ("-", "+"):
            op = self.take()[1]
            value = self.unary()
            return self.elementwise(Decimal(0), value, op)
        return self.primary()

    def primary(self):
        kind, text = self.take()
        if kind == "number":
            return Decimal(text)
        if kind == "string":
            return text[1:-1].replace('""', '"')
        if kind in ("ref", "colrange"):
            sheet, ref = split_sheet(text, self.sheet)
            return expand(sheet, ref, self.max_row_of(sheet), exclude=(self.sheet, self.coordinate))
        if text == "(":
            value = self.comparison()
            self.take(")")
            return value
        if kind == "name":
            upper = text.upper()
            if upper in ("TRUE", "FALSE") and self.peek()[1] != "(":
                return upper == "TRUE"
            self.take("(")
            args = []
            while self.peek()[1] != ")":
                args.append(self.comparison())
                if self.peek()[1] == ",":
                    self.take()
            self.take(")")
            return self.call(upper, args)
        raise Unsupported(f"unexpected token {text}")

    def cell_value(self, sheet: str, coordinate: str):
        return self.value_of(sheet, coordinate)

    def values(self, value) -> list:
        if isinstance(value, Ref):
            return [None if cell is None else self.cell_value(value.sheet, cell) for cell in value.cells]
        return value if isinstance(value, list) else [value]

    def single(self, value):
        return self.cell_value(value.sheet, value.cells[0]) if isinstance(value, Ref) and len(value.cells) == 1 else value

    def scalar(self, value):
        if isinstance(value, Ref):
            if len(value.cells) != 1:
                raise Unsupported("a range where one value is needed")
            return self.cell_value(value.sheet, value.cells[0])
        if isinstance(value, list):
            raise Unsupported("an array where one value is needed")
        return value

    def number(self, value) -> Decimal:
        value = self.scalar(value)
        if value is None or value == "":
            return Decimal(0)
        if isinstance(value, bool):
            return Decimal(int(value))
        if isinstance(value, Decimal):
            return value
        try:
            return Decimal(value)
        except InvalidOperation:
            raise Unsupported("text where a number is needed")

    def text(self, value) -> str:
        value = self.scalar(value)
        if isinstance(value, Decimal):
            return format(value.normalize(), "f")
        return "" if value is None else str(value)

    def elementwise(self, left, right, op):
        left, right = self.single(left), self.single(right)
        if isinstance(left, (Ref, list)) or isinstance(right, (Ref, list)):
            lefts, rights = self.values(left), self.values(right)
            if len(lefts) == 1:
                lefts = lefts * len(rights)
            if len(rights) == 1:
                rights = rights * len(lefts)
            return [self.apply(a, b, op) for a, b in zip(lefts, rights)]
        return self.apply(self.scalar(left), self.scalar(right), op)

    def apply(self, left, right, op):
        if op in ("+", "-", "*", "/"):
            a, b = self.number(left), self.number(right)
            if op == "/":
                if b == 0:
                    raise Unsupported("division by zero")
                return a / b
            return a + b if op == "+" else a - b if op == "-" else a * b
        if isinstance(left, str) or isinstance(right, str):
            a, b = self.text(left).casefold(), self.text(right).casefold()
        else:
            a, b = self.number(left), self.number(right)
        return {"=": a == b, "<>": a != b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[op]

    def call(self, name: str, args: list):
        if name == "SUM":
            return sum((self.number(v) for arg in args for v in self.values(arg) if isinstance(v, Decimal)), Decimal(0))
        if name == "ABS":
            if isinstance(args[0], (Ref, list)):
                return [abs(self.number(v)) for v in self.values(args[0])]
            return abs(self.number(args[0]))
        if name == "SUMIF":
            sum_range = args[2] if len(args) > 2 else args[0]
            return self.sum_if(sum_range, [(args[0], args[1])])
        if name == "SUMIFS":
            return self.sum_if(args[0], list(zip(args[1::2], args[2::2])))
        if name == "SUMPRODUCT":
            columns = [[self.number(v) for v in self.values(arg)] for arg in args]
            return sum((self.product(row) for row in zip(*columns)), Decimal(0))
        if name == "ROW":
            return Decimal(coordinate_from_string(self.coordinate)[1])
        if name == "COLUMN":
            return Decimal(column_index_from_string(coordinate_from_string(self.coordinate)[0]))
        if name == "ADDRESS":
            return f"${get_column_letter(int(self.number(args[1])))}${int(self.number(args[0]))}"
        if name == "INDIRECT":
            sheet, ref = split_sheet(self.text(args[0]), self.sheet)
            return expand(sheet, ref, self.max_row_of(sheet), exclude=(self.sheet, self.coordinate))
        raise Unsupported(f"function {name}")

    @staticmethod
    def product(row) -> Decimal:
        result = Decimal(1)
        for value in row:
            result *= value
        return result

    def sum_if(self, sum_range, criteria) -> Decimal:
        sums = self.values(sum_range)
        keep = [True] * len(sums)
        for criteria_range, criterion in criteria:
            target = self.scalar(criterion)
            values = self.values(criteria_range)
            if len(values) > len(sums):
                raise Unsupported("a sum range shorter than its criteria range")
            keep = [kept and self.matches(value, target) for kept, value in zip(keep, values)]
        return sum((v for v, k in zip(sums, keep) if k and isinstance(v, Decimal)), Decimal(0))

    @staticmethod
    def matches(value, target) -> bool:
        operator = re.match(r"^(<=|>=|<>|<|>|=)(.*)$", target) if isinstance(target, str) else None
        if operator:
            try:
                bound = Decimal(operator.group(2))
            except InvalidOperation:
                raise Unsupported("a text operator criterion")
            if not isinstance(value, Decimal):
                return False
            return {"<": value < bound, ">": value > bound, "<=": value <= bound, ">=": value >= bound,
                    "=": value == bound, "<>": value != bound}[operator.group(1)]
        if isinstance(target, bool) or isinstance(value, bool):
            return value is target
        if isinstance(target, str) or isinstance(value, str):
            return isinstance(value, str) and isinstance(target, str) and value.lower() == target.lower()
        return value == target
