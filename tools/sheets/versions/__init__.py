GROUP_FAMILY: dict[str, str] = {
    **{f"L{number:02d}": "old" for number in range(1, 11)},
    **{f"L{number:02d}": "new" for number in range(11, 15)},
}


def family_of(relative: str, group: str) -> str:
    if group not in GROUP_FAMILY:
        raise ValueError(f"{relative}: layout group {group} has no family - add it to GROUP_FAMILY in tools/sheets/versions/__init__.py")
    return GROUP_FAMILY[group]


def is_template(relative: str) -> bool:
    # the only top-level workbooks are the two blank templates
    return "/" not in relative
