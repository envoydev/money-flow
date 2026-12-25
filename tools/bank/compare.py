"""Compares the downloaded bank rows with the sheet records. Names, notes and amounts go to private files only."""

import json
from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from datetime import timedelta
from pathlib import Path

from tools.bank import download, labels, likely, missing, moves, overview, paid_from, tables, ukrsib, wallet
from tools.bank.match import DAYS_BEFORE_ROUNDED, PASSES, SAME_DAY, SAME_DAY_ROUNDED, BankRow, Match, Result, SheetRow, match, sheet_row
from tools.sheets import inventory

BANK_DIR = inventory.PRIVATE_ROOT / "bank"
DOWNLOAD_DIRNAME, STATEMENTS_DIRNAME = "monobank", "ukrsibbank"
# The privacy check reads JSON files only, so it gets the texts of the PDF statements from this one.
TEXTS_FILE = "texts.json"
OVERVIEW_FILE, NAMES_FILE = "overview.md", "open-names.md"
# What the user said about payments that the banks cannot explain; the keys are read in moves.told, paid_from and wallet.
TOLD_FILE = "told.json"
COUNTS_FILE = "balances.jsonl"
MISSING_FILE, DEFAULTS_FILE, TO_ADD_FILE = "missing.md", "missing-defaults.json", "to-add.json"
REVIEW_FILE, RULES_FILE, CHANGED_FILE = "review.md", "rules.md", "app-changed.tsv"
LABELS_FILE = "bank-labels.json"
PAID_FROM_FILE = "paid-from.json"

MISSING_COLUMNS = ("Bank id", "Kind", "Day", "Amount", "Currency", "Note", "Labels", "Add", "Why")
RULE_COLUMNS = ("Rule", "Label", "Matches", "Right", "Wrong", "Shops", "Use")
OF_THE_USER = {"Add": "add", "Labels": "labels"}
MAX_NOTE = 200
MAX_SHOPS_SHOWN = 3
# No multiple of a week or a month, so a repeated payment does not meet itself.
MOVED_DAYS = timedelta(days=17)
MAX_CHANCE_PERCENT = 5
MIN_SURE_IN_A_PASS = 20


@dataclass(frozen=True)
class Chance:
    sure: Counter
    moved: Counter

    def is_weak(self, how: str) -> bool:
        return self.sure[how] < MIN_SURE_IN_A_PASS or self._is_often_chance((how,))

    def stops(self) -> bool:
        return self._is_often_chance((SAME_DAY, SAME_DAY_ROUNDED))

    def _is_often_chance(self, passes: tuple[str, ...]) -> bool:
        real, moved = (sum(count[how] for how in passes) for count in (self.sure, self.moved))
        return moved * 100 > MAX_CHANCE_PERCENT * real


@dataclass(frozen=True)
class Choices:
    """The cells of missing.md that the user wrote, and the rows that were ever marked."""

    cells: dict[str, dict[str, str]]
    marked: frozenset[str]


