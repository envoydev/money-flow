import argparse
import json
import re
import shutil
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from openpyxl.utils.cell import coordinate_from_string

from tools.sheets import inventory

ANALYSIS_DIR = inventory.PROJECT_ROOT / "docs" / "analysis"
LAYOUTS_FILE = "layouts.json"
SAMPLES_DIRNAME = "layout-samples"
CANDIDATES_FILE = "label-candidates.txt"
APPROVED_FILE = "label-approved.txt"
NEAR_IDENTICAL_SIMILARITY = 0.8
GROUP_SIMILARITY = 0.8
TEXT_TYPES = ("s", "inlineStr", "str")
MONTH_NAMES = (
    "january february march april may june july august september october november december "
    "jan feb mar apr jun jul aug sep sept oct nov dec"
).split()

STRING_LITERAL = re.compile(r'"(?:[^"]|"")*"')
QUOTED_SHEET = re.compile(r"'(?:[^']|'')*'")
NUMBER_LITERAL = re.compile(r"(?<![A-Za-z_$\d.])\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\d(A-Za-z_])")
ROW_NUMBER = re.compile(r"(\$?[A-Za-z]{1,3})\$?\d+")
TEXT_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
MONTH_WORD = re.compile(rf"\b({'|'.join(MONTH_NAMES)})\b", re.IGNORECASE)
CELL_REFERENCE = re.compile(r"\$?[A-Za-z]{1,3}\$?\d+|![A-Za-z$]")


@dataclass
class Version:
    id: str
    files: list[str]
    fingerprint: frozenset = field(default_factory=frozenset)


@dataclass
class Group:
    id: str
    variants: list[str]
    files: list[str]


@dataclass
class LayoutResult:
    versions: list[Version] = field(default_factory=list)
    groups: list[Group] = field(default_factory=list)
    near_identical: list[tuple[str, str, float]] = field(default_factory=list)
    samples: dict = field(default_factory=dict)
    candidates: list[tuple[str, str, str]] = field(default_factory=list)
    approved_labels: dict[str, int] = field(default_factory=dict)


@dataclass
class DocReport:
    missing_files: list[str] = field(default_factory=list)
    repeated_files: list[str] = field(default_factory=list)
    missing_groups: list[str] = field(default_factory=list)
    files_total: int = 0
    groups_total: int = 0


def chronological_key(relative: str) -> tuple:
    folder, _, name = relative.rpartition("/")
    stem = name.rsplit(".", 1)[0].lower()
    month = MONTH_NAMES.index(stem) + 1 if stem in MONTH_NAMES[:12] else int(stem) if stem.isdigit() else 13
    year = int(folder) if folder.isdigit() else 9999
    return (year, month, relative)


def normalize_sheet_name(name: str) -> str:
    words = re.sub(r"\d+", " ", name.lower()).split()
    return " ".join(word for word in words if word not in MONTH_NAMES)


def _protect(pattern: re.Pattern, formula: str, keep: bool) -> tuple[str, list[str]]:
    kept: list[str] = []

    def stash(match: re.Match) -> str:
        kept.append(match.group(0) if keep else '"#"')
        return f"\x00{len(kept) - 1}\x00"

    return pattern.sub(stash, formula), kept


def _restore(formula: str, kept: list[str]) -> str:
    return re.sub(r"\x00(\d+)\x00", lambda match: kept[int(match.group(1))], formula)


def mask_formula(formula: str) -> str:
    # string literals can hold private text and number literals can hold amounts; references stay
    formula, strings = _protect(STRING_LITERAL, formula, keep=False)
    masked = NUMBER_LITERAL.sub("#", formula)
    return _restore(masked, strings)


def mask_text(text: str) -> str:
    # per the user's answer 'numbers hidden', an amount typed as text is masked like any other number
    return TEXT_NUMBER.sub("#", text)


def formula_shape(formula: str) -> str:
    formula = MONTH_WORD.sub("<month>", formula)
    formula, sheets = _protect(QUOTED_SHEET, formula, keep=True)
    shaped = ROW_NUMBER.sub(r"\1", mask_formula(formula))
    return _restore(shaped, sheets)


def is_constant_formula(formula: str) -> bool:
    # '=100+250' is a typed-in amount, not layout: it carries no reference
    without_strings = STRING_LITERAL.sub("", formula)
    return CELL_REFERENCE.search(without_strings) is None


def _column(coordinate: str) -> str:
    return coordinate_from_string(coordinate)[0]


