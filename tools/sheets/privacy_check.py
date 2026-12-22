import json
import subprocess
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from tools.sheets import extract, inventory

MIN_LENGTH = 4
PICTURES = {".png", ".ico"}
ALLOWLIST_FILE = "privacy-allowlist.txt"


@dataclass
class Scan:
    hits: list[tuple[str, int]] = field(default_factory=list)
    pictures: int = 0
    unread: list[str] = field(default_factory=list)


def _string_leaves(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _string_leaves(item)
    elif isinstance(value, list):
        for item in value:
            yield from _string_leaves(item)


def _private_texts(paths: list[Path], block_labels: Path | None = None) -> set[str]:
    # ASCII values outside labels are the tools' own category and tag vocabulary, found all over tools/.
    labels = set()
    sheet_texts = []
    for path in paths:
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            labels.add((item.get("label") or "").strip())
            source = item.get("source") or {}
            file_name = source.get("file")
            file_stem = Path(file_name).stem if isinstance(file_name, str) else None
            sheet_texts += [item.get("category"), source.get("sheet"), file_name, file_stem, *(item.get("tags") or [])]
    if block_labels is not None and block_labels.exists():
        sheet_texts += list(_string_leaves(json.loads(block_labels.read_text(encoding="utf-8"))))
    labels.update(text.strip() for text in sheet_texts if isinstance(text, str) and not text.isascii())
    return labels - {""}


def private_labels(paths: list[Path], block_labels: Path | None = None) -> set[str]:
    return {text for text in _private_texts(paths, block_labels) if len(text) >= MIN_LENGTH}


def short_texts(paths: list[Path], block_labels: Path | None = None) -> set[str]:
    """Texts that would match half of the code, so no file is searched for them."""
    return {text for text in _private_texts(paths, block_labels) if len(text) < MIN_LENGTH}


def committable_files(root: Path) -> list[Path]:
    listed = subprocess.run(["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=root,
                            capture_output=True, check=True).stdout.decode("utf-8")
    return sorted(root / name for name in listed.split("\0") if name and (root / name).is_file())


def scan(labels: set[str], root: Path, files: list[Path], allowlist: set[str]) -> Scan:
    watched = labels - allowlist
    found = Scan()
    for path in files:
        name = path.relative_to(root).as_posix()
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            if path.suffix.lower() in PICTURES:
                found.pictures += 1
            else:
                found.unread.append(name)
            continue
        found.hits += [(name, number) for number, line in enumerate(text.splitlines(), start=1)
                       if any(label in line for label in watched)]
    return found


def main() -> int:
    analysis = inventory.ANALYSIS_DIR
    sources = [analysis / "records.jsonl", analysis / "balances.jsonl"], analysis / extract.LABELS_FILE
    labels = private_labels(*sources)
    allowlist_path = analysis / ALLOWLIST_FILE
    allowlist = {line.strip() for line in allowlist_path.read_text(encoding="utf-8").splitlines() if line.strip()} if allowlist_path.exists() else set()
    root = inventory.PROJECT_ROOT
    found = scan(labels, root, committable_files(root), allowlist)
    for file, count in sorted(Counter(file for file, _ in found.hits).items()):
        lines = ", ".join(str(number) for hit_file, number in found.hits if hit_file == file)
        print(f"  {file}: lines {lines} ({count} hits)")
    for file in found.unread:
        print(f"  {file}: not text, so not checked")
    print(f"private labels watched: {len(labels - allowlist)} (too short to watch: {len(short_texts(*sources))})")
    print(f"files not checked: {len(found.unread)}, and {found.pictures} pictures")
    print(f"private labels in committable files: {len(found.hits)}")
    return 1 if found.hits or found.unread else 0


if __name__ == "__main__":
    sys.exit(main())
