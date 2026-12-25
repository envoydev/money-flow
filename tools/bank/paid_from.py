"""Which account paid each spend of the sheets: proven by a payment, probably, or not known."""

import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, timedelta

from tools.bank.likely import HELD, Likely
from tools.bank.match import CURRENCIES, SAME_DAY, SAME_DAY_ROUNDED, BankBalance, BankRow, Match

BANK, GUESS, CHOSEN = "bank", "guess", "chosen"
CASH = "cash"
CARD = "card"
UNSURE = "unsure"
OUTSIDE = "outside"

# The passes whose only fit is real; a pair of any other pass in HELD is real about 6 times in 10.
PROVEN = (SAME_DAY, SAME_DAY_ROUNDED)
MIN_SAME_NOTES = 3
MIN_SAME_NOTES_PERCENT = 70
CLOSED_AFTER = timedelta(days=180)

JAR, STATEMENT = "jar-", "ukrsib-"
CASH_ACCOUNT = {"key": CASH, "name": "Cash wallet", "kind": "wallet", "closed": False}


@dataclass(frozen=True)
class PaidFrom:
    content: dict
    counts: Counter

    def summary(self) -> str:
        counts = self.counts
        return (
            f"paid from: {counts[BANK]} proven, {counts[CARD]} probably a card, {counts[CASH]} probably cash, "
            f"{counts[UNSURE]} unsure (your answer), {counts[OUTSIDE]} outside the bank days"
        )


def build(
    rows: list[BankRow],
    balances: list[BankBalance],
    records: list[dict],
    matches,
    told: dict,
    marked: frozenset[str],
    likely: Likely,
    wallet: dict | None,
) -> PaidFrom:
    """The accounts, one entry for each spend of the extraction, and the payments that the app holds as records."""
    spends = [record for record in records if record["direction"] == "spend"]
    found = _accounts_of_spends(rows, spends, matches, unsure_answer(told), likely)
    bank_rows = _bank_rows(rows, marked, told.get("cash_refs", []))
    named = {account for account, _, _ in found.values() if account} | {entry["account"] for entry in bank_rows}
    entries = [
        {"id": raw["id"], "day": raw["date"], "amount": raw["amount"], "note": raw["label"], "account": account, "basis": basis}
        for raw in spends
        for account, basis, _ in [found[raw["id"]]]
    ]
    content = {"accounts": _accounts(rows, balances, named, wallet), "records": entries, "bankRows": bank_rows}
    return PaidFrom(content, Counter(way for _, _, way in found.values()))


def unsure_answer(told: dict) -> str | None:
    """What the user said about the pairs that are not sure: the card, cash, or nothing yet."""
    answer = told.get("unsure")
    if answer not in (None, CARD, CASH):
        raise ValueError(f'told.json: "unsure" is "{CARD}" or "{CASH}"')
    return answer


def account_names(rows: list[BankRow], balances: list[BankBalance]) -> dict[str, str]:
    names = {one.account: _account_name(one.account, one.currency) for one in (*rows, *balances)}
    if len(set(names.values())) < len(names):
        raise ValueError("two accounts of the banks have one name")
    return names


def _account_name(account: str, currency: str) -> str:
    if account.startswith(STATEMENT):
        return f"UKRSIBBANK {account.rsplit('-', 1)[-1]}"
    name = account.rsplit("-", 1)[0].replace("-", " ")
    return f"Monobank {name}" if currency == "UAH" else f"Monobank {name} {currency}"


def _accounts(rows: list[BankRow], balances: list[BankBalance], named: set[str], wallet: dict | None) -> list[dict]:
    names = account_names(rows, balances)
    # The app refuses an amount in a currency that it does not have.
    balance_of = {balance.account: balance for balance in balances if balance.currency in CURRENCIES.values()}
    last_days = defaultdict(lambda: date.min)
    for row in rows:
        last_days[row.account] = max(last_days[row.account], row.day)
    last = max(last_days.values(), default=date.min)
    accounts = [
        {
            "key": key,
            "name": names[key],
            "kind": "savings" if key.startswith(JAR) else "bank_account",
            "closed": last - last_days[key] > CLOSED_AFTER and (key not in balance_of or balance_of[key].amount == 0),
            "balance": _balance(balance_of.get(key)),
        }
        for key in sorted((named - {CASH}) | balance_of.keys(), key=names.__getitem__)
    ]
    return accounts + ([CASH_ACCOUNT | {"balance": wallet}] if CASH in named or wallet else [])