def run(bank_dir: Path, analysis_dir: Path) -> int:
    try:
        choices = _read_choices(bank_dir)
        rejected = _read_rejected(bank_dir / RULES_FILE)
        named = tables.read_table(bank_dir / NAMES_FILE, overview.OPEN_COLUMNS)
        known = _read_told(bank_dir / TOLD_FILE)
        paid_from.unsure_answer(known)
    except ValueError as error:
        print(f"stopped: {error}")
        return 1
    loaded = _load(bank_dir)
    if loaded.problems:
        print("partial: the download or a statement is not whole, nothing is written")
        print("\n".join(f"  {problem}" for problem in loaded.problems))
        return 1
    try:
        paid_from.account_names(loaded.rows, loaded.balances)
        in_wallet = wallet.balance(loaded.rows, loaded.balances, _read_lines(analysis_dir / COUNTS_FILE), known.get("cash_count"))
    except ValueError as error:
        print(f"stopped: {error}")
        return 1
    raw_records = {record["id"]: record for record in _read_lines(analysis_dir / "records.jsonl")}
    records = [sheet_row(record) for record in raw_records.values()]
    pairs = moves.own_pairs(loaded.rows)
    moved = frozenset(row_id for pair in pairs for row_id in pair)
    result = match(loaded.rows, records, loaded.owner, moved)
    chance = Chance(_sure_counts(result), _sure_counts(match(_moved(loaded.rows), records, loaded.owner, moved)))
    _print_matches(result, chance)
    if chance.stops():
        print("stopped: too many same-day matches are by chance, nothing is written")
        return 1
    result = replace(result, matches=tuple(replace(m, sure=m.sure and not chance.is_weak(m.how)) for m in result.matches))
    returned = moves.came_back([row for row in loaded.rows if row.id not in {*result.own_moves, *result.refunds}])
    result = _without_returned(result, returned)
    left = set(result.left_rows)
    told = moves.told([row for row in loaded.rows if row.id in left], known)
    result = _set_aside(result, told)
    print(f"told by you: {len(told)} rows set aside")
    rules = labels.learn(list(result.matches), loaded.rows, records, rejected)
    changes = labels.label_changes(list(result.matches), loaded.rows, records, rules)
    open_rows = missing.missing_rows(loaded.rows, records, result, rules)
    marked = _write_missing(bank_dir, open_rows, choices)
    tables.write_json(analysis_dir / LABELS_FILE, _bank_labels(changes.additions, raw_records))
    probable = likely.find(loaded.rows, records, result)
    paid = paid_from.build(loaded.rows, loaded.balances, list(raw_records.values()), result.matches, known, marked, probable, in_wallet)
    tables.write_json(analysis_dir / PAID_FROM_FILE, paid.content)
    _write_rules(bank_dir / RULES_FILE, rules, loaded.rows, result)
    _write_review(bank_dir, loaded, records, result, changes, choices, returned)
    tables.write_private(bank_dir / OVERVIEW_FILE, overview.text(loaded.rows, records, result))
    tables.write_private(bank_dir / NAMES_FILE, overview.open_names(open_rows, named))
    _print_labels(changes, rules)
    print(paid.summary())
    print(f"balances: {sum(account['balance'] is not None for account in paid.content['accounts'])} accounts")
    _print_missing(bank_dir, open_rows)
    return 0


def _load(bank_dir: Path) -> download.Download:
    loaded = download.load(bank_dir / DOWNLOAD_DIRNAME)
    folder = bank_dir / STATEMENTS_DIRNAME
    if not folder.exists():
        return loaded
    rows, problems = ukrsib.load(folder)
    tables.write_json(folder / TEXTS_FILE, ukrsib.private_texts(row.text for row in rows))
    balances = loaded.balances + ukrsib.end_balances(folder)
    return replace(loaded, rows=loaded.rows + rows, problems=loaded.problems + problems, balances=balances)


def _moved(rows: list[BankRow]) -> list[BankRow]:
    return [replace(row, day=row.day + MOVED_DAYS) for row in rows]


def _sure_counts(result: Result) -> Counter:
    return Counter(found.how for found in result.matches if found.sure)


def _read_choices(bank_dir: Path) -> Choices:
    rows = tables.read_table(bank_dir / MISSING_FILE, MISSING_COLUMNS)
    path = bank_dir / DEFAULTS_FILE
    if not rows and not path.exists():
        return Choices({}, frozenset())
    if not path.exists():
        raise ValueError(f"{DEFAULTS_FILE} is missing, so your marks in {MISSING_FILE} cannot be told from the automatic ones")
    saved = json.loads(path.read_text(encoding="utf-8"))
    cells = {}
    for row in rows:
        defaults = saved["defaults"].get(row["Bank id"], {})
        cells[row["Bank id"]] = {column: row[column] for column, key in OF_THE_USER.items() if row[column] != defaults.get(key)}
    marked = {row["Bank id"] for row in rows if _is_yes(row["Add"])}
    return Choices(cells, frozenset(marked | set(saved["marked"])))


def _is_yes(cell: str) -> bool:
    return cell.casefold() == missing.YES


def _read_rejected(path: Path) -> frozenset[tuple[str, str]]:
    rows = tables.read_table(path, RULE_COLUMNS)
    return frozenset((row["Rule"], row["Label"]) for row in rows if row["Use"].casefold() == "no")


