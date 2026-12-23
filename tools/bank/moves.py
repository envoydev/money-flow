"""Money that only moved: between the user's own accounts of two banks, or to a person who sent it back."""

import re
from collections import defaultdict
from datetime import timedelta

from tools.bank import ukrsib
from tools.bank.labels import TRANSFER_CODES
from tools.bank.match import REFUND_DAYS, BankRow

SENT = (ukrsib.OWN, ukrsib.TO_CARD, ukrsib.TO_OTHER_BANK)
RECEIVED = (ukrsib.OWN, ukrsib.FROM_CARD)
# A bank writes a transfer on the day of the other bank or up to two days beside it.
MOST_DAYS = timedelta(days=2)
FROM_PERSON = "Від: "
# monobank writes a payee as a first name and one letter, and a payer with the whole name.
SHORT_NAME = re.compile(r"([^\W\d_]{2,}) ([^\W\d_])\.")


def own_pairs(rows: list[BankRow]) -> list[tuple[str, str]]:
    """The payments with the credits that they became, the nearest day first; each row is in one pair at most."""
    credits = defaultdict(list)
    for row in rows:
        if row.amount > 0 and (row.kind in RECEIVED if row.kind else row.mcc in TRANSFER_CODES):
            for value in row.values:
                credits[value].append(row)
    found = {
        (abs(credit.day - row.day), row.id, credit.id)
        for row in rows
        if row.amount < 0 and (row.kind in SENT if row.kind else row.mcc in TRANSFER_CODES)
        for value in row.values
        for credit in credits[value]
        if _can_be_one_move(row, credit)
    }
    return _nearest(found)


def came_back(rows: list[BankRow]) -> list[tuple[str, str]]:
    """The monobank payments to a person with the same sum that this person sent back later."""
    credits = defaultdict(list)
    for row in rows:
        if row.amount > 0 and row.description.startswith(FROM_PERSON):
            credits[row.currency, row.paid].append(row)
    return _nearest({
        (credit.day - row.day, row.id, credit.id)
        for row in rows
        if row.amount < 0 and not row.kind and row.mcc in TRANSFER_CODES
        for credit in credits[row.currency, row.paid]
        if row.time <= credit.time and credit.day - row.day <= timedelta(days=REFUND_DAYS) and _is_same_person(row, credit)
    })


def told(rows: list[BankRow], known: dict) -> set[str]:
    """The rows that the user says only moved: single rows, names, and what a person sent back of the money given."""
    names = {name.casefold() for name in known.get("moved_names", [])}
    aside = {row.id for row in rows if row.id in known.get("moved_rows", []) or _name_of(row) in names}
    for person in known.get("people", []):
        own = {name.casefold() for name in person}
        aside |= _given_back([row for row in rows if row.id not in aside and _name_of(row) in own])
    return aside


def _name_of(row: BankRow) -> str:
    return row.description.removeprefix(FROM_PERSON).casefold().strip()


def _given_back(rows: list[BankRow]) -> set[str]:
    """All that came back, and the oldest payments that it covers; the others were given away."""
    aside = {row.id for row in rows if row.amount > 0}
    left = defaultdict(int)
    for row in rows:
        left[row.currency] += max(row.amount, 0)
    for row in sorted(rows, key=lambda row: row.time):
        if row.amount < 0 and row.paid <= left[row.currency]:
            left[row.currency] -= row.paid
            aside.add(row.id)
    return aside


def _is_same_person(paid: BankRow, received: BankRow) -> bool:
    payee, payer = paid.description.casefold().strip(), received.description.removeprefix(FROM_PERSON).casefold()
    words = payer.split()
    short = SHORT_NAME.fullmatch(payee)
    if short is None:
        return sorted(payee.split()) == sorted(words)
    return short[1] in words and any(word.startswith(short[2]) for word in words if word != short[1])


def _nearest(found: set[tuple[timedelta, str, str]]) -> list[tuple[str, str]]:
    used: set[str] = set()
    pairs = []
    for _, paid, received in sorted(found):
        if not used & {paid, received}:
            used |= {paid, received}
            pairs.append((paid, received))
    return pairs


def _can_be_one_move(paid: BankRow, received: BankRow) -> bool:
    if paid.account == received.account or not (paid.kind or received.kind) or abs(received.day - paid.day) > MOST_DAYS:
        return False
    # Of the money that comes to UKRSIBBANK from a card, the statement names the bank it came from.
    return (ukrsib.FROM_MONOBANK in received.text) == (not paid.kind)
