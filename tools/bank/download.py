"""Reads what private/bank/fetch.mjs saved, and says if anything of it is missing."""

import json
import re
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from tools.bank.match import CURRENCIES, BankRow, bank_row

FULL_PAGE = 500
MIN_BREAKS_ALLOWED = 3
# A jar's balance skips rows of a few kopiykas, so a gap below one whole unit is no missing payment.
SMALLEST_REAL_BREAK = 100
# fetch.mjs asks for no month before this one.
FIRST_MONTH = "2017-10"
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


def load(folder: Path) -> Download:
    info = json.loads((folder / "client-info.json").read_text(encoding="utf-8"))
    log = (folder / "fetch.log").read_text(encoding="utf-8").splitlines()
    problems = [] if "ALL DONE" in log else ["the download did not reach its end"]
    rows, breaks = [], []
    for name, code in _account_names(info):
        currency = CURRENCIES.get(code, str(code))
        months = _months(folder, name)
        account_rows = [bank_row(raw, name, currency) for raws in months.values() for raw in _in_time_order(raws)]
        account_breaks = _balance_breaks(account_rows)
        problems += _account_problems(name, months, log)
        real_breaks = sum(abs(found.amount) >= SMALLEST_REAL_BREAK for found in account_breaks)
        if real_breaks > max(MIN_BREAKS_ALLOWED, len(account_rows) // 100):
            problems.append(f"{name}: {real_breaks} breaks in the balance of {len(account_rows)} rows")
        rows += account_rows
        breaks += account_breaks
    return Download(info["name"], list({row.id: row for row in rows}.values()), breaks, problems)


def _account_names(info: dict) -> list[tuple[str, int]]:
    """The file names that fetch.mjs gives to the accounts and jars."""
    accounts = [(f"{account['type']}-{account['currencyCode']}", account["currencyCode"]) for account in info["accounts"]]
    jars = enumerate(info.get("jars") or [], start=1)
    return accounts + [(f"jar-{number}-{jar['currencyCode']}", jar["currencyCode"]) for number, jar in jars]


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
