import json
import sys
from collections import Counter
from pathlib import Path

from tools.sheets import inventory, layouts

MIN_LENGTH = 4
SKIPPED_DIRS = {".venv", "__pycache__"}
ALLOWLIST_FILE = "privacy-allowlist.txt"


def private_labels(paths: list[Path]) -> set[str]:
    labels = set()
    for path in paths:
        for line in path.read_text(encoding="utf-8").splitlines():
            label = json.loads(line).get("label") if line.strip() else None
            if isinstance(label, str) and len(label.strip()) >= MIN_LENGTH:
                labels.add(label.strip())
    return labels


def _text_files(root: Path):
    for path in sorted(root.rglob("*")):
        if path.is_file() and not SKIPPED_DIRS.intersection(part for part in path.relative_to(root).parts):
            try:
                yield path, path.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue


def find_hits(labels: set[str], roots: list[Path], allowlist: set[str]) -> list[tuple[str, int]]:
    watched = [label for label in labels if label not in allowlist]
    hits = []
    for root in roots:
        if not root.exists():
            continue
        for path, text in _text_files(root):
            for number, line in enumerate(text.splitlines(), start=1):
                if any(label in line for label in watched):
                    hits.append((path.relative_to(root).as_posix(), number))
    return hits


def main() -> int:
    analysis = layouts.ANALYSIS_DIR
    labels = private_labels([analysis / "records.jsonl", analysis / "balances.jsonl"])
    allowlist_path = analysis / ALLOWLIST_FILE
    allowlist = {line.strip() for line in allowlist_path.read_text(encoding="utf-8").splitlines() if line.strip()} if allowlist_path.exists() else set()
    roots = [inventory.PROJECT_ROOT / "tools" / "sheets", inventory.PROJECT_ROOT / "docs" / "db"]
    hits = [(f"{root.relative_to(inventory.PROJECT_ROOT).as_posix()}/{file}", number)
            for root in roots for file, number in find_hits(labels, [root], allowlist)]
    for file, count in sorted(Counter(file for file, _ in hits).items()):
        lines = ", ".join(str(number) for hit_file, number in hits if hit_file == file)
        print(f"  {file}: lines {lines} ({count} hits)")
    print(f"private labels watched: {len(labels) - len(labels & allowlist)}")
    print(f"private labels in committable files: {len(hits)}")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())
