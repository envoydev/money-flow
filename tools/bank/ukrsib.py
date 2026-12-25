"""Reads the text of UKRSIBBANK card statements (`pdftotext -layout`), and proves it against the totals the bank printed."""

import hashlib
import re
import subprocess
from collections import Counter
from dataclasses import dataclass, replace
from datetime import date, datetime
from pathlib import Path

from tools.bank.match import KYIV, BankBalance, BankRow

OWN, TO_OTHER_BANK, TO_CARD, FROM_CARD = "own account", "to another bank", "to a card", "from a card"
CASH, CASH_IN, PURCHASE, FEE, INCOME, OTHER = "cash", "cash in", "purchase", "fee", "money in", "other"
# The bank's own bookkeeping of an overdraft: it takes back what it gave, and no money moves.
OVERDRAFT = "overdraft"
# The first words that fit decide, so a fee for a transfer is a fee and not the transfer.
KIND_WORDS = (
    (OVERDRAFT, r"погашення заборгованості, яка не передбачена"),
    (FEE, r"комісія|платіж за тарифний план|щомісячна плата|стандартні відсотки|внутрішньобанківський платіж"),
    (OWN, r"власн\w+ картк|іншого рахунку клієнта|інший рахунок клієнта"),
    (TO_OTHER_BANK, r"картку іншого банку|рахунок в іншому банку|перерахування миттєвого переказу"),
    (TO_CARD, r"переказ грошових коштів з картки|переказ коштів на картку|рахунок іншого клієнт"),
    (FROM_CARD, r"зарахування грошових коштів з картки|зарахування миттєвого переказу|зарахування переказу з картки"),
    (CASH_IN, r"поповнення готівковими"),
    (CASH, r"отримання готівки"),
    (PURCHASE, r"оплата|повернення коштів за товар"),
    (INCOME, r"поповнення рахунку безготівковим|зарахування бонусних|коригуюче зарахування"),
)

FROM_MONOBANK = "MONODirect"
# A line of underscores parts the words of the bank from the note of the payer.
NOTE = re.compile(r"\s*_{4,}\s*")
LEAST_PRIVATE = 4
# The merchant category codes that monobank gives to the same kinds; the others have none.
CODES = {CASH: 6011, CASH_IN: 6011, PURCHASE: 0, FEE: 0}
TRANSFER_CODE = 4829

DAY = r"\d\d\.\d\d\.\d{4}"
MONEY = r"-?\d{1,3}(?: \d{3})*,\d\d"
START = re.compile(rf"\s*({DAY})\s+({DAY})\s+(?:([0-9A-Z]{{6}})\s+)?(.*)")
LEDGER_TAIL = re.compile(rf"(.*?)\s*\b([A-Z]{{3}})\s+({MONEY})(?:\s+({MONEY}))?\s*")
CREDIT_TAIL = re.compile(rf"(.*?)\s*(?<![\d ])\s*({MONEY})\s+([A-Z]{{3}})\s+(?:({MONEY})\s+)?({MONEY})\s*")
PERIOD = re.compile(rf"з ({DAY}) по ({DAY})")
CARD = re.compile(r"\d{4,6}\*+(\d{4})")
ACCOUNT = re.compile(r"\bUA\d{23}(\d{4})\b")
TOTAL = re.compile(rf"\s*Разом (списання коштів|поповнень)\s+({MONEY})\s*")
SECTION = re.compile(r"\s*Операції (за картковим рахунком|за платіжними картками|з використанням платіжної картки)\s*")
HEADER = re.compile(r"\s*(Дата\s+Дата|операції\s+(розрахунку|списання)|валюті|транзакції|рахунку\s+UAH)\b.*")
END = re.compile(r"\s*(Разом |Вклади гарантуються)")
NO_ACCOUNT_AMOUNT = "Виникнення заборгованості"
# The credit card statement prints this charge with no minus.
INTEREST = "Стандартні відсотки"


@dataclass(frozen=True)
class Operation:
    id: str
    statement: str
    card: str
    day: date
    posted: date
    code: str
    text: str
    currency: str
    paid_abroad: int
    amount: int
    fee: int


@dataclass(frozen=True)
class Statement:
    name: str
    first_day: date
    last_day: date
    operations: list[Operation]
    problems: list[str]
    # The user's own money on the last day, below 0 for a debt; None when the statement does not print it.
    end: int | None


def kind_of(text: str) -> str:
    folded = text.casefold()
    return next((kind for kind, words in KIND_WORDS if re.search(words, folded)), OTHER)


def private_texts(texts) -> list[str]:
    """The places, shops and notes of the statements, without the words that the bank writes for everybody."""
    found = set()
    for text in texts:
        words, *notes = NOTE.split(text)
        found.update(note.strip() for note in notes)
        if FROM_MONOBANK not in words:
            place = words.removeprefix(r"Оплата товарів\послуг").split("\\")[1:]
            found.update(part.strip() for part in place)
    return sorted(text for text in found if len(text) >= LEAST_PRIVATE)


