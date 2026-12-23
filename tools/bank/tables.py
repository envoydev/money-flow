"""Markdown tables in the private folder: the user reads them and edits a few of their cells."""

import json
import os
from pathlib import Path


def clean(text: str) -> str:
    """One line with no '|', because a table is read back by splitting on it."""
    return " ".join(text.replace("|", "/").split())


def write_private(path: Path, text: str) -> None:
    part = path.with_name(f"{path.name}.part")
    part.unlink(missing_ok=True)
    with os.fdopen(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write(text)
    part.replace(path)


def write_json(path: Path, value) -> None:
    write_private(path, json.dumps(value, ensure_ascii=False, indent=1) + "\n")


def table(header: tuple[str, ...], rows) -> list[str]:
    lines = [header, tuple("---" for _ in header), *(tuple(clean(str(cell)) for cell in row) for row in rows)]
    return ["| " + " | ".join(line) + " |" for line in lines]


def read_table(path: Path, header: tuple[str, ...]) -> list[dict[str, str]]:
    if not path.exists():
        return []
    lines = [line for line in path.read_text(encoding="utf-8").splitlines() if line.startswith("|")]
    rows = [[cell.strip() for cell in line.strip().removeprefix("|").removesuffix("|").split("|")] for line in lines]
    if not rows or tuple(rows[0]) != header:
        raise ValueError(f"{path.name}: the table does not start with the columns {', '.join(header)}")
    for number, cells in enumerate(rows[2:], start=1):
        if len(cells) != len(header):
            raise ValueError(f"{path.name}: row {number} has {len(cells)} cells and not {len(header)}")
    return [dict(zip(header, cells, strict=True)) for cells in rows[2:]]