def _write_missing(bank_dir: Path, open_rows: list[missing.MissingRow], choices: Choices) -> frozenset[str]:
    """Writes the open rows and gives the payments that were ever marked for the app."""
    lines, defaults, to_add = [], {}, []
    for item in open_rows:
        row, own = item.row, choices.cells.get(item.row.id, {})
        automatic = {"Add": item.add, "Labels": ", ".join(item.labels)}
        cells = automatic | own
        # A cell of the user has no default, so it stays the user's when a later default says the same.
        defaults[row.id] = {key: None if column in own else automatic[column] for column, key in OF_THE_USER.items()}
        lines.append((row.id, item.kind, row.day, _money(row.paid), row.currency, _note(row), cells["Labels"], cells["Add"], _why(item)))
        if _is_yes(cells["Add"]):
            to_add.append(_purchase(row, cells["Labels"] or automatic["Labels"]))
    head = [
        "# Bank rows that no sheet record holds",
        "",
        "Write `yes` or `no` in 'Add', and change 'Labels' where you like, with a comma between two labels.",
        "'Why' says why a purchase waits for you: the sheets may hold it already.",
        "",
    ]
    tables.write_private(bank_dir / MISSING_FILE, "\n".join([*head, *tables.table(MISSING_COLUMNS, lines)]) + "\n")
    marked = choices.marked | {purchase["bankRef"] for purchase in to_add}
    tables.write_json(bank_dir / DEFAULTS_FILE, {"defaults": defaults, "marked": sorted(marked)})
    tables.write_json(bank_dir / TO_ADD_FILE, to_add)
    return marked


def _why(item: missing.MissingRow) -> str:
    return f"{item.why}: {_record_text(item.holder)}" if item.holder else item.why


def _purchase(row: BankRow, label_cell: str) -> dict:
    return {
        "bankRef": row.id,
        "day": row.day.isoformat(),
        "amountMinor": row.paid,
        "currency": row.currency,
        "direction": "spend" if row.amount < 0 else "income",
        "note": _note(row) or None,
        "labels": [label.strip() for label in label_cell.split(",") if label.strip()],
    }


def _note(row: BankRow) -> str:
    return tables.clean(row.text)[:MAX_NOTE].rstrip()


def _money(minor: int) -> str:
    sign = "-" if minor < 0 else ""
    return f"{sign}{abs(minor) // 100}.{abs(minor) % 100:02}"


def _bank_labels(additions: dict[str, tuple[tuple[str, str], ...]], raw_records: dict[str, dict]) -> dict:
    entries = {}
    for record_id, added in sorted(additions.items()):
        raw = raw_records[record_id]
        entries[record_id] = {
            "file": raw["source"]["file"],
            "sheet": raw["source"]["sheet"],
            "day": raw["date"],
            "amount": raw["amount"],
            "note": raw["label"],
            "labels": [{"label": label, "rule": rule} for label, rule in added],
        }
    return entries


def _write_rules(path: Path, rules: labels.Rules, rows: list[BankRow], result: Result) -> None:
    sure = {bank_id for found in result.matches if found.sure for bank_id in found.bank_ids}
    shops_of = defaultdict(Counter)
    for row in rows:
        if row.id in sure:
            shops_of[labels.rule_name(labels.CODE, row)][labels.shop_of(row)] += 1
    lines, listed = [], set()
    for kind, tallies in ((labels.CODE, rules.codes), (labels.SHOP, rules.shops)):
        for key, tally in sorted(tallies.items(), key=lambda item: (-item[1].total, str(item[0]))):
            rule = f"{kind}: {key}"
            shops = ", ".join(shop for shop, _ in shops_of[rule].most_common(MAX_SHOPS_SHOWN))
            proven = tally.proven(kind)
            for label in proven:
                listed.add((rule, label))
                right = tally.labels[label]
                use = "no" if (rule, label) in rules.rejected else "yes"
                lines.append((rule, label, tally.total, right, tally.total - right, shops, use))
            if not proven and kind == labels.CODE:
                lines.append((rule, "", tally.total, "", "", shops, ""))
    lines += [(rule, label, "", "", "", "", "no") for rule, label in sorted(rules.rejected - listed)]
    head = [
        "# Label rules learned from your own records",
        "",
        "Write `no` in 'Use' to turn a rule off; the labels it gave go away on the next run.",
        "A code with no label had different labels in your records, so it gives none.",
        "",
    ]
    tables.write_private(path, "\n".join([*head, *tables.table(RULE_COLUMNS, lines)]) + "\n")


