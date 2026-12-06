GROUP_FAMILY: dict[str, str] = {
    **{f"L{number:02d}": "old" for number in range(1, 11)},
    **{f"L{number:02d}": "new" for number in range(11, 15)},
}


def is_template(relative: str) -> bool:
    # measured in Task 3: the only top-level workbooks are the two blank templates
    return "/" not in relative
