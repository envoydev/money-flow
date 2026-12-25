"""The money in the wallet: the last cash count of the sheets, and the cash that went to and from the banks since."""

from datetime import date
from decimal import Decimal

from tools.bank.match import BankBalance, BankRow

CURRENCY = "UAH"


def balance(rows: list[BankRow], balances: list[BankBalance], counts: list[dict], label: str | None) -> dict | None:
    """The count at the end of its day `asOf`, with the cash that the banks gave and took since.

    `label` is the name that the sheets give to the count. The spends in cash are not taken off here: the user
    can change the account of a record in the app, so the import does it.
    """
    if label is None or not balances:
        return None
    last = max(balance.day for balance in balances)
    ended = [(date.fromisoformat(count["period_end"]), count["amount"]) for count in counts if _is_cash(count, label)]
    counted = max((day for day, _ in ended if day <= last), default=None)
    if counted is None:
        raise ValueError('told.json: "cash_count" names no sum of a period that is over')
    in_hand = sum(int(Decimal(amount) * 100) for day, amount in ended if day == counted)
    taken = -sum(row.amount for row in rows if row.is_cash and row.currency == CURRENCY and counted < row.day <= last)
    return {"currency": CURRENCY, "amountMinor": in_hand + taken, "asOf": counted.isoformat()}


def _is_cash(count: dict, label: str) -> bool:
    return count["kind"] == "on_hand" and count["currency"] == CURRENCY and count["label"] == label