def _row(coordinate: str) -> int:
    return coordinate_from_string(coordinate)[1]


def _is_text(cell: dict) -> bool:
    return cell["type"] in TEXT_TYPES and isinstance(cell.get("value"), str)


def _numeric_rows(cells: dict) -> set[int]:
    rows = set()
    for coordinate, cell in cells.items():
        if cell["type"] in ("n", "d") or cell["type"] == "f":
            rows.add(_row(coordinate))
    return rows


def _formula_text(cell: dict) -> str:
    formula = cell.get("formula")
    return formula if isinstance(formula, str) else ""


def sheet_fingerprint(title: str, sheet: dict) -> set:
    name = normalize_sheet_name(title)
    cells = sheet["cells"]
    numeric_rows = _numeric_rows(cells)
    elements = {("sheet", name, sheet["state"])}
    for coordinate, cell in cells.items():
        if cell["type"] == "f":
            if not is_constant_formula(_formula_text(cell)):
                elements.add(("formula", name, _column(coordinate), formula_shape(_formula_text(cell))))
        elif _is_text(cell) and _row(coordinate) not in numeric_rows:
            elements.add(("text", name, _column(coordinate), cell["value"]))
    for merged in sheet["merged"]:
        start, _, end = merged.partition(":")
        elements.add(("merged", name, f"{_column(start)}:{_column(end or start)}"))
    return elements


def workbook_fingerprint(workbook: dict) -> frozenset:
    elements: set = set()
    for title, sheet in workbook["sheets"].items():
        elements |= sheet_fingerprint(title, sheet)
    return frozenset(elements)


def _similarity(first: frozenset, second: frozenset) -> float:
    union = first | second
    return len(first & second) / len(union) if union else 1.0


def group_versions(versions: list[Version]) -> list[Group]:
    # single linkage: a variant joins a group when it is 80% similar to any member
    parent = {version.id: version.id for version in versions}

    def root(version_id: str) -> str:
        while parent[version_id] != version_id:
            parent[version_id] = parent[parent[version_id]]
            version_id = parent[version_id]
        return version_id

    for index, first in enumerate(versions):
        for second in versions[index + 1 :]:
            if _similarity(first.fingerprint, second.fingerprint) >= GROUP_SIMILARITY:
                parent[root(first.id)] = root(second.id)
    members: dict[str, list[Version]] = defaultdict(list)
    for version in versions:
        members[root(version.id)].append(version)
    ordered = sorted(
        members.values(),
        key=lambda group: min(chronological_key(file) for version in group for file in version.files),
    )
    width = max(2, len(str(len(ordered))))
    return [
        Group(
            f"L{index:0{width}d}",
            [version.id for version in group],
            sorted((file for version in group for file in version.files), key=chronological_key),
        )
        for index, group in enumerate(ordered, start=1)
    ]


def _masked_element(element: tuple) -> list:
    return ["text", element[1], element[2], "<text>"] if element[0] == "text" else list(element)


def _group_differences(group: Group, versions: dict[str, Version]) -> dict:
    base = versions[group.variants[0]].fingerprint
    differences = {"base": group.variants[0]}
    for variant_id in group.variants[1:]:
        fingerprint = versions[variant_id].fingerprint
        differences[variant_id] = {
            "only_in_variant": sorted(_masked_element(element) for element in fingerprint - base),
            "only_in_base": sorted(_masked_element(element) for element in base - fingerprint),
        }
    return differences


def _load_workbooks(inventory_dir: Path) -> dict[str, dict]:
    manifest = json.loads((inventory_dir / "manifest.json").read_text(encoding="utf-8"))
    workbooks_dir = inventory_dir / inventory.WORKBOOKS_DIRNAME
    loaded = {}
    for entry in manifest["files"]:
        target = workbooks_dir / (entry["file"].replace("/", "__") + ".json")
        loaded[entry["file"]] = json.loads(target.read_text(encoding="utf-8"))
    return loaded


def _header_texts(version_workbooks: list[dict], title: str) -> set[tuple[str, str]]:
    # a text kept in the sample must sit in the same column of every file of the version
    per_file = []
    for workbook in version_workbooks:
        sheet = workbook["sheets"].get(title)
        if sheet is None:
            return set()
        numeric_rows = _numeric_rows(sheet["cells"])
        per_file.append(
            {
                (_column(coordinate), cell["value"])
                for coordinate, cell in sheet["cells"].items()
                if _is_text(cell) and _row(coordinate) not in numeric_rows
            }
        )
    return set.intersection(*per_file) if per_file else set()


