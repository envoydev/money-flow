import posixpath
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree

MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
WORKBOOK_ENTRY = "xl/workbook.xml"
WORKBOOK_RELS_ENTRY = "xl/_rels/workbook.xml.rels"
CONTENT_CHILDREN = ("v", "f", "is")


@dataclass
class RawCell:
    cell_type: str | None
    value_text: str | None
    has_formula: bool


@dataclass
class RawSheet:
    non_empty_count: int = 0
    cells: dict[str, RawCell] = field(default_factory=dict)


def _tag(name: str) -> str:
    return f"{{{MAIN_NS}}}{name}"


def _sheet_entries(archive: zipfile.ZipFile) -> dict[str, str]:
    rels = ElementTree.fromstring(archive.read(WORKBOOK_RELS_ENTRY))
    targets = {
        rel.get("Id"): rel.get("Target")
        for rel in rels.iter(f"{{{PACKAGE_REL_NS}}}Relationship")
    }
    workbook = ElementTree.fromstring(archive.read(WORKBOOK_ENTRY))
    entries = {}
    for sheet in workbook.iter(_tag("sheet")):
        target = targets[sheet.get(f"{{{REL_NS}}}id")]
        entry = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("xl", target))
        entries[sheet.get("name")] = entry
    return entries


def _read_sheet(xml: bytes) -> RawSheet:
    sheet = RawSheet()
    for cell in ElementTree.fromstring(xml).iter(_tag("c")):
        children = {child.tag for child in cell}
        if not any(_tag(name) in children for name in CONTENT_CHILDREN):
            continue
        coordinate = cell.get("r")
        if coordinate is None:
            raise ValueError("a cell without an r attribute - its position cannot be traced")
        sheet.non_empty_count += 1
        value = cell.find(_tag("v"))
        sheet.cells[coordinate] = RawCell(
            cell_type=cell.get("t"),
            value_text=value.text if value is not None else None,
            has_formula=_tag("f") in children,
        )
    return sheet


def read_raw_sheets(path: Path) -> dict[str, RawSheet]:
    with zipfile.ZipFile(path) as archive:
        return {name: _read_sheet(archive.read(entry)) for name, entry in _sheet_entries(archive).items()}
