import json
import re
import subprocess
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from tools.sheets import extract, inventory

MIN_LENGTH = 4
PICTURES = {".png", ".ico"}
ALLOWLIST_FILE = "privacy-allowlist.txt"
LIST_PREFIX = "pot:"
BRACKET = re.compile(r"\([^()]*\)")
BANK_DIR = inventory.PRIVATE_ROOT / "bank"
TRANSLATIONS_DIR = inventory.PRIVATE_ROOT / "translations"
# Every other text in private/bank is watched, so a field that the bank adds later is watched too.
BANK_WORD_FIELDS = {"add", "cashbackType", "currency", "day", "direction", "fileName", "labels", "permissions", "type"}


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


def bare_names(paths: list[Path]) -> set[str]:
    """The names of the lists without their prefix, and of the items without what stands in brackets."""
    names = set()
    for path in paths:
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            category, label = item.get("category") or "", item.get("label") or ""
            if category.startswith(LIST_PREFIX):
                names.add(category.removeprefix(LIST_PREFIX).strip())
            if BRACKET.search(label):
                names.update(part.strip(" +,;\n") for part in BRACKET.split(label))
    return {name for name in names if len(name) >= MIN_LENGTH and any(char.isalpha() for char in name)}


def _bank_leaves(value, field_name: str = ""):
    if isinstance(value, str):
        if field_name not in BANK_WORD_FIELDS:
            yield value.strip()
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _bank_leaves(item, key)
    elif isinstance(value, list):
        for item in value:
            yield from _bank_leaves(item, field_name)


def bank_texts(bank_dir: Path) -> set[str]:
    return {text for path in bank_dir.rglob("*.json")
            for text in _bank_leaves(json.loads(path.read_text(encoding="utf-8"))) if len(text) >= MIN_LENGTH}


def translated_texts(translations_dir: Path) -> set[str]:
    """The texts of the translation files, and the Ukrainian names of categories and labels."""
    texts = {text for path in translations_dir.glob("*.json")
             for text in _string_leaves(json.loads(path.read_text(encoding="utf-8")))}
    for path in translations_dir.glob("names-uk*.tsv"):
        texts.update(line.split("\t")[-1] for line in path.read_text(encoding="utf-8").splitlines())
    return {text.strip() for text in texts if len(text.strip()) >= MIN_LENGTH}


def _possible(watched: set[str], texts: list[str]) -> set[str]:
    """Drops the texts that cannot be in any file, so that the search by line stays fast."""
    pieces = {text[start:start + MIN_LENGTH] for text in texts for start in range(len(text) - MIN_LENGTH + 1)}
    return {label for label in watched
            if all(label[start:start + MIN_LENGTH] in pieces for start in range(len(label) - MIN_LENGTH + 1))}


def committable_files(root: Path) -> list[Path]:
    listed = subprocess.run(["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=root,
                            capture_output=True, check=True).stdout.decode("utf-8")
    return sorted(root / name for name in listed.split("\0") if name and (root / name).is_file())


def _whole_word(text: str) -> re.Pattern[str]:
    return re.compile(rf"(?<!\w){re.escape(text)}(?!\w)")


def scan(labels: set[str], root: Path, files: list[Path], allowlist: set[str],
         whole_words: frozenset[str] | set[str] = frozenset()) -> Scan:
    """Finds a label anywhere in a line, and a text of whole_words only where no letter or digit touches it."""
    found = Scan()
    texts = {}
    for path in files:
        name = path.relative_to(root).as_posix()
        try:
            texts[name] = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            if path.suffix.lower() in PICTURES:
                found.pictures += 1
            else:
                found.unread.append(name)
    watched = _possible(labels - allowlist, list(texts.values()))
    words = [_whole_word(text) for text in _possible(whole_words - allowlist, list(texts.values()))]
    for name, text in texts.items():
        found.hits += [(name, number) for number, line in enumerate(text.splitlines(), start=1)
                       if any(label in line for label in watched) or any(word.search(line) for word in words)]
    return found


def main() -> int:
    analysis = inventory.ANALYSIS_DIR
    sources = [analysis / "records.jsonl", analysis / "balances.jsonl"], analysis / extract.LABELS_FILE
    of_bank = bank_texts(BANK_DIR)
    translated = translated_texts(TRANSLATIONS_DIR)
    labels = private_labels(*sources)
    bare = bare_names(sources[0])
    allowlist_path = analysis / ALLOWLIST_FILE
    allowlist = {line.strip() for line in allowlist_path.read_text(encoding="utf-8").splitlines() if line.strip()} if allowlist_path.exists() else set()
    root = inventory.PROJECT_ROOT
    found = scan(labels, root, committable_files(root), allowlist, whole_words=of_bank | bare | translated)
    for file, count in sorted(Counter(file for file, _ in found.hits).items()):
        lines = ", ".join(str(number) for hit_file, number in found.hits if hit_file == file)
        print(f"  {file}: lines {lines} ({count} hits)")
    for file in found.unread:
        print(f"  {file}: not text, so not checked")
    print(f"private labels watched: {len(labels - allowlist)}, names without a bracket: {len(bare - allowlist)}, bank texts: {len(of_bank - allowlist)}, translated texts: {len(translated - allowlist)} (too short to watch: {len(short_texts(*sources))})")
    print(f"files not checked: {len(found.unread)}, and {found.pictures} pictures")
    print(f"private labels in committable files: {len(found.hits)}")
    return 1 if found.hits or found.unread else 0


if __name__ == "__main__":
    sys.exit(main())
