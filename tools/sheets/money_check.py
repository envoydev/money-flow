import json
import sys
from dataclasses import dataclass
from decimal import Decimal

from tools.sheets import layouts

# ISO 4217 minor units for the codes the user confirmed in formats.md (UAH, USD, EUR); any other code is asked, never derived
EXPONENTS = {"UAH": 2, "USD": 2, "EUR": 2}


class UnknownCurrencyError(Exception):
    def __init__(self, code: str):
        super().__init__(f"no exponent for currency {code}")
        self.code = code


@dataclass
class CurrencyReport:
    total: int = 0
    misses: int = 0


def to_minor_units(amount: str, exponent: int) -> int | None:
    scaled = Decimal(amount).scaleb(exponent)
    if scaled != scaled.to_integral_value():
        return None
    units = int(scaled)
    return units if Decimal(units).scaleb(-exponent) == Decimal(amount) else None


def check(records: list, exponents: dict[str, int]) -> dict[str, CurrencyReport]:
    report: dict[str, CurrencyReport] = {}
    for record in records:
        currency = record["currency"]
        if currency not in exponents:
            raise UnknownCurrencyError(currency)
        entry = report.setdefault(currency, CurrencyReport())
        entry.total += 1
        if to_minor_units(record["amount"], exponents[currency]) is None:
            entry.misses += 1
    return report


def main() -> int:
    items = []
    for name in ("records.jsonl", "balances.jsonl"):
        items += [json.loads(line) for line in (layouts.ANALYSIS_DIR / name).read_text(encoding="utf-8").splitlines() if line.strip()]
    try:
        report = check(items, EXPONENTS)
    except UnknownCurrencyError as error:
        print(f"currency with no exponent in the table: {error.code} - ask before adding it")
        return 1
    for currency, entry in sorted(report.items()):
        print(f"  {currency}: {entry.total} amounts, {entry.misses} do not round-trip at exponent {EXPONENTS[currency]}")
    misses = sum(entry.misses for entry in report.values())
    print(f"amounts that do not round-trip: {misses}")
    return 1 if misses else 0


if __name__ == "__main__":
    sys.exit(main())