def _sample_sheet(version_id: str, title: str, sheet: dict, header_texts: set, candidates: list) -> dict:
    numeric_rows = _numeric_rows(sheet["cells"])
    sample = {}
    for coordinate, cell in sheet["cells"].items():
        if cell["type"] == "f":
            sample[coordinate] = {
                "formula": mask_formula(_formula_text(cell)),
                "number_format": cell["number_format"],
            }
        elif _is_text(cell):
            in_header_row = _row(coordinate) not in numeric_rows
            if in_header_row and (_column(coordinate), cell["value"]) in header_texts:
                sample[coordinate] = {"text": mask_text(cell["value"])}
            else:
                candidates.append((version_id, title, coordinate))
        elif cell["type"] in ("n", "d"):
            sample[coordinate] = {"kind": "date" if cell["type"] == "d" else "number", "number_format": cell["number_format"]}
        else:
            sample[coordinate] = {"kind": cell["type"]}
    return sample


def _sample(version: Version, workbooks: dict, candidates: list) -> dict:
    members = [workbooks[name] for name in version.files]
    representative = members[0]
    sample = {"_file": version.files[0]}
    for title, sheet in representative["sheets"].items():
        sheet_sample = _sample_sheet(version.id, title, sheet, _header_texts(members, title), candidates)
        sample[title] = sheet_sample
        sample[f"_{title}_meta"] = {"state": sheet["state"], "merged": sheet["merged"], "dimensions": sheet["dimensions"]}
    return sample


def _escape_field(text: str) -> str:
    return text.replace("\\", "\\\\").replace("\t", "\\t").replace("\r", "\\r").replace("\n", "\\n")