def _balance(balance: BankBalance | None) -> dict | None:
    if balance is None:
        return None
    return {"currency": balance.currency, "amountMinor": balance.amount, "asOf": balance.day.isoformat()}


def _accounts_of_spends(rows, spends, matches, answer, likely) -> dict[str, tuple[str | None, str | None, str]]:
    """For each spend its account, how sure that is, and the way it is counted; the first rule that fits decides."""
    account_of = {row.id: row.account for row in rows}
    # Cash taken out went to the wallet first, so it is no payment by card.
    taken_out = {row.id for row in rows if row.is_cash}
    paid_by = {
        record_id: found
        for found in matches
        if found.how in HELD and not taken_out.issuperset(found.bank_ids)
        for record_id in found.record_ids
    }
    proven = {
        raw["id"]: account_of[paid_by[raw["id"]].bank_ids[0]] for raw in spends if _is_proven(paid_by.get(raw["id"]))
    }
    usual = _UsualAccounts(spends, proven)
    first, last = min((row.day for row in rows), default=date.max), max((row.day for row in rows), default=date.min)
    found = {}
    for raw in spends:
        day, pair = _day(raw), paid_by.get(raw["id"])
        if day is None or not first <= day <= last:
            found[raw["id"]] = (None, None, OUTSIDE)
        elif raw["id"] in proven:
            found[raw["id"]] = (proven[raw["id"]], BANK, BANK)
        elif (account := likely.accounts.get(raw["id"])) is not None:
            found[raw["id"]] = (account, GUESS, CARD)
        elif (account := usual.of(raw)) is not None and (pair is not None or likely.can_pay(account, raw["id"])):
            found[raw["id"]] = (account, GUESS, CARD)
        elif pair is None or raw["id"] in likely.by_chance or answer == CASH:
            found[raw["id"]] = (CASH, GUESS, CASH)
        else:
            found[raw["id"]] = _unsure({account_of[row_id] for row_id in pair.bank_ids}, answer)
    return found


def _is_proven(pair: Match | None) -> bool:
    return pair is not None and pair.sure and pair.how in PROVEN


def _unsure(accounts: set[str], answer: str | None) -> tuple[str | None, str | None, str]:
    if answer == CARD and len(accounts) == 1:
        return accounts.pop(), GUESS, CARD
    return None, None, UNSURE


def _day(raw: dict) -> date | None:
    text = raw["date"] or raw["period_start"]
    return date.fromisoformat(text) if text else None


class _UsualAccounts:
    """The account that paid the proven spends with one note, when nearly all of the spends with it are proven."""

    def __init__(self, spends: list[dict], proven: dict[str, str]) -> None:
        self.total = Counter(_words(raw) for raw in spends)
        self.paid = defaultdict(list)
        for raw in spends:
            if raw["id"] in proven and (day := _day(raw)) is not None:
                self.paid[_words(raw)].append((day, raw["id"], proven[raw["id"]]))

    def of(self, raw: dict) -> str | None:
        """The account for a spend that no payment proves."""
        words, day = _words(raw), _day(raw)
        paid = self.paid[words]
        if not words or len(paid) < MIN_SAME_NOTES or len(paid) * 100 < MIN_SAME_NOTES_PERCENT * self.total[words]:
            return None
        return min((abs(paid_day - day), record_id, account) for paid_day, record_id, account in paid)[2]


def _words(raw: dict) -> str:
    return " ".join(re.sub(r"\d+", " ", raw["label"] or "").casefold().split())


def _bank_rows(rows: list[BankRow], marked: frozenset[str], cash_refs: list[str]) -> list[dict]:
    in_cash = set(cash_refs)
    paid = [row for row in rows if row.id in marked - in_cash and row.amount < 0]
    return [
        *({"bankRef": row.id, "account": row.account, "basis": BANK} for row in paid),
        *({"bankRef": ref, "account": CASH, "basis": CHOSEN} for ref in sorted(in_cash)),
    ]
