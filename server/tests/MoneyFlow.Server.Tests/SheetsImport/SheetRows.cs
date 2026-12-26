using MoneyFlow.Server.Records;
using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Tests.SheetsImport;

/// <summary>Invented rows of one sheet.</summary>
internal static class SheetRows
{
    public static readonly SheetRecord Other = new(
        "",
        "ZZ-march.xlsx",
        "ZZ-sheet",
        "",
        "2026-03-20",
        "2026-03-16",
        "2026-04-15",
        100,
        "UAH",
        "ZZ-other",
        Direction.Spend
    );

    public static readonly SheetRecord Coffee = Other with { Text = "ZZ-coffee", AmountMinor = 1250 };

    public static readonly SheetRecord Bill = Other with
    {
        Text = "ZZ-rent",
        AmountMinor = 50_000,
        Direction = Direction.Planned,
        Day = null,
    };

    public static readonly SheetRecord Paid = Bill with { Direction = Direction.Spend, Day = "2026-03-21" };

    /// <summary>One sheet from the top row down; a row is known by its address, as in an import.</summary>
    public static IReadOnlyList<SheetRecord> Sheet(params SheetRecord[] rows) =>
        [
            .. rows.Select(
                (row, index) => row with { ExtractId = $"row-{index + 1}", Range = $"B{index + 1}:D{index + 1}" }
            ),
        ];
}