def _write_outputs(result: LayoutResult, workbooks: dict, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    samples_dir = out_dir / SAMPLES_DIRNAME
    shutil.rmtree(samples_dir, ignore_errors=True)
    samples_dir.mkdir()
    for version_id, sample in result.samples.items():
        (samples_dir / f"{version_id}.json").write_text(json.dumps(sample, ensure_ascii=False, indent=1), encoding="utf-8")
    by_id = {version.id: version for version in result.versions}
    for group in result.groups:
        differences = _group_differences(group, by_id)
        (samples_dir / f"{group.id}-differences.json").write_text(
            json.dumps(differences, ensure_ascii=False, indent=1), encoding="utf-8"
        )
    layouts = {
        "groups": [{"id": group.id, "variants": group.variants, "files": group.files} for group in result.groups],
        "versions": [
            {"id": version.id, "files": version.files, "fingerprint": sorted(map(list, version.fingerprint))}
            for version in result.versions
        ],
        "near_identical": result.near_identical,
    }
    (out_dir / LAYOUTS_FILE).write_text(json.dumps(layouts, ensure_ascii=False, indent=1), encoding="utf-8")
    representative = _representatives(result)
    lines = [
        f"{version_id}\t{title}\t{coordinate}\t" + _escape_field(_candidate_text(workbooks, representative, candidate))
        for candidate in result.candidates
        for version_id, title, coordinate in [candidate]
    ]
    (out_dir / CANDIDATES_FILE).write_text("\n".join(lines) + "\n", encoding="utf-8")
    masked: dict[str, int] = defaultdict(int)
    for text, count in result.approved_labels.items():
        masked[_escape_field(mask_text(text))] = max(masked[_escape_field(mask_text(text))], count)
    approved = [f"{text}\t{count}" for text, count in sorted(masked.items())]
    (out_dir / APPROVED_FILE).write_text("\n".join(approved) + "\n", encoding="utf-8")


def _representatives(result: LayoutResult) -> dict[str, str]:
    return {version.id: version.files[0] for version in result.versions}


def _candidate_text(workbooks: dict, representative: dict[str, str], candidate: tuple[str, str, str]) -> str:
    version_id, title, coordinate = candidate
    return workbooks[representative[version_id]]["sheets"][title]["cells"][coordinate]["value"]


def _approve_recurring_labels(result: LayoutResult, workbooks: dict, min_variants: int) -> None:
    # per the user's answer, a row label recurring in enough variants is template structure and may be read
    representative = _representatives(result)
    variants_per_text: dict[str, set[str]] = defaultdict(set)
    for candidate in result.candidates:
        variants_per_text[_candidate_text(workbooks, representative, candidate)].add(candidate[0])
    approved = {text: len(found) for text, found in variants_per_text.items() if len(found) >= min_variants}
    held_back = []
    for candidate in result.candidates:
        text = _candidate_text(workbooks, representative, candidate)
        if text in approved:
            version_id, title, coordinate = candidate
            result.samples[version_id][title][coordinate] = {"text": mask_text(text), "row_label": True}
        else:
            held_back.append(candidate)
    result.candidates = held_back
    result.approved_labels = approved


def build_layouts(inventory_dir: Path, out_dir: Path, recurring_min_variants: int = 5) -> LayoutResult:
    workbooks = _load_workbooks(inventory_dir)
    groups: dict[frozenset, list[str]] = defaultdict(list)
    for name in sorted(workbooks, key=chronological_key):
        groups[workbook_fingerprint(workbooks[name])].append(name)
    ordered = sorted(groups.items(), key=lambda item: chronological_key(item[1][0]))
    width = max(2, len(str(len(ordered))))
    result = LayoutResult(
        versions=[
            Version(f"v{index:0{width}d}", files, fingerprint)
            for index, (fingerprint, files) in enumerate(ordered, start=1)
        ]
    )
    assigned = sorted(file for version in result.versions for file in version.files)
    if assigned != sorted(workbooks):
        raise AssertionError("a workbook is assigned to no version or to more than one")
    for index, first in enumerate(result.versions):
        for second in result.versions[index + 1 :]:
            similarity = _similarity(first.fingerprint, second.fingerprint)
            if similarity >= NEAR_IDENTICAL_SIMILARITY:
                result.near_identical.append((first.id, second.id, round(similarity, 3)))
    result.groups = group_versions(result.versions)
    for version in result.versions:
        result.samples[version.id] = _sample(version, workbooks, result.candidates)
    _approve_recurring_labels(result, workbooks, recurring_min_variants)
    _write_outputs(result, workbooks, out_dir)
    return result


def _named_count(text: str, name: str) -> int:
    return len(re.findall(rf"(?<![\w/]){re.escape(name)}(?!\w)", text))


def check_doc(out_dir: Path, doc: Path) -> DocReport:
    layouts = json.loads((out_dir / LAYOUTS_FILE).read_text(encoding="utf-8"))
    text = doc.read_text(encoding="utf-8")
    headings = {line[3:].split()[0] for line in text.splitlines() if line.startswith("## ") and line[3:].split()}
    report = DocReport()
    for group in layouts["groups"]:
        report.groups_total += 1
        if group["id"] not in headings:
            report.missing_groups.append(group["id"])
        for file in group["files"]:
            report.files_total += 1
            count = _named_count(text, file)
            if count == 0:
                report.missing_files.append(file)
            elif count > 1:
                report.repeated_files.append(file)
    return report


def _print_layouts(result: LayoutResult) -> None:
    print(f"versions: {len(result.versions)}")
    for version in result.versions:
        print(f"  {version.id}: {len(version.files)} files - {version.files[0]} .. {version.files[-1]}")
    print(f"groups (80% similar): {len(result.groups)}")
    for group in result.groups:
        print(f"  {group.id}: {len(group.variants)} variants, {len(group.files)} files - {group.files[0]} .. {group.files[-1]}")
    print(f"near-identical pairs: {len(result.near_identical)}")
    print("unassigned: 0")
    print(f"row labels approved (recurring): {len(result.approved_labels)}")
    print(f"label candidates held back: {len(result.candidates)}")


def _print_doc_report(report: DocReport) -> int:
    named_once = report.files_total - len(report.missing_files) - len(report.repeated_files)
    documented = report.groups_total - len(report.missing_groups)
    print(f"every manifest file named once: {named_once}/{report.files_total}")
    print(f"groups documented: {documented}/{report.groups_total}")
    for file in report.missing_files:
        print(f"  not named: {file}")
    for file in report.repeated_files:
        print(f"  named more than once: {file}")
    for group_id in report.missing_groups:
        print(f"  no section: {group_id}")
    return 0 if named_once == report.files_total and documented == report.groups_total else 1


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-doc", type=Path)
    arguments = parser.parse_args()
    if arguments.check_doc:
        return _print_doc_report(check_doc(ANALYSIS_DIR, arguments.check_doc))
    _print_layouts(build_layouts(inventory.INVENTORY_DIR, ANALYSIS_DIR))
    return 0


if __name__ == "__main__":
    sys.exit(main())