def shop_of(text: str) -> str:
    return text.rsplit("\\", 1)[-1].strip() if kind_of(text) == PURCHASE else text


def load(folder: Path) -> tuple[list[BankRow], list[str]]:
    """The operations of every statement in the folder, and what is wrong with the statements."""
    statements, problems = _statements(folder)
    rows = {}
    for statement in statements:
        moved_money = [o for o in statement.operations if kind_of(o.text) != OVERDRAFT]
        rows |= {part.id: bank_row(part) for operation in moved_money for part in _with_fee(operation)}
    return list(rows.values()), problems


def end_balances(folder: Path) -> list[BankBalance]:
    """The money on each account at the end of its latest statement."""
    statements, _ = _statements(folder)
    latest = {statement.name: statement for statement in sorted(statements, key=lambda one: one.last_day)}
    return [BankBalance(name, "UAH", one.end, one.last_day) for name, one in latest.items() if one.end is not None]


def _statements(folder: Path) -> tuple[list[Statement], list[str]]:
    statements, problems = [], []
    paths = sorted(folder.glob("*.pdf"))
    if not paths:
        return [], ["no statement (*.pdf) in the folder"]
    for path in paths:
        try:
            done = subprocess.run(["pdftotext", "-layout", "-enc", "UTF-8", str(path), "-"], capture_output=True, check=True)
        except (OSError, subprocess.CalledProcessError) as error:
            problems.append(f"{path.name}: pdftotext did not read it ({type(error).__name__})")
            continue
        text = done.stdout.decode("utf-8")
        account = ACCOUNT.search(text)
        if account is None:
            problems.append(f"{path.name}: no account number")
            continue
        statement = parse(text, f"ukrsib-{account[1]}")
        problems += statement.problems
        statements.append(statement)
    return statements, problems


def _with_fee(operation: Operation) -> list[Operation]:
    """The operation and the fee printed beside it, which the account pays on top of the amount."""
    if not operation.fee:
        return [operation]
    text = f"Комісія: {operation.text}"
    return [operation, replace(operation, id=f"{operation.id}-fee", text=text, currency="UAH", paid_abroad=-operation.fee, amount=-operation.fee, fee=0)]


def bank_row(operation: Operation) -> BankRow:
    kind = kind_of(operation.text)
    noon = datetime(operation.day.year, operation.day.month, operation.day.day, 12, tzinfo=KYIV)
    paid = abs(operation.amount)
    return BankRow(
        id=operation.id,
        account=operation.statement,
        time=int(noon.timestamp()),
        day=operation.day,
        description=shop_of(operation.text),
        text=operation.text,
        mcc=CODES.get(kind, TRANSFER_CODE),
        currency="UAH",
        amount=operation.amount,
        balance=0,
        hold=False,
        values=frozenset({("UAH", paid), ("UAH", paid + operation.fee), (operation.currency, abs(operation.paid_abroad))}),
        kind=kind,
        is_fee=kind == FEE,
    )


def _minor(text: str) -> int:
    return int(text.replace(" ", "").replace(",", ""))


def _day(text: str) -> date:
    return date(int(text[6:]), int(text[3:5]), int(text[:2]))


class _Reader:
    def __init__(self, text: str, name: str) -> None:
        self.name = name
        self.lines = text.replace("\f", "").splitlines()
        self.is_credit = "Мінімальний" in text
        self.operations: list[Operation] = []
        self.problems: list[str] = []
        self.seen: Counter = Counter()
        self.section_start = 0
        self.card = ""
        self.head = None
        self.parts: list[str] = []

    def read(self) -> None:
        in_operations = False
        for line in self.lines:
            if SECTION.fullmatch(line):
                if not in_operations or "картк" in line and "рахунком" not in line and not self.card:
                    self._close()
                in_operations = True
                continue
            if not in_operations or not line.strip() or HEADER.fullmatch(line):
                continue
            self._line(line)
        self._close()

    def _line(self, line: str) -> None:
        total = TOTAL.fullmatch(line)
        start = START.fullmatch(line)
        if total:
            self._close()
            self._check_section(total[1], _minor(total[2]))
        elif END.match(line):
            self._close()
        elif start:
            self._close()
            self._open(start)
        elif (card := CARD.search(line)) and not line.startswith(" " * 20):
            self._close()
            self.card, self.section_start = card[1], len(self.operations)
        elif self.head:
            self.parts.append(line.strip())

    def _open(self, start: re.Match) -> None:
        tail = (CREDIT_TAIL if self.is_credit else LEDGER_TAIL).fullmatch(start[4])
        if tail is None:
            self.problems.append(f"{self.name}: an operation of {start[1]} has no amount that can be read")
            return
        if self.is_credit:
            text, abroad, currency, amount, fee = tail.groups()
            amount = amount or abroad
        else:
            text, currency, abroad, amount = tail.groups()
            fee = "0,00"
        self.head = (start, currency, abroad, amount, fee)
        self.parts = [text.strip()]

    def _close(self) -> None:
        if self.head is None:
            return
        start, currency, abroad, amount, fee = self.head
        self.head = None
        text = _joined(self.parts)
        if amount is None:
            if not text.startswith(NO_ACCOUNT_AMOUNT):
                self.problems.append(f"{self.name}: an operation of {start[1]} has no amount in the currency of the account")
            return
        key = (self.name, self.card, start[1], start[2], start[3] or "", abroad, amount, text)
        self.seen[key] += 1
        sign = -1 if text.startswith(INTEREST) and not amount.startswith("-") else 1
        self.operations.append(
            Operation(
                id="ukrsib-" + hashlib.sha256(repr((key, self.seen[key])).encode()).hexdigest()[:20],
                statement=self.name,
                card=self.card,
                day=_day(start[1]),
                posted=_day(start[2]),
                code=start[3] or "",
                text=text,
                currency=currency,
                paid_abroad=_minor(abroad),
                amount=sign * _minor(amount),
                fee=_minor(fee),
            )
        )

    def _check_section(self, which: str, printed: int) -> None:
        amounts = [operation.amount for operation in self.operations[self.section_start :]]
        found = sum(a for a in amounts if (a > 0) == (which == "поповнень"))
        if found != printed:
            self.problems.append(f"{self.name}: a printed total ({which}) differs from its operations by {printed - found}")


