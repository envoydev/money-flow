"""Reads what tools/bank/fetch.mjs saved, and says if anything of it is missing."""

import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path

from tools.bank.match import CURRENCIES, BankBalance, BankRow, bank_row

FULL_PAGE = 500
MIN_BREAKS_ALLOWED = 3
# A jar's balance skips rows of a few kopiykas, so a gap below one whole unit is no missing payment.
SMALLEST_REAL_BREAK = 100
# fetch.mjs asks for no month before this one.
FIRST_MONTH = "2017-10"
RUN_AGAIN = "run the download again"
FILE_NAME = re.compile(r"(?P<account>.+)_(?P<month>\d{4}-\d{2})\.json")


@dataclass(frozen=True)
class Break:
    account: str
    day: date
    amount: int
    currency: str


@dataclass(frozen=True)
class Download:
    owner: str
    rows: list[BankRow]
    breaks: list[Break]
    problems: list[str]
    balances: list[BankBalance]


def load(folder: Path) -> Download:
    info = json.loads((folder / "client-info.json").read_text(encoding="utf-8"))
    log = (folder / "fetch.log").read_text(encoding="utf-8").splitlines()
    problems = [] if "ALL DONE" in log else ["the download did not reach its end"]
    accounts = _account_names(info)
    months_of = {name: _months(folder, name) for name, _ in accounts}
    newest_month = max((month for months in months_of.values() for month in months), default="")
    rows, breaks = [], []
    for name, account in accounts:
        currency = _currency(account)
        months = months_of[name]
        account_rows = [bank_row(raw, name, currency) for raws in months.values() for raw in _in_time_order(raws)]
        account_breaks = _balance_breaks(account_rows)
        problems += _account_problems(name, months, log)
        if not account.get("gone"):
            early = (month for month in months if month != newest_month and _saved_early(folder, name, month))
            problems += [f"{name}: {month} was saved before the month ended - {RUN_AGAIN}" for month in early]
            if account_rows and abs(account["balance"] - account_rows[-1].balance) >= SMALLEST_REAL_BREAK:
                problems.append(f"{name}: the last payment does not lead to the balance of the bank - {RUN_AGAIN}")
        real_breaks = sum(abs(found.amount) >= SMALLEST_REAL_BREAK for found in account_breaks)
        if real_breaks > max(MIN_BREAKS_ALLOWED, len(account_rows) // 100):
            problems.append(f"{name}: {real_breaks} breaks in the balance of {len(account_rows)} rows")
        rows += account_rows
        breaks += account_breaks
    # The bank says what is there now, so an account with no new payment has the day of the others.
    day = max((row.day for row in rows), default=None)
    balances = [BankBalance(name, _currency(account), _own_money(account), day) for name, account in accounts if day]
    return Download(info["name"], list({row.id: row for row in rows}.values()), breaks, problems, balances)


def _account_names(info: dict) -> list[tuple[str, dict]]:
    """The accounts and jars with their file names; a list from before fetch.mjs saved the names has none."""
    accounts = [(f"{account['type']}-{account['currencyCode']}", account) for account in info["accounts"]]
    jars = [(f"jar-{number}-{jar['currencyCode']}", jar) for number, jar in enumerate(info.get("jars") or [], start=1)]
    return [(account.get("fileName", name), account) for name, account in accounts + jars]


def _currency(account: dict) -> str:
    code = account["currencyCode"]
    return CURRENCIES.get(code, str(code))


def _own_money(account: dict) -> int:
    # The bank's figure holds the credit limit. The money of a gone account is elsewhere.
    return 0 if account.get("gone") else account["balance"] - account.get("creditLimit", 0)


def _saved_early(folder: Path, name: str, month: str) -> bool:
    year, number = divmod(int(month[:4]) * 12 + int(month[5:]), 12)
    month_end = datetime(year, number + 1, 1, tzinfo=timezone.utc)
    return (folder / f"{name}_{month}.json").stat().st_mtime < month_end.timestamp()


def _months(folder: Path, name: str) -> dict[str, list[dict]]:
    found = (FILE_NAME.fullmatch(path.name) for path in sorted(folder.glob("*.json")))
    return {
        file["month"]: json.loads((folder / file.string).read_text(encoding="utf-8"))
        for file in found
        if file and file["account"] == name
    }


def _in_time_order(raws: list[dict]) -> list[dict]:
    # The bank sends the newest row first, so rows of one second stand in the reverse of their order.
    return [raw for _, raw in sorted(enumerate(raws), key=lambda item: (item[1]["time"], -item[0]))]


def _account_problems(name: str, months: dict[str, list[dict]], log: list[str]) -> list[str]:
    problems = [] if f"{name} done" in log else [f"{name}: the log does not say that it is done"]
    if not months:
        return [*problems, f"{name}: no file"]
    gaps = _months_between(min(months), max(months)) - months.keys()
    problems += [f"{name}: no file for {month}" for month in sorted(gaps)]
    problems += [f"{name}: {month} may be cut, it has one full page" for month, raws in months.items() if len(raws) == FULL_PAGE]
    first = min((month for month, raws in months.items() if raws), default=max(months))
    refused = {line.split()[1] for line in log if line.startswith(f"{name} ") and " refused " in line}
    if min(months) > FIRST_MONTH and not any(month < first for month in refused):
        problems.append(f"{name}: the download stopped before the bank refused a month, so older payments may be missing")
    return problems + [f"{name}: the bank refused {month}" for month in sorted(refused) if month >= first]


def _months_between(first: str, last: str) -> set[str]:
    start, end = (int(month[:4]) * 12 + int(month[5:]) - 1 for month in (first, last))
    return {f"{number // 12}-{number % 12 + 1:02}" for number in range(start, end + 1)}


def _balance_breaks(rows: list[BankRow]) -> list[Break]:
    return [
        Break(row.account, row.day, row.balance - before.balance - row.amount, row.currency)
        for before, row in zip(rows, rows[1:])
        if row.balance != before.balance + row.amount
    ]