def _write_review(
    bank_dir: Path,
    loaded: download.Download,
    records: list[SheetRow],
    result: Result,
    changes: labels.LabelResult,
    choices: Choices,
    returned: list[tuple[str, str]],
) -> None:
    row_of, record_of = {row.id: row for row in loaded.rows}, {record.id: record for record in records}
    in_sheets = _now_in_sheets(result, choices)
    changed = _changed_in_app(bank_dir / CHANGED_FILE, changes.additions, record_of)
    first_day = min((row.day for row in loaded.rows), default=None)
    unpaid = [record_of[record_id] for record_id in result.left_records]
    unpaid = [r for r in unpaid if first_day and (r.day or r.period_end or first_day) >= first_day]
    rounded = [m for m in result.matches if m.how in (SAME_DAY_ROUNDED, DAYS_BEFORE_ROUNDED)]
    differences = [_difference(m, row_of, record_of) for m in rounded]
    totals = Counter()
    for _, _, _, _, difference, currency in differences:
        totals[currency] += difference
    pairs = [(m, bank_id, record_id) for m in result.matches if not m.sure for bank_id in m.bank_ids for record_id in m.record_ids]
    sections = [
        ("Now also in the sheets - remove one of the two", ("Bank id", "Bank row", "Records"),
         [(bank_id, _row_text(row_of[bank_id]), "; ".join(_record_text(record_of[r]) for r in ids)) for bank_id, ids in in_sheets]),
        ("Changed in the app - add these labels there by hand", ("Record in the app", "Day", "Amount", "Labels"), changed),
        ("Breaks in the balance", ("Account", "Day", "Difference"),
         [(b.account, b.day, f"{_money(b.amount)} {b.currency}") for b in loaded.breaks]),
        ("Your label and the bank's do not agree - yours stays", ("Record", "Your labels", "Bank row", "The rule says"),
         [(_record_text(record_of[c.record_id]), ", ".join(record_of[c.record_id].tags), _row_text(row_of[c.bank_id]), ", ".join(c.labels))
          for c in changes.conflicts]),
        ("Matches that are not sure", ("How", "Bank row", "Record"),
         [(m.how, _row_text(row_of[bank_id]), _record_text(record_of[record_id])) for m, bank_id, record_id in pairs]),
        ("Records equal to a move between your own accounts", ("Bank row", "Record", "Kind"),
         [(_row_text(row), _record_text(record), record.direction) for row, record in _equal_to_moves(row_of, record_of, result)]),
        ("Money that came back - neither spending nor income", ("Sent", "Came back", "Sheet records of it"),
         [(_row_text(row_of[sent]), _row_text(row_of[back]), "; ".join(_record_text(record_of[r]) for r in _records_of(result, sent, back)))
          for sent, back in returned]),
        ("Equal records with fewer payments than records", ("Record", "Records", "Payments"), _equal_records(records, result, first_day)),
        ("Sheet records with no payment in the banks", ("Record", "Kind"), [(_record_text(r), r.direction) for r in unpaid]),
        ("Rounded amounts - the sheet's amount stays", ("Bank row", "Record", "Difference"),
         [(row, record, f"{_money(difference)} {currency}") for _, _, row, record, difference, currency in differences]),
    ]
    lines = ["# What the bank and the sheets do not agree on", ""]
    for title, header, rows in sections:
        lines += [f"## {title}", "", *(tables.table(header, rows) if rows else ["None."]), ""]
    lines += ["Total of the differences: " + (", ".join(f"{_money(v)} {k}" for k, v in sorted(totals.items())) or "none") + ".", ""]
    tables.write_private(bank_dir / REVIEW_FILE, "\n".join(lines))
    print(f"now also in the sheets: {len(in_sheets)}; changed in the app: {len(changed)}; breaks in the balance: {len(loaded.breaks)}")
    print(f"sheet records with no payment: {len(unpaid)}; rounded amounts: {len(differences)}")


def _without_returned(result: Result, returned: list[tuple[str, str]]) -> Result:
    """Sets aside the money that came back, unless a sheet record holds a side of it: then the user has to see it."""
    aside = {row_id for pair in returned if not _records_of(result, *pair) for row_id in pair}
    return _set_aside(result, aside)