def _joined(parts: list[str]) -> str:
    text = " ".join(parts[0].split())
    for before, part in zip(parts, parts[1:]):
        # Only a merchant text longer than its line is cut inside a word.
        is_cut = "\\" in before and " " not in before and not before.endswith("\\")
        text += ("" if is_cut else " ") + " ".join(part.split())
    return text


def parse(text: str, name: str) -> Statement:
    reader = _Reader(text, name)
    reader.read()
    period = PERIOD.search(text)
    first, last = (_day(period[1]), _day(period[2])) if period else (date.min, date.min)
    problems = reader.problems + ([] if period else [f"{name}: no period"]) + _turnover_problems(reader, text)
    return Statement(name, first, last, reader.operations, problems, _end(reader, text))


def _end(reader: _Reader, text: str) -> int | None:
    if reader.is_credit:
        totals = _credit_totals(text)
        return None if totals is None else -totals[3]
    own = _own_funds(text)
    return None if own is None else own[1]


def _credit_totals(text: str) -> tuple[int, ...] | None:
    """The debt at the start, the money in, the money out and the debt at the end."""
    printed = re.search(rf"Всього\s+({MONEY})\s+({MONEY})\s+({MONEY})\s+({MONEY})", text)
    return None if printed is None else tuple(map(_minor, printed.groups()))


def _own_funds(text: str) -> tuple[int, ...] | None:
    """The user's own money at the start and at the end."""
    printed = re.search(rf"Власні кошти\s+({MONEY}).*?Власні кошти\s+({MONEY})", text)
    return None if printed is None else tuple(map(_minor, printed.groups()))


def _turnover_problems(reader: _Reader, text: str) -> list[str]:
    numbers = _credit_turnover(reader, text) if reader.is_credit else _ledger_turnover(reader, text)
    return [f"{reader.name}: no printed turnover"] if numbers is None else _differences(reader.name, numbers)


def _credit_turnover(reader: _Reader, text: str) -> dict[str, int] | None:
    totals = _credit_totals(text)
    if totals is None:
        return None
    debt, credited, debited, debt_left = totals
    received = sum(o.amount for o in reader.operations if o.amount > 0)
    charged = -sum(o.amount for o in reader.operations if o.text.startswith(INTEREST))
    spent = -sum(o.amount for o in reader.operations if o.amount < 0) - charged
    fees = sum(o.fee for o in reader.operations)
    return {
        "money in": credited - received,
        "money out": debited - spent,
        "end debt": debt_left - (debt + spent + charged + fees - received),
    }


def _ledger_turnover(reader: _Reader, text: str) -> dict[str, int] | None:
    turnover = [re.search(rf"{word}\s+({MONEY})", text) for word in ("Поповнення", "Списання")]
    own = _own_funds(text)
    if None in (*turnover, own):
        return None
    received = sum(o.amount for o in reader.operations if o.amount > 0)
    spent = -sum(o.amount for o in reader.operations if o.amount < 0)
    repaid = -sum(o.amount for o in reader.operations if kind_of(o.text) == OVERDRAFT)
    return {
        "money in": _minor(turnover[0][1]) - received,
        "money out": _minor(turnover[1][1]) - spent,
        "end balance": own[1] - (own[0] + received - spent + repaid),
    }


def _differences(name: str, differences: dict[str, int]) -> list[str]:
    return [f"{name}: the printed {what} differs from its operations by {by}" for what, by in differences.items() if by]
