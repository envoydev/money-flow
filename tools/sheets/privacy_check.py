import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

from tools.sheets import extract, inventory, layouts

MIN_LENGTH = 4
SKIPPED_DIRS = {".venv", "__pycache__"}
ALLOWLIST_FILE = "privacy-allowlist.txt"


def _string_leaves(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _string_leaves(item)
    elif isinstance(value, list):
        for item in value:
            yield from _string_leaves(item)


def _long_enough(text) -> bool:
    return isinstance(text, str) and len(text.strip()) >= MIN_LENGTH


def private_labels(paths: list[Path], block_labels: Path | None = None) -> set[str]:
    # ASCII values outside labels are the tools' own category and tag vocabulary, found all over tools/.
    labels = set()
    sheet_texts = []
    for path in paths:
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            if _long_enough(item.get("label")):
                labels.add(item["label"].strip())
            source = item.get("source") or {}
            file_name = source.get("file")
            file_stem = Path(file_name).stem if isinstance(file_name, str) else None
            sheet_texts += [item.get("category"), source.get("sheet"), file_name, file_stem, *(item.get("tags") or [])]
    if block_labels is not None and block_labels.exists():
        sheet_texts += list(_string_leaves(json.loads(block_labels.read_text(encoding="utf-8"))))
    labels.update(text.strip() for text in sheet_texts if _long_enough(text) and not text.isascii())
    return labels


def tree_files(root: Path) -> list[Path]:
    return [path for path in sorted(root.rglob("*"))
            if path.is_file() and not SKIPPED_DIRS.intersection(path.relative_to(root).parts)]


def committable_files(root: Path) -> list[Path]:
    listed = subprocess.run(["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=root,
                            capture_output=True, check=True).stdout.decode("utf-8")
    return sorted(root / name for name in listed.split("\0") if name and (root / name).is_file())


def _text_files(root: Path, listing):
    for path in listing(root):
        try:
            yield path, path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue


def find_hits(labels: set[str], roots: list[Path], allowlist: set[str], listing=tree_files) -> list[tuple[str, int]]:
    watched = [label for label in labels if label not in allowlist]
    hits = []
    for root in roots:
        if not root.exists():
            continue
        for path, text in _text_files(root, listing):
            for number, line in enumerate(text.splitlines(), start=1):
                if any(label in line for label in watched):
                    hits.append((path.relative_to(root).as_posix(), number))
    return hits


def main() -> int:
    analysis = layouts.ANALYSIS_DIR
    labels = private_labels([analysis / "records.jsonl", analysis / "balances.jsonl"], analysis / extract.LABELS_FILE)
    allowlist_path = analysis / ALLOWLIST_FILE
    allowlist = {line.strip() for line in allowlist_path.read_text(encoding="utf-8").splitlines() if line.strip()} if allowlist_path.exists() else set()
    hits = find_hits(labels, [inventory.PROJECT_ROOT], allowlist, listing=committable_files)
    for file, count in sorted(Counter(file for file, _ in hits).items()):
        lines = ", ".join(str(number) for hit_file, number in hits if hit_file == file)
        print(f"  {file}: lines {lines} ({count} hits)")
    print(f"private labels watched: {len(labels) - len(labels & allowlist)}")
    print(f"private labels in committable files: {len(hits)}")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())
