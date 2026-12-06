import hashlib
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

WORKBOOK_SUFFIX = ".xlsx"
OFFICE_LOCK_PREFIX = "~$"
HASH_CHUNK_BYTES = 1 << 20


@dataclass(frozen=True)
class Source:
    relative: str
    path: Path
    sha256: str


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(HASH_CHUNK_BYTES):
            digest.update(chunk)
    return digest.hexdigest()


def _is_workbook(path: Path) -> bool:
    name = path.name
    return (
        path.is_file()
        and path.suffix.lower() == WORKBOOK_SUFFIX
        and not name.startswith(".")
        and not name.startswith(OFFICE_LOCK_PREFIX)
    )


def list_sources(root: Path) -> list[Source]:
    found = [
        Source(path.relative_to(root).as_posix(), path, sha256_of(path))
        for path in root.rglob("*")
        if _is_workbook(path)
    ]
    return sorted(found, key=lambda source: source.relative)


def find_duplicate_hashes(found: list[Source]) -> list[tuple[str, str]]:
    by_hash: dict[str, list[str]] = defaultdict(list)
    for source in found:
        by_hash[source.sha256].append(source.relative)
    pairs = []
    for names in by_hash.values():
        first, *others = sorted(names)
        pairs.extend((first, other) for other in others)
    return sorted(pairs)