def _read_lines(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def _read_told(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _set_aside(result: Result, aside: set[str]) -> Result:
    left = tuple(row_id for row_id in result.left_rows if row_id not in aside)
    return replace(result, refunds=tuple(sorted({*result.refunds, *aside})), left_rows=left)


def _records_of(result: Result, *bank_ids: str) -> list[str]:
    return [record_id for found in result.matches if set(bank_ids) & set(found.bank_ids) for record_id in found.record_ids]


def _now_in_sheets(result: Result, choices: Choices) -> list[tuple[str, tuple[str, ...]]]:
    return [(bank_id, m.record_ids) for m in result.matches for bank_id in m.bank_ids if bank_id in choices.marked]


def _changed_in_app(path: Path, additions: dict, record_of: dict[str, SheetRow]) -> list[tuple[str, ...]]:
    if not path.exists():
        return []
    found = []
    for line in path.read_text(encoding="utf-8").splitlines():
        extract_id, record_id, day = line.split("\t")
        if extract_id in additions:
            record = record_of[extract_id]
            added = ", ".join(label for label, _ in additions[extract_id])
            found.append((record_id, day, f"{_money(record.amount)} {record.currency}", added))
    return found


def _difference(found: Match, row_of: dict[str, BankRow], record_of: dict[str, SheetRow]) -> tuple:
    row, record = row_of[found.bank_ids[0]], record_of[found.record_ids[0]]
    paid = min((paid for currency, paid in row.values if currency == record.currency), key=lambda paid: abs(paid - abs(record.amount)))
    return row.id, record.id, _row_text(row), _record_text(record), paid - abs(record.amount), record.currency


def _equal_to_moves(row_of: dict[str, BankRow], record_of: dict[str, SheetRow], result: Result) -> list[tuple[BankRow, SheetRow]]:
    """Open records of the day and amount of an own move: the sheet may count moved money as spent or received."""
    moved = {(row.day, row.amount < 0, value): row for row in map(row_of.get, result.own_moves) for value in row.values}
    open_records = [record_of[record_id] for record_id in result.left_records]
    found = [
        (moved.get((record.day, record.direction != "income", (record.currency, abs(record.amount)))), record)
        for record in open_records
        if record.direction in ("spend", "income")
    ]
    return [(row, record) for row, record in found if row]


def _equal_records(records: list[SheetRow], result: Result, first_day) -> list[tuple]:
    matched = {record_id for found in result.matches for record_id in found.record_ids}
    groups = defaultdict(list)
    for record in records:
        if record.day and first_day and record.day >= first_day and record.direction == "spend":
            groups[record.day, record.amount, record.currency, record.label].append(record)
    counted = [(group, sum(record.id in matched for record in group)) for group in groups.values() if len(group) > 1]
    return [(_record_text(group[0]), len(group), paid) for group, paid in counted if paid < len(group)]


def _row_text(row: BankRow) -> str:
    return f"{row.day} {_money(row.amount)} {row.currency} {_note(row)}"


def _record_text(record: SheetRow) -> str:
    day = record.day or f"{record.period_start} - {record.period_end}"
    return f"{day} {_money(record.amount)} {record.currency} {record.label or ''} ({record.sheet})"


def _print_matches(result: Result, chance: Chance) -> None:
    found = Counter(m.how for m in result.matches)
    for how in PASSES:
        weak = ", weak: adds no label" if chance.is_weak(how) else ""
        print(f"{how}: {chance.sure[how]} sure, {found[how] - chance.sure[how]} not sure, {chance.moved[how]} sure by chance{weak}")
    print(f"set aside: {len(result.own_moves)} rows of own moves, {len(result.refunds)} rows of refunds; "
          f"{result.days_skipped} days had too many rows to look for sums")


def _print_labels(changes: labels.LabelResult, rules: labels.Rules) -> None:
    added = sum(len(found) for found in changes.additions.values())
    print(f"labels: {added} added to {len(changes.additions)} records ({changes.kept} kept from an earlier run); "
          f"{changes.agreed} agree, {len(changes.conflicts)} do not")
    for kind, precision in rules.precision.items():
        weak = " - weak, adds nothing" if precision.is_weak else ""
        print(f"rule by {kind}: {precision.right} right, {precision.wrong} wrong{weak}")
    untrusted = sum(not tally.proven(labels.CODE) for tally in rules.codes.values())
    print(f"codes with no proven label: {untrusted} of {len(rules.codes)}; rules turned off: {len(rules.rejected)}")


def _print_missing(bank_dir: Path, open_rows: list[missing.MissingRow]) -> None:
    kinds = Counter(item.kind for item in open_rows)
    print("not in the sheets: " + ", ".join(f"{kind} {kinds[kind]}" for kind in missing.KINDS))
    for why, count in Counter(item.why for item in open_rows if item.why).most_common():
        print(f"  waits, {why}: {count}")
    to_add = {row["bankRef"] for row in json.loads((bank_dir / TO_ADD_FILE).read_text(encoding="utf-8"))}
    general = sum(item.is_general for item in open_rows if item.row.id in to_add)
    print(f"marked yes: {len(to_add)}, with a general label: {general}")


if __name__ == "__main__":
    raise SystemExit(run(BANK_DIR, inventory.ANALYSIS_DIR))
